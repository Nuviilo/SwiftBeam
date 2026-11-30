import type { AppSettings, DeviceType, StagedItem } from '../types';

const ADJECTIVES = [
  'Quiet',
  'Silver',
  'Amber',
  'Swift',
  'Clear',
  'Nordic',
  'Coastal',
  'Boreal',
  'Bright',
  'Crisp',
  'Cobalt',
  'Cedar',
];

const NOUNS = [
  'Falcon',
  'Cedar',
  'River',
  'Otter',
  'Finch',
  'Compass',
  'Horizon',
  'Harbor',
  'Sparrow',
  'Beacon',
  'Summit',
  'Lantern',
];

export function generateRandomAlias(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${adj} ${noun}`;
}

export function generateDeviceCode(): string {
  const num = Math.floor(10 + Math.random() * 89);
  return `#${num}`;
}

export function detectOsAndDeviceType(): { os: string; deviceType: DeviceType } {
  const ua = navigator.userAgent || '';
  const isElectron = /Electron/i.test(ua);
  const isAndroidBridge = Boolean((window as unknown as { SwiftBeamAndroid?: unknown }).SwiftBeamAndroid);

  if (isAndroidBridge || /Android/i.test(ua)) {
    const isTablet = !/Mobile/i.test(ua);
    return { os: 'Android', deviceType: isTablet ? 'tablet' : 'phone' };
  }
  if (/iPhone|iPod/i.test(ua)) {
    return { os: 'iOS', deviceType: 'phone' };
  }
  if (/iPad/i.test(ua)) {
    return { os: 'iPadOS', deviceType: 'tablet' };
  }
  if (/Windows/i.test(ua)) {
    return { os: isElectron ? 'Windows App' : 'Windows', deviceType: 'desktop' };
  }
  if (/Mac OS X|Macintosh/i.test(ua)) {
    return { os: isElectron ? 'macOS App' : 'macOS', deviceType: 'laptop' };
  }
  if (/Linux/i.test(ua)) {
    return { os: isElectron ? 'Linux App' : 'Linux', deviceType: 'desktop' };
  }
  return { os: 'Web', deviceType: 'browser' };
}

export function getOrCreatePeerId(): string {
  const key = 'swiftbeam_peer_id';
  let existing = sessionStorage.getItem(key);
  if (!existing) {
    existing =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `peer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, existing);
  }
  return existing;
}

export function loadSettings(): AppSettings {
  const detected = detectOsAndDeviceType();
  const defaults: AppSettings = {
    alias: generateRandomAlias(),
    code: generateDeviceCode(),
    deviceType: detected.deviceType,
    roomId: 'local-wifi',
    chunkSizeMb: 8,
    parallelStreams: 4,
    engineMode: 'auto',
    autoAcceptFavorites: false,
    autoDownloadReceived: true,
    customServerUrl: '',
    theme: 'dark',
  };

  try {
    const raw = localStorage.getItem('swiftbeam_settings_v1');
    if (!raw) {
      localStorage.setItem('swiftbeam_settings_v1', JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...defaults,
      ...parsed,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem('swiftbeam_settings_v1', JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem('swiftbeam_favorites_v1');
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveFavorites(ids: string[]): void {
  try {
    localStorage.setItem('swiftbeam_favorites_v1', JSON.stringify(ids));
  } catch {
    // Ignore
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  const decimals = idx === 0 ? 0 : idx >= 3 ? 2 : 1;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.0 MB/s';
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins < 60) {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${String(remMins).padStart(2, '0')}m`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export async function probeVideoMetadata(
  file: File
): Promise<{ duration?: number; width?: number; height?: number } | undefined> {
  if (!file.type.startsWith('video/')) return undefined;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = () => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(undefined);
    }, 2000);

    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const meta = {
        duration: Number.isFinite(video.duration) ? video.duration : undefined,
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
      };
      cleanup();
      resolve(meta);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(undefined);
    };

    video.src = url;
  });
}

export async function filesToStagedItems(files: FileList | File[]): Promise<StagedItem[]> {
  const arr = Array.from(files);
  const items: StagedItem[] = [];

  for (const file of arr) {
    const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const relativePath =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined;
    const videoMeta = await probeVideoMetadata(file);
    items.push({
      id,
      kind: 'file',
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      relativePath,
      file,
      videoMeta,
    });
  }

  return items;
}
