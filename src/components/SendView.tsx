import React, { useRef, useState } from 'react';
import {
  Clipboard,
  File as FileIcon,
  Film,
  Folder,
  Globe,
  Heart,
  Laptop,
  Monitor,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  Target,
  Type,
  X,
} from 'lucide-react';
import type { AppSettings, NetworkInfo, PeerDevice, StagedItem } from '../types';
import { filesToStagedItems, formatBytes, formatDuration } from '../lib/device';

interface SendViewProps {
  settings: AppSettings;
  peers: PeerDevice[];
  favorites: string[];
  stagedItems: StagedItem[];
  wsConnected: boolean;
  networkInfo: NetworkInfo | null;
  onAddStagedItems: (items: StagedItem[]) => void;
  onRemoveStagedItem: (id: string) => void;
  onClearStaged: () => void;
  onSendToPeer: (peer: PeerDevice) => void;
  onToggleFavorite: (peerId: string) => void;
  onScanNow: () => void;
  onOpenManualPair: () => void;
  onOpenReceiveLink: () => void;
  onUpdateSpeedSettings: (chunkSizeMb: 2 | 4 | 8 | 16, parallelStreams: 1 | 2 | 4 | 6) => void;
}

function DeviceIcon({ type }: { type: PeerDevice['deviceType'] }) {
  switch (type) {
    case 'phone':
      return <Smartphone className="w-5 h-5" />;
    case 'tablet':
      return <Tablet className="w-5 h-5" />;
    case 'laptop':
      return <Laptop className="w-5 h-5" />;
    case 'desktop':
      return <Monitor className="w-5 h-5" />;
    default:
      return <Globe className="w-5 h-5" />;
  }
}

