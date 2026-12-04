import dgram from 'dgram';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

interface PeerRecord {
  id: string;
  alias: string;
  code: string;
  deviceType: string;
  os: string;
  roomId: string;
  lanIps: string[];
  port: number;
  directUrl?: string;
  source: 'ws' | 'udp-lan';
  lastSeen: number;
  ws?: WebSocket;
}

interface TransferFileRecord {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  diskPath: string;
  bytesWritten: number;
  completed: boolean;
}

interface TransferSessionRecord {
  transferId: string;
  senderId: string;
  targetId: string;
  dirPath: string;
  files: Map<string, TransferFileRecord>;
  createdAt: number;
  completed: boolean;
}

const UDP_MULTICAST_ADDR = '239.255.42.99';
const UDP_PORT = 53318;
const TRANSFER_TTL_MS = 30 * 60 * 1000;

interface LanInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  broadcast: string;
  score: number;
}

function computeBroadcastAddress(ip: string, netmask: string): string {
  const ipParts = ip.split('.').map((n) => Number(n) & 0xff);
  const maskParts = netmask.split('.').map((n) => Number(n) & 0xff);
  if (ipParts.length !== 4 || maskParts.length !== 4) {
    return '255.255.255.255';
  }
  return ipParts
    .map((part, idx) => (part | (~maskParts[idx] & 0xff)) & 0xff)
    .join('.');
}

