import type {
  ActiveTransferState,
  AppSettings,
  FileManifestItem,
  IncomingTransferOffer,
  PeerDevice,
  StagedItem,
} from '../types';
import { detectOsAndDeviceType } from './device';

export interface ReadyDownloadFile {
  transferId: string;
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  downloadUrl: string;
  isText?: boolean;
  textContent?: string;
}

export interface TransferCallbacks {
  onPeersUpdate: (peers: PeerDevice[]) => void;
  onConnectionStateChange: (connected: boolean) => void;
  onIncomingOffer: (offer: IncomingTransferOffer) => void;
  onTransferProgress: (state: ActiveTransferState | null) => void;
  onFilesReceived: (files: ReadyDownloadFile[], sender: PeerDevice) => void;
  onTransferCompleted: (summary: {
    transferId: string;
    direction: 'send' | 'receive';
    peerAlias: string;
    peerCode: string;
    files: FileManifestItem[];
    totalBytes: number;
    averageSpeedBps: number;
    status: 'completed' | 'declined' | 'cancelled' | 'error';
  }) => void;
}

interface PendingOutgoingTransfer {
  transferId: string;
  targetPeer: PeerDevice;
  stagedItems: StagedItem[];
  manifest: FileManifestItem[];
  totalBytes: number;
  abortController: AbortController;
  resolveDecision?: (accepted: boolean) => void;
  rtcPeer?: RTCPeerConnection;
  rtcChannel?: RTCDataChannel;
}

interface PendingIncomingTransfer {
  offer: IncomingTransferOffer;
  rtcPeer?: RTCPeerConnection;
  receivedFiles: ReadyDownloadFile[];
  totalBytesReceived: number;
  startedAt: number;
  lastProgressTick: number;
  lastBytesTick: number;
  speedBps: number;
}

const WEBRTC_CHUNK_SIZE = 256 * 1024; // 256 KB per SCTP frame
const WEBRTC_MAX_BUFFERED = 4 * 1024 * 1024; // 4 MB backpressure cap

export class SwiftBeamEngine {
  private peerId: string;
  private settings: AppSettings;
  private callbacks: TransferCallbacks;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private destroyed = false;
  private latestPeers: PeerDevice[] = [];
  private activeOutgoing: PendingOutgoingTransfer | null = null;
  private activeIncoming: PendingIncomingTransfer | null = null;
  private baseServerUrl = '';

  constructor(peerId: string, settings: AppSettings, callbacks: TransferCallbacks) {
    this.peerId = peerId;
    this.settings = settings;
    this.callbacks = callbacks;
    this.baseServerUrl = this.resolveBaseServerUrl(settings);
  }

  private resolveBaseServerUrl(settings: AppSettings): string {
    if (settings.customServerUrl && settings.customServerUrl.trim()) {
      return settings.customServerUrl.trim().replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      return window.location.origin;
    }
    return 'http://127.0.0.1:3000';
  }

  public getBaseServerUrl(): string {
    return this.baseServerUrl;
  }

  public updateSettings(next: AppSettings) {
    const prevBase = this.baseServerUrl;
    this.settings = next;
    this.baseServerUrl = this.resolveBaseServerUrl(next);

    if (prevBase !== this.baseServerUrl) {
      this.reconnect();
    } else {
      this.announceSelf();
    }
  }

  public connect() {
    this.destroyed = false;
    this.openSocket();
  }