export const SendView: React.FC<SendViewProps> = ({
  settings,
  peers,
  favorites,
  stagedItems,
  wsConnected,
  networkInfo,
  onAddStagedItems,
  onRemoveStagedItem,
  onClearStaged,
  onSendToPeer,
  onToggleFavorite,
  onScanNow,
  onOpenManualPair,
  onOpenReceiveLink,
  onUpdateSpeedSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [speedPopoverOpen, setSpeedPopoverOpen] = useState(false);
  const [troubleshootOpen, setTroubleshootOpen] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const totalStagedBytes = stagedItems.reduce((sum, i) => sum + i.size, 0);

  const visiblePeers = favoritesOnly
    ? peers.filter((p) => favorites.includes(p.id))
    : peers;

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const newItems = await filesToStagedItems(fileList);
    onAddStagedItems(newItems);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const items = await filesToStagedItems(e.dataTransfer.files);
      onAddStagedItems(items);
    }
  };

  const handlePaste = async () => {
    try {
      if (navigator.clipboard?.read) {
        try {
          const clipItems = await navigator.clipboard.read();
          const collectedFiles: File[] = [];
          for (const clipItem of clipItems) {
            for (const type of clipItem.types) {
              if (type.startsWith('image/') || type.startsWith('video/')) {
                const blob = await clipItem.getType(type);
                const ext = type.split('/')[1] || 'bin';
                collectedFiles.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type }));
              }
            }
          }
          if (collectedFiles.length > 0) {
            const staged = await filesToStagedItems(collectedFiles);
            onAddStagedItems(staged);
            return;
          }
        } catch {
          // Fallback to readText
        }
      }

      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        onAddStagedItems([
          {
            id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind: 'text',
            name: text.trim().slice(0, 48),
            size: new Blob([text]).size,
            mimeType: 'text/plain',
            textContent: text,
          },
        ]);
      } else {
        setPasteNotice('Clipboard is empty.');
        window.setTimeout(() => setPasteNotice(null), 2200);
      }
    } catch {
      setTextModalOpen(true);
    }
  };

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textDraft.trim()) return;
    onAddStagedItems([
      {
        id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: 'text',
        name: textDraft.trim().slice(0, 48),
        size: new Blob([textDraft]).size,
        mimeType: 'text/plain',
        textContent: textDraft,
      },
    ]);
    setTextDraft('');
    setTextModalOpen(false);
  };

  const triggerScan = () => {
    setScanning(true);
    onScanNow();
    window.setTimeout(() => setScanning(false), 600);
  };

  return (
    <div
      className="relative flex flex-col min-h-full p-6 md:p-8 max-w-5xl mx-auto w-full"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden native pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-40 bg-blue-600/12 backdrop-blur-xs border-2 border-dashed border-blue-500 m-4 rounded-2xl flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-[#13161D] px-8 py-6 text-center shadow-2xl border border-slate-200 dark:border-white/10">
            <Film className="w-8 h-8 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              Drop files or large videos to stage for Wi-Fi transfer
            </p>
          </div>
        </div>
      )}

      {/* Selection Section */}
      <section aria-labelledby="selection-heading">
        <div className="flex items-center justify-between mb-4">
          <h2
            id="selection-heading"
            className="text-lg font-display font-semibold text-slate-900 dark:text-white"
          >
            Selection
          </h2>
          {pasteNotice && (
            <span className="text-xs text-slate-500 dark:text-[#8E96A3]">{pasteNotice}</span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="group min-h-[88px] rounded-xl bg-white hover:bg-slate-50 dark:bg-[#13161D] dark:hover:bg-[#181C25] border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/50 dark:hover:border-blue-400/45 text-slate-800 dark:text-[#F1F4F9] flex flex-col items-center justify-center gap-2 transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <span className="w-9 h-9 rounded-lg bg-blue-600/10 dark:bg-blue-500/14 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <FileIcon className="w-4.5 h-4.5" />
            </span>
            <span className="text-xs font-medium">File</span>
          </button>

          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="group min-h-[88px] rounded-xl bg-white hover:bg-slate-50 dark:bg-[#13161D] dark:hover:bg-[#181C25] border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/50 dark:hover:border-blue-400/45 text-slate-800 dark:text-[#F1F4F9] flex flex-col items-center justify-center gap-2 transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <span className="w-9 h-9 rounded-lg bg-blue-600/10 dark:bg-blue-500/14 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Folder className="w-4.5 h-4.5" />
            </span>
            <span className="text-xs font-medium">Folder</span>
          </button>

          <button
            type="button"
            onClick={() => setTextModalOpen(true)}
            className="group min-h-[88px] rounded-xl bg-white hover:bg-slate-50 dark:bg-[#13161D] dark:hover:bg-[#181C25] border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/50 dark:hover:border-blue-400/45 text-slate-800 dark:text-[#F1F4F9] flex flex-col items-center justify-center gap-2 transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <span className="w-9 h-9 rounded-lg bg-blue-600/10 dark:bg-blue-500/14 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Type className="w-4.5 h-4.5" />
            </span>
            <span className="text-xs font-medium">Text</span>
          </button>

          <button
            type="button"
            onClick={handlePaste}
            className="group min-h-[88px] rounded-xl bg-white hover:bg-slate-50 dark:bg-[#13161D] dark:hover:bg-[#181C25] border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/50 dark:hover:border-blue-400/45 text-slate-800 dark:text-[#F1F4F9] flex flex-col items-center justify-center gap-2 transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <span className="w-9 h-9 rounded-lg bg-blue-600/10 dark:bg-blue-500/14 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Clipboard className="w-4.5 h-4.5" />
            </span>
            <span className="text-xs font-medium">Paste</span>
          </button>
        </div>

        {/* Staged Files / Videos Tray */}
        {stagedItems.length > 0 && (
          <div className="mt-5 rounded-xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] p-4">
            <div className="flex items-center justify-between gap-4 mb-3">
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                Ready to send{' '}
                <span className="font-mono text-xs text-slate-500 dark:text-[#8E96A3] ml-1.5">
                  {stagedItems.length} item{stagedItems.length > 1 ? 's' : ''} ·{' '}
                  {formatBytes(totalStagedBytes)}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearStaged}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-[#8E96A3] dark:hover:text-white transition-colors"
              >
                Clear all
              </button>
            </div>

            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {stagedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 bg-slate-50 dark:bg-[#0D0F14] text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.mimeType.startsWith('video/') ? (
                      <Film className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : item.kind === 'text' ? (
                      <Type className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="truncate text-slate-800 dark:text-[#E2E6EE]">
                      {item.relativePath || item.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-xs text-slate-500 dark:text-[#8E96A3]">
                      {item.videoMeta?.width && item.videoMeta?.height
                        ? `${item.videoMeta.width}×${item.videoMeta.height} · `
                        : ''}
                      {item.videoMeta?.duration ? `${formatDuration(item.videoMeta.duration)} · ` : ''}
                      {formatBytes(item.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveStagedItem(item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Nearby Devices Section */}
      <section aria-labelledby="nearby-heading" className="mt-9 flex-1 flex flex-col">
        <div className="relative flex items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-4">
            <h2
              id="nearby-heading"
              className="text-lg font-display font-semibold text-slate-900 dark:text-white"
            >
              Nearby devices
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={triggerScan}
                aria-label="Scan nearby devices"
                title="Scan nearby devices"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 dark:text-[#9CA5B4] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06] transition-colors"
              >
                <RefreshCw className={`w-4.5 h-4.5 ${scanning ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onOpenManualPair}
                aria-label="Pair by IP or Room"
                title="Pair by IP or Room"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 dark:text-[#9CA5B4] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06] transition-colors"
              >
                <Target className="w-4.5 h-4.5" />
              </button>
              <button
                type="button"
                onClick={() => setFavoritesOnly((prev) => !prev)}
                aria-label="Filter favorite devices"
                title="Filter favorite devices"
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                  favoritesOnly
                    ? 'bg-blue-600/12 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#9CA5B4] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06]'
                }`}
              >
                <Heart className="w-4.5 h-4.5" fill={favoritesOnly ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                onClick={() => setSpeedPopoverOpen((prev) => !prev)}
                aria-label="Video speed optimization settings"
                title="Video speed optimization settings"
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                  speedPopoverOpen
                    ? 'bg-blue-600/12 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#9CA5B4] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06]'
                }`}
              >
                <SlidersHorizontal className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Quick Video Transfer Speed Popover */}
          {speedPopoverOpen && (
            <div className="absolute left-0 top-12 z-30 w-80 rounded-2xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-white/[0.09] p-4 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Large Video Optimization
                </span>
                <button
                  type="button"
                  onClick={() => setSpeedPopoverOpen(false)}
                  aria-label="Close speed settings"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-[#8E96A3] mb-1.5">Chunk Size</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([2, 4, 8, 16] as const).map((mb) => (
                      <button
                        key={mb}
                        type="button"
                        onClick={() => onUpdateSpeedSettings(mb, settings.parallelStreams)}
                        className={`py-1.5 rounded-lg font-mono transition-colors ${
                          settings.chunkSizeMb === mb
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'bg-slate-100 dark:bg-[#0D0F14] text-slate-700 dark:text-[#B4BCC9]'
                        }`}
                      >
                        {mb} MB
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-slate-500 dark:text-[#8E96A3] mb-1.5">Parallel Streams</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([1, 2, 4, 6] as const).map((streams) => (
                      <button
                        key={streams}
                        type="button"
                        onClick={() => onUpdateSpeedSettings(settings.chunkSizeMb, streams)}
                        className={`py-1.5 rounded-lg font-mono transition-colors ${
                          settings.parallelStreams === streams
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'bg-slate-100 dark:bg-[#0D0F14] text-slate-700 dark:text-[#B4BCC9]'
                        }`}
                      >
                        {streams}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Device List */}
        {visiblePeers.length > 0 ? (
          <div className="space-y-2.5">
            {visiblePeers.map((peer) => {
              const isFav = favorites.includes(peer.id);
              return (
                <div
                  key={peer.id}
                  className="group flex items-center justify-between gap-4 rounded-xl px-4 py-3.5 bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] hover:border-blue-500/45 dark:hover:border-blue-400/40 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-blue-600/10 dark:bg-blue-500/12 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                      <DeviceIcon type={peer.deviceType} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-base font-medium text-slate-900 dark:text-white truncate">
                        {peer.alias}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#8E96A3] flex items-center gap-1.5 truncate mt-0.5">
                        <span className="font-mono">{peer.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{peer.os}</span>
                        {peer.lanIps?.[0] && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{peer.lanIps[0]}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(peer.id)}
                      aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
                      className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                        isFav
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-white'
                      }`}
                    >
                      <Heart className="w-4 h-4" fill={isFav ? 'currentColor' : 'none'} />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (stagedItems.length === 0) {
                          fileInputRef.current?.click();
                        } else {
                          onSendToPeer(peer);
                        }
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {stagedItems.length > 0 ? 'Send' : 'Select file'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.06] p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-[#E2E6EE]">
                {favoritesOnly
                  ? 'No favorite devices currently online'
                  : wsConnected
                    ? 'Listening for nearby devices on Wi-Fi'
                    : 'Connecting to local discovery service...'}
              </div>
              <p className="text-xs text-slate-500 dark:text-[#8E96A3] mt-1">
                Devices on the same Wi-Fi network or discovery room appear here immediately.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenReceiveLink}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-white/[0.12] text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/8 transition-colors whitespace-nowrap shrink-0"
            >
              Show QR Connect
            </button>
          </div>
        )}

        {/* Footer Troubleshoot section */}
        <div className="mt-auto pt-8 text-center">
          <button
            type="button"
            onClick={() => setTroubleshootOpen(true)}
            className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            Troubleshoot
          </button>
          <p className="mt-2 text-xs text-slate-500 dark:text-[#8E96A3]">
            Please ensure that the desired target is also on the same Wi-Fi network.
          </p>
        </div>
      </section>

      {/* Text Composer Modal */}
      {textModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="text-modal-title"
        >
          <form
            onSubmit={handleSubmitText}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 id="text-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                Send Text Message
              </h2>
              <button
                type="button"
                onClick={() => setTextModalOpen(false)}
                aria-label="Close text dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <textarea
              rows={4}
              autoFocus
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Paste a link, note, or text snippet..."
              className="w-full rounded-xl p-3.5 text-sm bg-slate-100 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTextModalOpen(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-[#949CA8] hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
              >
                Add to Selection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Troubleshoot Modal */}
      {troubleshootOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="troubleshoot-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 id="troubleshoot-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                Wi-Fi Discovery Troubleshoot
              </h2>
              <button
                type="button"
                onClick={() => setTroubleshootOpen(false)}
                aria-label="Close troubleshoot"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ul className="space-y-3 text-sm text-slate-600 dark:text-[#B4BCC9] leading-relaxed">
              <li>
                1. Confirm both devices are connected to the exact same Wi-Fi SSID (not Guest Wi-Fi
                or AP-isolated hotspot).
              </li>
              <li>
                2. Discovery Room must match on both devices (currently{' '}
                <span className="font-mono text-slate-900 dark:text-white">{settings.roomId}</span>
                ).
              </li>
              <li>
                3. On Windows desktop, allow SwiftBeam through Windows Defender Firewall for Private
                networks (TCP {networkInfo?.port || 3000} and UDP {networkInfo?.udpPort || 53318}).
              </li>
              <li>
                4. If your router blocks multicast, open <span className="font-medium">Show QR Connect</span>{' '}
                or use <span className="font-medium">Pair by IP</span> to connect directly.
              </li>
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setTroubleshootOpen(false);
                  onOpenReceiveLink();
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
              >
                Open QR Link
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