function getLanInterfaces(): LanInterfaceInfo[] {
  const interfaces = os.networkInterfaces();
  const results: LanInterfaceInfo[] = [];
  const virtualPattern =
    /vethernet|wsl|virtualbox|vbox|vmware|docker|hyper-v|loopback|utun|tun|tap|br-|virbr/i;
  const physicalPattern = /wi-?fi|wlan|wl|eth|en|ethernet/i;

  for (const [name, ifaceList] of Object.entries(interfaces)) {
    if (!ifaceList) continue;
    for (const iface of ifaceList) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('169.254.')) continue;

      let score = 0;
      if (iface.address.startsWith('192.168.')) score += 50;
      else if (iface.address.startsWith('10.')) score += 40;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(iface.address)) score += 15;

      if (physicalPattern.test(name)) score += 30;
      if (virtualPattern.test(name)) score -= 80;

      results.push({
        name,
        address: iface.address,
        netmask: iface.netmask || '255.255.255.0',
        broadcast: computeBroadcastAddress(iface.address, iface.netmask || '255.255.255.0'),
        score,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

function getLanIpv4Addresses(): string[] {
  return getLanInterfaces().map((iface) => iface.address);
}

function getWorkspaceRoot(): string {
  // Works reliably in both ESM (tsx) and CJS (esbuild Electron bundle)
  if (typeof __dirname !== 'undefined' && fs.existsSync(path.join(__dirname, '..', 'dist'))) {
    return path.resolve(__dirname, '..');
  }
  return process.cwd();
}

function sanitizeFileName(name: string): string {
  return path.basename(name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'file.bin';
}

export async function startServer(options?: {
  port?: number;
  storageDir?: string;
  rootDir?: string;
}) {
  const port = options?.port ?? Number(process.env.PORT || 3000);
  const rootDir = options?.rootDir || getWorkspaceRoot();
  const transferRoot =
    options?.storageDir ||
    process.env.SWIFTBEAM_STORAGE_DIR ||
    path.join(os.tmpdir(), 'swiftbeam-transfers');

  fs.mkdirSync(transferRoot, { recursive: true });

  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Tune HTTP server timeouts for multi-gigabyte video streams
  server.requestTimeout = 0;
  server.headersTimeout = 60000;
  server.keepAliveTimeout = 65000;

  // Enable CORS so Android APK / LAN peers can stream directly across local IPs
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Chunk-Offset, X-Chunk-Index, Range'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  const wsPeers = new Map<string, PeerRecord>();
  const udpLanPeers = new Map<string, PeerRecord>();
  const transfers = new Map<string, TransferSessionRecord>();
  const serverNodeId = `node-${os.hostname()}-${process.pid}`;
  let udpDiscoveryActive = false;

  function serializePeersForRoom(roomId: string) {
    const now = Date.now();
    const list: Array<Omit<PeerRecord, 'ws'>> = [];

    for (const peer of wsPeers.values()) {
      if (peer.roomId === roomId) {
        const { ws: _ws, ...rest } = peer;
        list.push(rest);
      }
    }

    for (const [key, peer] of udpLanPeers.entries()) {
      if (now - peer.lastSeen > 7000) {
        udpLanPeers.delete(key);
        continue;
      }
      if (peer.roomId === roomId && !wsPeers.has(peer.id)) {
        list.push(peer);
      }
    }

    return list;
  }

  function broadcastPeersForRoom(roomId: string) {
    const payload = JSON.stringify({
      type: 'peers:update',
      peers: serializePeersForRoom(roomId),
    });

    for (const peer of wsPeers.values()) {
      if (peer.roomId === roomId && peer.ws && peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  }

  let actualListenPort = port;

  async function forwardToPeer(targetId: string, message: Record<string, unknown>): Promise<boolean> {
    const target = wsPeers.get(targetId);
    if (target && target.ws && target.ws.readyState === WebSocket.OPEN) {
      target.ws.send(JSON.stringify(message));
      return true;
    }

    const udpTarget = udpLanPeers.get(targetId);
    if (udpTarget && udpTarget.directUrl) {
      try {
        const res = await fetch(`${udpTarget.directUrl}/api/lan-signal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...message, targetId }),
          signal: AbortSignal.timeout(4000),
        });
        return res.ok;
      } catch {
        return false;
      }
    }

    return false;
  }

  // WebSocket signaling & instant device discovery
  wss.on('connection', (ws) => {
    let currentPeerId: string | null = null;
    let currentRoomId = 'local-wifi';

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'peer:announce') {
        const peerData = (msg.peer || {}) as Partial<PeerRecord>;
        if (!peerData.id) return;

        const previousRoom = currentRoomId;
        currentPeerId = String(peerData.id);
        currentRoomId = String(peerData.roomId || 'local-wifi');

        const lanIps = getLanIpv4Addresses();
        const record: PeerRecord = {
          id: currentPeerId,
          alias: String(peerData.alias || 'Unnamed Device').slice(0, 40),
          code: String(peerData.code || '#00').slice(0, 8),
          deviceType: String(peerData.deviceType || 'browser'),
          os: String(peerData.os || 'Web'),
          roomId: currentRoomId,
          lanIps: Array.isArray(peerData.lanIps) && peerData.lanIps.length > 0 ? peerData.lanIps : lanIps,
          port: actualListenPort,
          directUrl: peerData.directUrl
            ? String(peerData.directUrl)
            : lanIps[0]
              ? `http://${lanIps[0]}:${actualListenPort}`
              : undefined,
          source: 'ws',
          lastSeen: Date.now(),
          ws,
        };

        wsPeers.set(currentPeerId, record);

        if (previousRoom !== currentRoomId) {
          broadcastPeersForRoom(previousRoom);
        }
        broadcastPeersForRoom(currentRoomId);
        broadcastUdpBeacon();
        broadcastDiscoverProbe();
        return;
      }

      if (type === 'peer:scan') {
        if (currentPeerId) {
          broadcastUdpBeacon();
          broadcastDiscoverProbe();
          ws.send(
            JSON.stringify({
              type: 'peers:update',
              peers: serializePeersForRoom(currentRoomId),
            })
          );
        }
        return;
      }

      if (type === 'peer:heartbeat') {
        if (currentPeerId && wsPeers.has(currentPeerId)) {
          const existing = wsPeers.get(currentPeerId)!;
          existing.lastSeen = Date.now();
        }
        return;
      }

      // Direct peer-to-peer signaling messages (offer, accept, decline, cancel, webrtc, progress)
      if (
        type === 'transfer:offer' ||
        type === 'transfer:accept' ||
        type === 'transfer:decline' ||
        type === 'transfer:cancel' ||
        type === 'transfer:progress' ||
        type === 'transfer:ready' ||
        type === 'rtc:offer' ||
        type === 'rtc:answer' ||
        type === 'rtc:ice'
      ) {
        const targetId = String(msg.targetId || '');
        if (!targetId) return;
        const delivered = await forwardToPeer(targetId, {
          ...msg,
          senderId: currentPeerId,
        });
        if (!delivered && type === 'transfer:offer') {
          ws.send(
            JSON.stringify({
              type: 'transfer:error',
              transferId: msg.transferId,
              error: 'Target device disconnected before receiving the request.',
            })
          );
        }
      }
    });

    ws.on('close', () => {
      if (currentPeerId) {
        const existing = wsPeers.get(currentPeerId);
        if (existing && existing.ws === ws) {
          wsPeers.delete(currentPeerId);
          broadcastPeersForRoom(currentRoomId);
        }
      }
    });
  });

  // UDP Multicast + Subnet Broadcast LAN Discovery (Works across Windows, Linux, and Android)
  let udpSocket: dgram.Socket | null = null;
  let udpTimer: NodeJS.Timeout | null = null;

  function buildBeaconBuffer(): Buffer | null {
    const interfaces = getLanInterfaces();
    if (interfaces.length === 0) return null;

    const activeLocalPeers = Array.from(wsPeers.values()).map((p) => ({
      id: p.id,
      alias: p.alias,
      code: p.code,
      deviceType: p.deviceType,
      os: p.os,
      roomId: p.roomId,
    }));

    return Buffer.from(
      JSON.stringify({
        magic: 'SWIFTBEAM_V1',
        nodeId: serverNodeId,
        port: actualListenPort,
        lanIp: interfaces[0].address,
        peers: activeLocalPeers,
      })
    );
  }

  function sendPacketToAllLanTargets(packet: Buffer) {
    if (!udpSocket || !udpDiscoveryActive) return;
    const targets = new Set<string>([UDP_MULTICAST_ADDR, '255.255.255.255']);
    for (const iface of getLanInterfaces()) {
      targets.add(iface.broadcast);
    }
    for (const target of targets) {
      try {
        udpSocket.send(packet, 0, packet.length, UDP_PORT, target);
      } catch {
        // Ignore transient per-interface send errors
      }
    }
  }

  function broadcastUdpBeacon() {
    const beacon = buildBeaconBuffer();
    if (!beacon) return;
    sendPacketToAllLanTargets(beacon);
  }

  function broadcastDiscoverProbe() {
    const probe = Buffer.from(
      JSON.stringify({
        magic: 'SWIFTBEAM_DISCOVER',
        nodeId: serverNodeId,
        port: actualListenPort,
      })
    );
    sendPacketToAllLanTargets(probe);
  }

  try {
    udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    let boundDone = false;
    udpSocket.on('error', (err: NodeJS.ErrnoException) => {
      if (!boundDone && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        boundDone = true;
        try {
          udpSocket?.bind(0);
        } catch {
          // ignore
        }
      }
    });

    udpSocket.on('listening', () => {
      boundDone = true;
      try {
        udpSocket?.setBroadcast(true);
        udpSocket?.setMulticastTTL(64);
        for (const iface of getLanInterfaces()) {
          try {
            udpSocket?.addMembership(UDP_MULTICAST_ADDR, iface.address);
          } catch {
            // Some virtual adapters do not support multicast
          }
        }
        try {
          udpSocket?.addMembership(UDP_MULTICAST_ADDR);
        } catch {
          // Ignore if already joined
        }
        udpDiscoveryActive = true;
        broadcastUdpBeacon();
        broadcastDiscoverProbe();
      } catch {
        udpDiscoveryActive = false;
      }
    });

    udpSocket.on('message', (msgBuffer, rinfo) => {
      try {
        const data = JSON.parse(msgBuffer.toString());
        if (data.nodeId === serverNodeId) return;

        if (data.magic === 'SWIFTBEAM_DISCOVER') {
          const reply = buildBeaconBuffer();
          if (reply && udpSocket) {
            try {
              udpSocket.send(reply, 0, reply.length, rinfo.port || UDP_PORT, rinfo.address);
            } catch {
              // ignore
            }
          }
          return;
        }

        if (data.magic !== 'SWIFTBEAM_V1') return;
        const remoteIp = rinfo.address || data.lanIp;
        const remotePort = Number(data.port || 3000);
        const peers = Array.isArray(data.peers) ? data.peers : [];
        const touchedRooms = new Set<string>();

        for (const p of peers) {
          if (!p?.id || wsPeers.has(p.id)) continue;
          const roomId = String(p.roomId || 'local-wifi');
          udpLanPeers.set(p.id, {
            id: String(p.id),
            alias: String(p.alias || 'LAN Device'),
            code: String(p.code || '#00'),
            deviceType: String(p.deviceType || 'desktop'),
            os: String(p.os || 'LAN'),
            roomId,
            lanIps: [remoteIp],
            port: remotePort,
            directUrl: `http://${remoteIp}:${remotePort}`,
            source: 'udp-lan',
            lastSeen: Date.now(),
          });
          touchedRooms.add(roomId);
        }

        for (const room of touchedRooms) {
          broadcastPeersForRoom(room);
        }
      } catch {
        // Ignore malformed packets
      }
    });

    udpSocket.bind(UDP_PORT);

    let beaconTick = 0;
    udpTimer = setInterval(() => {
      beaconTick += 1;
      broadcastUdpBeacon();
      if (udpLanPeers.size === 0 || beaconTick % 3 === 0) {
        broadcastDiscoverProbe();
      }
    }, 1200);
  } catch {
    udpDiscoveryActive = false;
  }

  // Network info endpoint for nearby device discovery
  app.get('/api/network-info', (_req, res) => {
    res.json({
      lanIps: getLanIpv4Addresses(),
      port: actualListenPort,
      hostname: os.hostname(),
      udpDiscoveryActive,
      udpPort: UDP_PORT,
    });
  });

  // Cross-instance LAN signaling relay (allows separate SwiftBeam.exe / Android nodes to handshake directly)
  app.post('/api/lan-signal', async (req, res) => {
    const msg = req.body as Record<string, unknown>;
    const targetId = String(msg?.targetId || '');
    if (!targetId) {
      res.status(400).json({ error: 'Missing targetId' });
      return;
    }
    const target = wsPeers.get(targetId);
    if (target && target.ws && target.ws.readyState === WebSocket.OPEN) {
      target.ws.send(JSON.stringify(msg));
      res.json({ ok: true });
      return;
    }
    res.status(404).json({ error: 'Local peer not found' });
  });

  // High-speed chunked transfer initialization (zero RAM buffering, writes directly to disk)
  app.post('/api/transfers/init', async (req, res) => {
    try {
      const { transferId, senderId, targetId, files } = req.body as {
        transferId: string;
        senderId: string;
        targetId: string;
        files: Array<{ fileId: string; name: string; size: number; mimeType?: string }>;
      };

      if (!transferId || !Array.isArray(files) || files.length === 0) {
        res.status(400).json({ error: 'Invalid transfer initialization payload.' });
        return;
      }

      const safeTransferId = transferId.replace(/[^a-zA-Z0-9_-]/g, '');
      const dirPath = path.join(transferRoot, safeTransferId);
      await fs.promises.mkdir(dirPath, { recursive: true });

      const fileMap = new Map<string, TransferFileRecord>();
      for (const f of files) {
        const safeFileId = String(f.fileId).replace(/[^a-zA-Z0-9_-]/g, '');
        const safeName = sanitizeFileName(f.name);
        const diskPath = path.join(dirPath, `${safeFileId}_${safeName}`);
        await fs.promises.writeFile(diskPath, Buffer.alloc(0));
        fileMap.set(safeFileId, {
          fileId: safeFileId,
          name: safeName,
          size: Number(f.size || 0),
          mimeType: String(f.mimeType || 'application/octet-stream'),
          diskPath,
          bytesWritten: 0,
          completed: false,
        });
      }

      transfers.set(safeTransferId, {
        transferId: safeTransferId,
        senderId: String(senderId || ''),
        targetId: String(targetId || ''),
        dirPath,
        files: fileMap,
        createdAt: Date.now(),
        completed: false,
      });

      res.json({ ok: true, transferId: safeTransferId });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Parallel raw binary chunk upload (up to 32 MB per chunk, random-offset disk write)
  app.put(
    '/api/transfers/:transferId/file/:fileId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '32mb' }),
    async (req, res) => {
      try {
        const { transferId, fileId } = req.params;
        const session = transfers.get(transferId);
        if (!session) {
          res.status(404).json({ error: 'Transfer session not found.' });
          return;
        }
        const fileRec = session.files.get(fileId);
        if (!fileRec) {
          res.status(404).json({ error: 'File record not found.' });
          return;
        }

        const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const offset = Number(req.headers['x-chunk-offset'] || 0);

        if (chunkBuffer.length > 0) {
          const handle = await fs.promises.open(fileRec.diskPath, 'r+');
          try {
            await handle.write(chunkBuffer, 0, chunkBuffer.length, offset);
          } finally {
            await handle.close();
          }
          fileRec.bytesWritten += chunkBuffer.length;
        }

        res.json({ ok: true, bytesWritten: fileRec.bytesWritten });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  );

  // Mark transfer complete & notify target
  app.post('/api/transfers/:transferId/complete', (req, res) => {
    const { transferId } = req.params;
    const session = transfers.get(transferId);
    if (!session) {
      res.status(404).json({ error: 'Transfer session not found.' });
      return;
    }

    session.completed = true;
    for (const fileRec of session.files.values()) {
      fileRec.completed = true;
    }

    if (session.targetId) {
      void forwardToPeer(session.targetId, {
        type: 'transfer:ready',
        transferId,
        senderId: session.senderId,
      });
    }

    res.json({ ok: true });
  });

  // High-speed disk streaming download with HTTP Range support for large videos
  app.get('/api/transfers/:transferId/file/:fileId', async (req, res) => {
    const { transferId, fileId } = req.params;
    const session = transfers.get(transferId);
    if (!session) {
      res.status(404).json({ error: 'Transfer expired or not found.' });
      return;
    }
    const fileRec = session.files.get(fileId);
    if (!fileRec || !fs.existsSync(fileRec.diskPath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const stat = await fs.promises.stat(fileRec.diskPath);
    const totalSize = stat.size;
    const inline = req.query.inline === '1';

    res.setHeader('Content-Type', fileRec.mimeType || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(fileRec.name)}"`
    );

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunkSize);
      fs.createReadStream(fileRec.diskPath, { start, end, highWaterMark: 1024 * 1024 }).pipe(res);
    } else {
      res.setHeader('Content-Length', totalSize);
      fs.createReadStream(fileRec.diskPath, { highWaterMark: 1024 * 1024 }).pipe(res);
    }
  });

  // Cleanup expired temp transfers periodically
  const cleanupTimer = setInterval(async () => {
    const now = Date.now();
    for (const [id, session] of transfers.entries()) {
      if (now - session.createdAt > TRANSFER_TTL_MS) {
        transfers.delete(id);
        await fs.promises.rm(session.dirPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  }, 5 * 60 * 1000);

  // Vite dev middleware vs static production serving
  const isProd = process.env.NODE_ENV === 'production' || process.env.ELECTRON_RUN === '1';
  if (!isProd) {
    const viteModule = 'vite';
    const { createServer: createViteServer } = await import(viteModule);
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(rootDir, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.removeListener('listening', onListening);
      if (udpTimer) clearInterval(udpTimer);
      clearInterval(cleanupTimer);
      if (udpSocket) {
        try {
          udpSocket.close();
        } catch {
          // ignore
        }
      }
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  actualListenPort = actualPort;

  return {
    port: actualPort,
    close: async () => {
      if (udpTimer) clearInterval(udpTimer);
      clearInterval(cleanupTimer);
      if (udpSocket) {
        try {
          udpSocket.close();
        } catch {
          // ignore
        }
      }
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// Auto-start when executed directly via `tsx server.ts` or `node dist-server/server.cjs`
if (process.env.ELECTRON_RUN !== '1') {
  startServer().then(({ port }) => {
    console.log(`SwiftBeam server listening on http://0.0.0.0:${port}`);
  });
}