  public reconnect() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.openSocket();
  }

  public destroy() {
    this.destroyed = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
  }

  private getWsUrl(): string {
    const base = this.baseServerUrl;
    if (base.startsWith('https://')) {
      return `${base.replace('https://', 'wss://')}/ws`;
    }
    if (base.startsWith('http://')) {
      return `${base.replace('http://', 'ws://')}/ws`;
    }
    return 'ws://127.0.0.1:3000/ws';
  }

  private customFallbackCount = 0;

  private openSocket() {
    if (this.destroyed) return;
    const wsUrl = this.getWsUrl();

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.customFallbackCount = 0;
        this.callbacks.onConnectionStateChange(true);
        this.announceSelf();

        if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = window.setInterval(() => {
          this.sendWs({ type: 'peer:heartbeat' });
        }, 12000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          this.handleWsMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        this.callbacks.onConnectionStateChange(false);
        const hasAndroid =
          typeof window !== 'undefined' &&
          Boolean((window as unknown as { SwiftBeamAndroid?: unknown }).SwiftBeamAndroid);
        if (
          hasAndroid &&
          this.settings.customServerUrl &&
          this.baseServerUrl !== window.location.origin
        ) {
          this.customFallbackCount += 1;
          if (this.customFallbackCount >= 2 && window.location.protocol.startsWith('http')) {
            this.baseServerUrl = window.location.origin;
          }
        }
        if (!this.destroyed) {
          this.reconnectTimer = window.setTimeout(() => this.openSocket(), 1500);
        }
      };

      ws.onerror = () => {
        this.callbacks.onConnectionStateChange(false);
      };
    } catch {
      this.callbacks.onConnectionStateChange(false);
      if (!this.destroyed) {
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), 2000);
      }
    }
  }

  private sendWs(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public announceSelf() {
    const detected = detectOsAndDeviceType();
    const androidBridge = (
      window as unknown as {
        SwiftBeamAndroid?: { getLanIp?: () => string };
      }
    ).SwiftBeamAndroid;
    const androidIp = androidBridge?.getLanIp?.();
    const lanIps = androidIp && androidIp !== '0.0.0.0' ? [androidIp] : [];

    this.sendWs({
      type: 'peer:announce',
      peer: {
        id: this.peerId,
        alias: this.settings.alias,
        code: this.settings.code,
        deviceType: this.settings.deviceType || detected.deviceType,
        os: detected.os,
        roomId: this.settings.roomId || 'local-wifi',
        lanIps,
      },
    });
  }

  public scanNow() {
    const androidBridge = (
      window as unknown as {
        SwiftBeamAndroid?: { triggerWifiDiscovery?: () => void };
      }
    ).SwiftBeamAndroid;
    androidBridge?.triggerWifiDiscovery?.();
    this.sendWs({ type: 'peer:scan' });
    this.announceSelf();
  }

  private getSelfPeerInfo(): PeerDevice {
    const detected = detectOsAndDeviceType();
    const androidBridge = (
      window as unknown as {
        SwiftBeamAndroid?: { getLanIp?: () => string; getLocalPort?: () => number };
      }
    ).SwiftBeamAndroid;
    const androidIp = androidBridge?.getLanIp?.();
    const lanIps = androidIp && androidIp !== '0.0.0.0' ? [androidIp] : [];
    const localPort = androidBridge?.getLocalPort?.() || 3000;
    return {
      id: this.peerId,
      alias: this.settings.alias,
      code: this.settings.code,
      deviceType: this.settings.deviceType || detected.deviceType,
      os: detected.os,
      roomId: this.settings.roomId || 'local-wifi',
      lanIps,
      port: localPort,
      directUrl: lanIps[0] ? `http://${lanIps[0]}:${localPort}` : undefined,
      source: 'ws',
      lastSeen: Date.now(),
    };
  }

  private handleWsMessage(msg: Record<string, unknown>) {
    const type = String(msg.type || '');

    if (type === 'peers:update') {
      const peers = Array.isArray(msg.peers) ? (msg.peers as PeerDevice[]) : [];
      const filtered = peers.filter((p) => p.id !== this.peerId);
      this.latestPeers = filtered;
      this.callbacks.onPeersUpdate(filtered);
      return;
    }

    if (type === 'transfer:offer') {
      const sender = msg.sender as PeerDevice;
      const files = (msg.files || []) as FileManifestItem[];
      const transferId = String(msg.transferId || '');
      const transport = (msg.transport as 'webrtc' | 'http-parallel') || 'http-parallel';
      const totalBytes = Number(msg.totalBytes || 0);
      const directBaseUrl = msg.directBaseUrl ? String(msg.directBaseUrl) : undefined;

      const offer: IncomingTransferOffer = {
        transferId,
        sender,
        files,
        totalBytes,
        transport,
        roomId: this.settings.roomId,
        directBaseUrl,
        createdAt: Date.now(),
      };
      this.callbacks.onIncomingOffer(offer);
      return;
    }

    if (type === 'transfer:accept') {
      const transferId = String(msg.transferId || '');
      if (this.activeOutgoing && this.activeOutgoing.transferId === transferId) {
        this.activeOutgoing.resolveDecision?.(true);
      }
      return;
    }

    if (type === 'transfer:decline') {
      const transferId = String(msg.transferId || '');
      if (this.activeOutgoing && this.activeOutgoing.transferId === transferId) {
        this.activeOutgoing.resolveDecision?.(false);
      }
      return;
    }

    if (type === 'transfer:cancel') {
      const transferId = String(msg.transferId || '');
      if (this.activeOutgoing && this.activeOutgoing.transferId === transferId) {
        this.activeOutgoing.abortController.abort();
      }
      if (this.activeIncoming && this.activeIncoming.offer.transferId === transferId) {
        this.cleanupIncoming('cancelled');
      }
      return;
    }

    if (type === 'transfer:progress') {
      const transferId = String(msg.transferId || '');
      if (this.activeIncoming && this.activeIncoming.offer.transferId === transferId) {
        const bytesTransferred = Number(msg.bytesTransferred || 0);
        const speedBytesPerSec = Number(msg.speedBytesPerSec || 0);
        const etaSeconds = Number(msg.etaSeconds || 0);
        const currentFileIndex = Number(msg.currentFileIndex || 0);
        const currentFileName = String(msg.currentFileName || '');

        this.callbacks.onTransferProgress({
          transferId,
          direction: 'receive',
          peerAlias: this.activeIncoming.offer.sender.alias,
          peerCode: this.activeIncoming.offer.sender.code,
          files: this.activeIncoming.offer.files,
          currentFileIndex,
          currentFileName,
          bytesTransferred,
          totalBytes: this.activeIncoming.offer.totalBytes,
          speedBytesPerSec,
          etaSeconds,
          transport: this.activeIncoming.offer.transport,
          status: 'transferring',
          startedAt: this.activeIncoming.startedAt,
        });
      }
      return;
    }

    if (type === 'transfer:ready') {
      const transferId = String(msg.transferId || '');
      if (this.activeIncoming && this.activeIncoming.offer.transferId === transferId) {
        this.finalizeHttpReceive(this.activeIncoming.offer);
      }
      return;
    }

    if (type === 'rtc:offer') {
      this.handleRtcOffer(msg);
      return;
    }

    if (type === 'rtc:answer') {
      const transferId = String(msg.transferId || '');
      if (this.activeOutgoing && this.activeOutgoing.transferId === transferId && this.activeOutgoing.rtcPeer) {
        this.activeOutgoing.rtcPeer.setRemoteDescription(
          new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit)
        );
      }
      return;
    }

    if (type === 'rtc:ice') {
      const transferId = String(msg.transferId || '');
      const candidate = msg.candidate as RTCIceCandidateInit | undefined;
      if (!candidate) return;
      if (this.activeOutgoing && this.activeOutgoing.transferId === transferId && this.activeOutgoing.rtcPeer) {
        this.activeOutgoing.rtcPeer.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else if (this.activeIncoming && this.activeIncoming.offer.transferId === transferId && this.activeIncoming.rtcPeer) {
        this.activeIncoming.rtcPeer.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    }
  }

  public acceptOffer(offer: IncomingTransferOffer) {
    this.activeIncoming = {
      offer,
      receivedFiles: [],
      totalBytesReceived: 0,
      startedAt: Date.now(),
      lastProgressTick: Date.now(),
      lastBytesTick: 0,
      speedBps: 0,
    };

    // Handle pure text-only transfers immediately
    const allText = offer.files.every((f) => f.kind === 'text');
    if (allText) {
      this.sendWs({
        type: 'transfer:accept',
        targetId: offer.sender.id,
        transferId: offer.transferId,
      });
      const readyText: ReadyDownloadFile[] = offer.files.map((f) => ({
        transferId: offer.transferId,
        fileId: f.fileId,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        downloadUrl: '',
        isText: true,
        textContent: f.textContent || '',
      }));
      this.callbacks.onFilesReceived(readyText, offer.sender);
      this.callbacks.onTransferCompleted({
        transferId: offer.transferId,
        direction: 'receive',
        peerAlias: offer.sender.alias,
        peerCode: offer.sender.code,
        files: offer.files,
        totalBytes: offer.totalBytes,
        averageSpeedBps: offer.totalBytes,
        status: 'completed',
      });
      this.activeIncoming = null;
      return;
    }

    this.callbacks.onTransferProgress({
      transferId: offer.transferId,
      direction: 'receive',
      peerAlias: offer.sender.alias,
      peerCode: offer.sender.code,
      files: offer.files,
      currentFileIndex: 0,
      currentFileName: offer.files[0]?.name || '',
      bytesTransferred: 0,
      totalBytes: offer.totalBytes,
      speedBytesPerSec: 0,
      etaSeconds: 0,
      transport: offer.transport,
      status: 'transferring',
      startedAt: Date.now(),
    });

    this.sendWs({
      type: 'transfer:accept',
      targetId: offer.sender.id,
      transferId: offer.transferId,
    });
  }

  public declineOffer(offer: IncomingTransferOffer) {
    this.sendWs({
      type: 'transfer:decline',
      targetId: offer.sender.id,
      transferId: offer.transferId,
    });
    this.callbacks.onTransferCompleted({
      transferId: offer.transferId,
      direction: 'receive',
      peerAlias: offer.sender.alias,
      peerCode: offer.sender.code,
      files: offer.files,
      totalBytes: offer.totalBytes,
      averageSpeedBps: 0,
      status: 'declined',
    });
  }

  public cancelActiveTransfer() {
    if (this.activeOutgoing) {
      this.sendWs({
        type: 'transfer:cancel',
        targetId: this.activeOutgoing.targetPeer.id,
        transferId: this.activeOutgoing.transferId,
      });
      this.activeOutgoing.abortController.abort();
      this.activeOutgoing.resolveDecision?.(false);
    }
    if (this.activeIncoming) {
      this.sendWs({
        type: 'transfer:cancel',
        targetId: this.activeIncoming.offer.sender.id,
        transferId: this.activeIncoming.offer.transferId,
      });
      this.cleanupIncoming('cancelled');
    }
  }

  private cleanupIncoming(status: 'cancelled' | 'error') {
    if (!this.activeIncoming) return;
    const { offer, rtcPeer } = this.activeIncoming;
    rtcPeer?.close();
    this.activeIncoming = null;
    this.callbacks.onTransferProgress(null);
    this.callbacks.onTransferCompleted({
      transferId: offer.transferId,
      direction: 'receive',
      peerAlias: offer.sender.alias,
      peerCode: offer.sender.code,
      files: offer.files,
      totalBytes: offer.totalBytes,
      averageSpeedBps: 0,
      status,
    });
  }

  private async handleRtcOffer(msg: Record<string, unknown>) {
    const transferId = String(msg.transferId || '');
    const senderId = String(msg.senderId || '');
    if (!this.activeIncoming || this.activeIncoming.offer.transferId !== transferId) return;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    this.activeIncoming.rtcPeer = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendWs({
          type: 'rtc:ice',
          targetId: senderId,
          transferId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ondatachannel = (event) => {
      const channel = event.channel;
      channel.binaryType = 'arraybuffer';
      this.bindIncomingDataChannel(channel);
    };

    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    this.sendWs({
      type: 'rtc:answer',
      targetId: senderId,
      transferId,
      sdp: answer,
    });
  }

  private bindIncomingDataChannel(channel: RTCDataChannel) {
    let currentMeta: FileManifestItem | null = null;
    let currentChunks: BlobPart[] = [];
    let currentFileBytes = 0;
    let currentFileIndex = 0;

    // Try OPFS for zero-RAM large video streaming on receiver
    let opfsWritable: FileSystemWritableFileStream | null = null;
    let opfsFileHandle: FileSystemFileHandle | null = null;
    let writeQueue: Promise<void> = Promise.resolve();

    const finishTransfer = async () => {
      await writeQueue;
      if (!this.activeIncoming) return;
      const incoming = this.activeIncoming;
      const elapsedSec = Math.max(0.05, (Date.now() - incoming.startedAt) / 1000);
      const avgSpeed = incoming.totalBytesReceived / elapsedSec;

      this.callbacks.onFilesReceived(incoming.receivedFiles, incoming.offer.sender);
      this.callbacks.onTransferProgress(null);
      this.callbacks.onTransferCompleted({
        transferId: incoming.offer.transferId,
        direction: 'receive',
        peerAlias: incoming.offer.sender.alias,
        peerCode: incoming.offer.sender.code,
        files: incoming.offer.files,
        totalBytes: incoming.offer.totalBytes,
        averageSpeedBps: avgSpeed,
        status: 'completed',
      });
      incoming.rtcPeer?.close();
      this.activeIncoming = null;
    };

    channel.onmessage = async (event) => {
      if (!this.activeIncoming) return;
      const data = event.data;

      if (typeof data === 'string') {
        const ctrl = JSON.parse(data) as {
          event: 'FILE_START' | 'FILE_END' | 'ALL_DONE';
          file?: FileManifestItem;
          index?: number;
        };

        if (ctrl.event === 'FILE_START' && ctrl.file) {
          currentMeta = ctrl.file;
          currentFileIndex = ctrl.index || 0;
          currentChunks = [];
          currentFileBytes = 0;
          opfsWritable = null;
          opfsFileHandle = null;

          // Use OPFS when available for files >= 32MB to avoid RAM pressure on 4K videos
          if (currentMeta.size >= 32 * 1024 * 1024 && navigator.storage?.getDirectory) {
            try {
              const root = await navigator.storage.getDirectory();
              opfsFileHandle = await root.getFileHandle(
                `sb_${this.activeIncoming.offer.transferId}_${currentMeta.fileId}`,
                { create: true }
              );
              opfsWritable = await opfsFileHandle.createWritable();
            } catch {
              opfsWritable = null;
              opfsFileHandle = null;
            }
          }
        } else if (ctrl.event === 'FILE_END' && currentMeta) {
          await writeQueue;
          let blobUrl = '';
          if (opfsWritable && opfsFileHandle) {
            await opfsWritable.close();
            const fileObj = await opfsFileHandle.getFile();
            blobUrl = URL.createObjectURL(fileObj);
          } else {
            const blob = new Blob(currentChunks, { type: currentMeta.mimeType });
            blobUrl = URL.createObjectURL(blob);
            currentChunks = [];
          }

          this.activeIncoming.receivedFiles.push({
            transferId: this.activeIncoming.offer.transferId,
            fileId: currentMeta.fileId,
            name: currentMeta.name,
            size: currentMeta.size,
            mimeType: currentMeta.mimeType,
            downloadUrl: blobUrl,
          });
          currentMeta = null;
        } else if (ctrl.event === 'ALL_DONE') {
          await finishTransfer();
        }
        return;
      }

      if (data instanceof ArrayBuffer && currentMeta) {
        const incoming = this.activeIncoming;
        const len = data.byteLength;
        currentFileBytes += len;
        incoming.totalBytesReceived += len;

        if (opfsWritable) {
          const bufCopy = data;
          writeQueue = writeQueue.then(() => opfsWritable!.write(bufCopy));
        } else {
          currentChunks.push(data);
        }

        const now = Date.now();
        if (now - incoming.lastProgressTick >= 150) {
          const dt = (now - incoming.lastProgressTick) / 1000;
          const db = incoming.totalBytesReceived - incoming.lastBytesTick;
          incoming.speedBps = dt > 0 ? db / dt : incoming.speedBps;
          incoming.lastProgressTick = now;
          incoming.lastBytesTick = incoming.totalBytesReceived;

          const remaining = Math.max(0, incoming.offer.totalBytes - incoming.totalBytesReceived);
          const eta = incoming.speedBps > 0 ? remaining / incoming.speedBps : 0;

          this.callbacks.onTransferProgress({
            transferId: incoming.offer.transferId,
            direction: 'receive',
            peerAlias: incoming.offer.sender.alias,
            peerCode: incoming.offer.sender.code,
            files: incoming.offer.files,
            currentFileIndex,
            currentFileName: currentMeta.name,
            bytesTransferred: incoming.totalBytesReceived,
            totalBytes: incoming.offer.totalBytes,
            speedBytesPerSec: incoming.speedBps,
            etaSeconds: eta,
            transport: 'webrtc',
            status: 'transferring',
            startedAt: incoming.startedAt,
          });
        }
      }
    };
  }

  private finalizeHttpReceive(offer: IncomingTransferOffer) {
    if (!this.activeIncoming) return;
    const base =
      offer.directBaseUrl && offer.directBaseUrl.startsWith('http')
        ? this.baseServerUrl.startsWith('http://127.0.0.1') &&
          offer.sender.source === 'udp-lan'
          ? this.baseServerUrl
          : offer.directBaseUrl
        : this.baseServerUrl;
    const elapsedSec = Math.max(0.05, (Date.now() - this.activeIncoming.startedAt) / 1000);
    const avgSpeed = offer.totalBytes / elapsedSec;

    const readyFiles: ReadyDownloadFile[] = offer.files.map((f) => ({
      transferId: offer.transferId,
      fileId: f.fileId,
      name: f.name,
      size: f.size,
      mimeType: f.mimeType,
      downloadUrl: `${base}/api/transfers/${offer.transferId}/file/${f.fileId}`,
    }));

    this.callbacks.onFilesReceived(readyFiles, offer.sender);
    this.callbacks.onTransferProgress(null);
    this.callbacks.onTransferCompleted({
      transferId: offer.transferId,
      direction: 'receive',
      peerAlias: offer.sender.alias,
      peerCode: offer.sender.code,
      files: offer.files,
      totalBytes: offer.totalBytes,
      averageSpeedBps: avgSpeed,
      status: 'completed',
    });
    this.activeIncoming = null;
  }

  public async sendStagedItems(targetPeer: PeerDevice, stagedItems: StagedItem[]): Promise<void> {
    if (stagedItems.length === 0) return;

    const transferId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const manifest: FileManifestItem[] = stagedItems.map((item, idx) => ({
      fileId: `f${idx}_${item.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}`,
      kind: item.kind,
      name: item.name,
      size: item.size,
      mimeType: item.mimeType,
      relativePath: item.relativePath,
      textContent: item.textContent,
    }));

    const totalBytes = manifest.reduce((sum, f) => sum + f.size, 0);
    const abortController = new AbortController();

    const useWebRtc =
      this.settings.engineMode === 'webrtc' ||
      (this.settings.engineMode === 'auto' && targetPeer.source === 'ws');

    const transport: 'webrtc' | 'http-parallel' =
      manifest.every((f) => f.kind === 'text') || !useWebRtc ? 'http-parallel' : 'webrtc';

    const pending: PendingOutgoingTransfer = {
      transferId,
      targetPeer,
      stagedItems,
      manifest,
      totalBytes,
      abortController,
    };
    this.activeOutgoing = pending;

    const startedAt = Date.now();
    this.callbacks.onTransferProgress({
      transferId,
      direction: 'send',
      peerAlias: targetPeer.alias,
      peerCode: targetPeer.code,
      files: manifest,
      currentFileIndex: 0,
      currentFileName: manifest[0]?.name || '',
      bytesTransferred: 0,
      totalBytes,
      speedBytesPerSec: 0,
      etaSeconds: 0,
      transport,
      status: 'waiting-accept',
      startedAt,
    });

    // Send offer to target
    const accepted = await new Promise<boolean>((resolve) => {
      pending.resolveDecision = resolve;
      const directBaseUrl =
        targetPeer.source === 'udp-lan' && targetPeer.directUrl
          ? targetPeer.directUrl
          : this.baseServerUrl;

      this.sendWs({
        type: 'transfer:offer',
        targetId: targetPeer.id,
        transferId,
        sender: this.getSelfPeerInfo(),
        files: manifest,
        totalBytes,
        transport,
        directBaseUrl,
      });

      // Timeout waiting for peer accept after 90s
      window.setTimeout(() => resolve(false), 90000);
    });

    if (!accepted || abortController.signal.aborted) {
      const wasAborted = abortController.signal.aborted;
      this.callbacks.onTransferProgress(null);
      this.callbacks.onTransferCompleted({
        transferId,
        direction: 'send',
        peerAlias: targetPeer.alias,
        peerCode: targetPeer.code,
        files: manifest,
        totalBytes,
        averageSpeedBps: 0,
        status: wasAborted ? 'cancelled' : 'declined',
      });
      this.activeOutgoing = null;
      return;
    }

    // Pure text transfer finishes immediately on accept
    if (manifest.every((f) => f.kind === 'text')) {
      this.callbacks.onTransferProgress(null);
      this.callbacks.onTransferCompleted({
        transferId,
        direction: 'send',
        peerAlias: targetPeer.alias,
        peerCode: targetPeer.code,
        files: manifest,
        totalBytes,
        averageSpeedBps: totalBytes,
        status: 'completed',
      });
      this.activeOutgoing = null;
      return;
    }

    try {
      let sentViaWebRtc = false;

      if (transport === 'webrtc') {
        sentViaWebRtc = await this.tryWebRtcSend(pending, startedAt);
      }

      if (!sentViaWebRtc && !abortController.signal.aborted) {
        await this.sendViaParallelHttp(pending, startedAt);
      }

      if (!abortController.signal.aborted) {
        const elapsed = Math.max(0.05, (Date.now() - startedAt) / 1000);
        this.callbacks.onTransferProgress(null);
        this.callbacks.onTransferCompleted({
          transferId,
          direction: 'send',
          peerAlias: targetPeer.alias,
          peerCode: targetPeer.code,
          files: manifest,
          totalBytes,
          averageSpeedBps: totalBytes / elapsed,
          status: 'completed',
        });
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        this.callbacks.onTransferProgress({
          transferId,
          direction: 'send',
          peerAlias: targetPeer.alias,
          peerCode: targetPeer.code,
          files: manifest,
          currentFileIndex: 0,
          currentFileName: manifest[0]?.name || '',
          bytesTransferred: 0,
          totalBytes,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          transport,
          status: 'error',
          errorMessage: (err as Error).message,
          startedAt,
        });
      }
    } finally {
      pending.rtcPeer?.close();
      this.activeOutgoing = null;
    }
  }

  private async tryWebRtcSend(pending: PendingOutgoingTransfer, startedAt: number): Promise<boolean> {
    if (typeof RTCPeerConnection === 'undefined') return false;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pending.rtcPeer = pc;

    const channel = pc.createDataChannel('swiftbeam-stream', { ordered: true });
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 1024 * 1024;
    pending.rtcChannel = channel;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendWs({
          type: 'rtc:ice',
          targetId: pending.targetPeer.id,
          transferId: pending.transferId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    const opened = await new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => resolve(false), 3000);
      channel.onopen = () => {
        window.clearTimeout(timeout);
        resolve(true);
      };
      channel.onerror = () => {
        window.clearTimeout(timeout);
        resolve(false);
      };

      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => {
          this.sendWs({
            type: 'rtc:offer',
            targetId: pending.targetPeer.id,
            transferId: pending.transferId,
            sdp: offer,
          });
        })
        .catch(() => {
          window.clearTimeout(timeout);
          resolve(false);
        });
    });

    if (!opened) {
      pc.close();
      pending.rtcPeer = undefined;
      pending.rtcChannel = undefined;
      return false;
    }

    // Stream each file in 256 KB slices with zero-RAM file.slice() & backpressure
    let totalSent = 0;
    let lastTick = Date.now();
    let lastBytes = 0;
    let speedBps = 0;

    for (let idx = 0; idx < pending.stagedItems.length; idx++) {
      const item = pending.stagedItems[idx];
      const meta = pending.manifest[idx];
      if (!item.file) continue;

      channel.send(JSON.stringify({ event: 'FILE_START', file: meta, index: idx }));

      let offset = 0;
      while (offset < item.file.size) {
        if (pending.abortController.signal.aborted) {
          throw new Error('Cancelled');
        }

        if (channel.bufferedAmount > WEBRTC_MAX_BUFFERED) {
          await new Promise<void>((res) => {
            const onLow = () => {
              channel.removeEventListener('bufferedamountlow', onLow);
              res();
            };
            channel.addEventListener('bufferedamountlow', onLow);
          });
        }

        const slice = item.file.slice(offset, offset + WEBRTC_CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        channel.send(buf);

        offset += buf.byteLength;
        totalSent += buf.byteLength;

        const now = Date.now();
        if (now - lastTick >= 150) {
          const dt = (now - lastTick) / 1000;
          speedBps = dt > 0 ? (totalSent - lastBytes) / dt : speedBps;
          lastTick = now;
          lastBytes = totalSent;

          const remaining = Math.max(0, pending.totalBytes - totalSent);
          const eta = speedBps > 0 ? remaining / speedBps : 0;

          this.callbacks.onTransferProgress({
            transferId: pending.transferId,
            direction: 'send',
            peerAlias: pending.targetPeer.alias,
            peerCode: pending.targetPeer.code,
            files: pending.manifest,
            currentFileIndex: idx,
            currentFileName: meta.name,
            bytesTransferred: totalSent,
            totalBytes: pending.totalBytes,
            speedBytesPerSec: speedBps,
            etaSeconds: eta,
            transport: 'webrtc',
            status: 'transferring',
            startedAt,
          });
        }
      }

      channel.send(JSON.stringify({ event: 'FILE_END', index: idx }));
    }

    channel.send(JSON.stringify({ event: 'ALL_DONE' }));
    // Give SCTP buffer a brief moment to flush before closing
    while (channel.bufferedAmount > 0 && !pending.abortController.signal.aborted) {
      await new Promise((r) => setTimeout(r, 40));
    }
    return true;
  }

  private async sendViaParallelHttp(
    pending: PendingOutgoingTransfer,
    startedAt: number
  ): Promise<void> {
    const base =
      pending.targetPeer.source === 'udp-lan' && pending.targetPeer.directUrl
        ? pending.targetPeer.directUrl
        : this.baseServerUrl;

    const initRes = await fetch(`${base}/api/transfers/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transferId: pending.transferId,
        senderId: this.peerId,
        targetId: pending.targetPeer.id,
        files: pending.manifest.map((f) => ({
          fileId: f.fileId,
          name: f.name,
          size: f.size,
          mimeType: f.mimeType,
        })),
      }),
      signal: pending.abortController.signal,
    });

    if (!initRes.ok) {
      throw new Error('Failed to initialize high-speed transfer session.');
    }

    const chunkBytes = this.settings.chunkSizeMb * 1024 * 1024;
    const concurrency = this.settings.parallelStreams;

    let totalUploaded = 0;
    let lastTick = Date.now();
    let lastBytes = 0;
    let speedBps = 0;

    const reportProgress = (fileIdx: number, fileName: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastTick < 150) return;
      const dt = (now - lastTick) / 1000;
      if (dt > 0) {
        speedBps = (totalUploaded - lastBytes) / dt;
      }
      lastTick = now;
      lastBytes = totalUploaded;
      const remaining = Math.max(0, pending.totalBytes - totalUploaded);
      const eta = speedBps > 0 ? remaining / speedBps : 0;

      const state: ActiveTransferState = {
        transferId: pending.transferId,
        direction: 'send',
        peerAlias: pending.targetPeer.alias,
        peerCode: pending.targetPeer.code,
        files: pending.manifest,
        currentFileIndex: fileIdx,
        currentFileName: fileName,
        bytesTransferred: totalUploaded,
        totalBytes: pending.totalBytes,
        speedBytesPerSec: speedBps,
        etaSeconds: eta,
        transport: 'http-parallel',
        status: 'transferring',
        startedAt,
      };

      this.callbacks.onTransferProgress(state);
      this.sendWs({
        type: 'transfer:progress',
        targetId: pending.targetPeer.id,
        transferId: pending.transferId,
        bytesTransferred: totalUploaded,
        speedBytesPerSec: speedBps,
        etaSeconds: eta,
        currentFileIndex: fileIdx,
        currentFileName: fileName,
      });
    };

    for (let idx = 0; idx < pending.stagedItems.length; idx++) {
      const item = pending.stagedItems[idx];
      const meta = pending.manifest[idx];
      if (!item.file) continue;

      const file = item.file;
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkBytes));
      let nextChunkIndex = 0;

      const worker = async () => {
        while (true) {
          if (pending.abortController.signal.aborted) {
            throw new Error('Cancelled');
          }
          const chunkIdx = nextChunkIndex++;
          if (chunkIdx >= totalChunks) break;

          const offset = chunkIdx * chunkBytes;
          const slice = file.slice(offset, Math.min(file.size, offset + chunkBytes));
          const buffer = await slice.arrayBuffer();

          const res = await fetch(
            `${base}/api/transfers/${pending.transferId}/file/${meta.fileId}/chunk`,
            {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Chunk-Offset': String(offset),
                'X-Chunk-Index': String(chunkIdx),
              },
              body: buffer,
              signal: pending.abortController.signal,
            }
          );

          if (!res.ok) {
            throw new Error(`Chunk upload failed (${res.status})`);
          }

          totalUploaded += buffer.byteLength;
          reportProgress(idx, meta.name);
        }
      };

      const workerCount = Math.min(concurrency, totalChunks);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      reportProgress(idx, meta.name, true);
    }

    await fetch(`${base}/api/transfers/${pending.transferId}/complete`, {
      method: 'POST',
      signal: pending.abortController.signal,
    });
  }

  public getLatestPeers(): PeerDevice[] {
    return this.latestPeers;
  }
}
