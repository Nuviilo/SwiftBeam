export type DeviceType = 'desktop' | 'laptop' | 'phone' | 'tablet' | 'browser';

export type NavTab = 'receive' | 'send' | 'settings';

export type TransferEngineMode = 'auto' | 'webrtc' | 'http-parallel';

export interface PeerDevice {
  id: string;
  alias: string;
  code: string;
  deviceType: DeviceType;
  os: string;
  roomId: string;
  lanIps: string[];
  port: number;
  directUrl?: string;
  isFavorite?: boolean;
  source: 'ws' | 'udp-lan';
  lastSeen: number;
}

export interface StagedItem {
  id: string;
  kind: 'file' | 'text';
  name: string;
  size: number;
  mimeType: string;
  relativePath?: string;
  file?: File;
  textContent?: string;
  videoMeta?: {
    duration?: number;
    width?: number;
    height?: number;
  };
}

export interface FileManifestItem {
  fileId: string;
  kind: 'file' | 'text';
  name: string;
  size: number;
  mimeType: string;
  relativePath?: string;
  textContent?: string;
}

export interface IncomingTransferOffer {
  transferId: string;
  sender: PeerDevice;
  files: FileManifestItem[];
  totalBytes: number;
  transport: 'webrtc' | 'http-parallel';
  roomId: string;
  directBaseUrl?: string;
  createdAt: number;
}

export interface ActiveTransferState {
  transferId: string;
  direction: 'send' | 'receive';
  peerAlias: string;
  peerCode: string;
  files: FileManifestItem[];
  currentFileIndex: number;
  currentFileName: string;
  bytesTransferred: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number;
  transport: 'webrtc' | 'http-parallel';
  status: 'negotiating' | 'waiting-accept' | 'transferring' | 'completed' | 'declined' | 'error' | 'cancelled';
  errorMessage?: string;
  startedAt: number;
}

export interface TransferHistoryEntry {
  id: string;
  direction: 'send' | 'receive';
  peerAlias: string;
  peerCode: string;
  fileNames: string[];
  fileCount: number;
  totalBytes: number;
  averageSpeedBps: number;
  status: 'completed' | 'declined' | 'cancelled' | 'error';
  timestamp: number;
}

export interface AppSettings {
  alias: string;
  code: string;
  deviceType: DeviceType;
  roomId: string;
  chunkSizeMb: 2 | 4 | 8 | 16;
  parallelStreams: 1 | 2 | 4 | 6;
  engineMode: TransferEngineMode;
  autoAcceptFavorites: boolean;
  autoDownloadReceived: boolean;
  customServerUrl: string;
  theme: 'dark' | 'light';
}

export interface NetworkInfo {
  lanIps: string[];
  port: number;
  hostname: string;
  udpDiscoveryActive: boolean;
  udpPort: number;
}
