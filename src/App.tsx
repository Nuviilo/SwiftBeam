import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Send, Settings, Wifi } from 'lucide-react';
import { HistoryDrawer } from './components/HistoryDrawer';
import { QrCodeModal } from './components/QrCodeModal';
import { ReceiveView } from './components/ReceiveView';
import { SendView } from './components/SendView';
import { SettingsView } from './components/SettingsView';
import { TransferProgressModal } from './components/TransferProgressModal';
import {
  getOrCreatePeerId,
  loadFavorites,
  loadSettings,
  saveFavorites,
  saveSettings,
} from './lib/device';
import { SwiftBeamEngine, type ReadyDownloadFile } from './lib/transferEngine';
import type {
  ActiveTransferState,
  AppSettings,
  IncomingTransferOffer,
  NavTab,
  NetworkInfo,
  PeerDevice,
  StagedItem,
  TransferHistoryEntry,
} from './types';

function loadHistory(): TransferHistoryEntry[] {
  try {
    const raw = localStorage.getItem('swiftbeam_history_v1');
    return raw ? (JSON.parse(raw) as TransferHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: TransferHistoryEntry[]): void {
  try {
    localStorage.setItem('swiftbeam_history_v1', JSON.stringify(entries.slice(0, 50)));
  } catch {
    // ignore
  }
}

export default function App() {
  const [peerId] = useState<string>(() => getOrCreatePeerId());
  const [settings, setSettings] = useState<AppSettings>(() => {
    const initial = loadSettings();
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      if (roomParam && roomParam.trim()) {
        initial.roomId = roomParam.trim();
      }
      const androidBridge = (
        window as unknown as {
          SwiftBeamAndroid?: { getDiscoveredHostUrl?: () => string };
        }
      ).SwiftBeamAndroid;
      const discovered = androidBridge?.getDiscoveredHostUrl?.();
      if (discovered && !initial.customServerUrl) {
        initial.customServerUrl = discovered;
      }
    }
    return initial;
  });

  const [activeTab, setActiveTab] = useState<NavTab>('receive');
  const [peers, setPeers] = useState<PeerDevice[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [stagedItems, setStagedItems] = useState<StagedItem[]>([]);
  const [incomingOffer, setIncomingOffer] = useState<IncomingTransferOffer | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const [receivedFiles, setReceivedFiles] = useState<ReadyDownloadFile[]>([]);
  const [receivedFromAlias, setReceivedFromAlias] = useState<string>('');
  const [history, setHistory] = useState<TransferHistoryEntry[]>(() => loadHistory());

  const [historyOpen, setHistoryOpen] = useState(false);
  const [qrModalMode, setQrModalMode] = useState<'receive-link' | 'manual-pair' | null>(null);

  const engineRef = useRef<SwiftBeamEngine | null>(null);
  const settingsRef = useRef(settings);
  const favoritesRef = useRef(favorites);
  settingsRef.current = settings;
  favoritesRef.current = favorites;

  // Apply light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Fetch local Wi-Fi LAN info from server
  const refreshNetworkInfo = useCallback(async (baseUrl?: string) => {
    try {
      const origin =
        baseUrl && baseUrl.trim()
          ? baseUrl.trim().replace(/\/+$/, '')
          : window.location.protocol.startsWith('http')
            ? window.location.origin
            : 'http://127.0.0.1:3000';
      const res = await fetch(`${origin}/api/network-info`);
      if (res.ok) {
        const data = (await res.json()) as NetworkInfo;
        setNetworkInfo(data);
      }
    } catch {
      // ignore offline/unreachable
    }
  }, []);

  useEffect(() => {
    refreshNetworkInfo(settings.customServerUrl);
  }, [refreshNetworkInfo, settings.customServerUrl]);

  // Initialize real-time WebSocket & high-speed transfer engine
  useEffect(() => {
    const engine = new SwiftBeamEngine(peerId, settingsRef.current, {
      onPeersUpdate: (nextPeers) => {
        setPeers(nextPeers);
      },
      onConnectionStateChange: (connected) => {
        setWsConnected(connected);
      },
      onIncomingOffer: (offer) => {
        const curSettings = settingsRef.current;
        const isFav = favoritesRef.current.includes(offer.sender.id);
        if (curSettings.autoAcceptFavorites && isFav) {
          engine.acceptOffer(offer);
        } else {
          setIncomingOffer(offer);
          setActiveTab('receive');
        }
      },
      onTransferProgress: (state) => {
        setActiveTransfer(state);
      },
      onFilesReceived: (files, sender) => {
        setIncomingOffer(null);
        setReceivedFiles(files);
        setReceivedFromAlias(sender.alias);
        setActiveTab('receive');

        if (settingsRef.current.autoDownloadReceived) {
          for (const file of files) {
            if (!file.isText && file.downloadUrl) {
              const a = document.createElement('a');
              a.href = file.downloadUrl;
              a.download = file.name;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
            }
          }
        }
      },
      onTransferCompleted: (summary) => {
        const entry: TransferHistoryEntry = {
          id: summary.transferId,
          direction: summary.direction,
          peerAlias: summary.peerAlias,
          peerCode: summary.peerCode,
          fileNames: summary.files.map((f) => f.name),
          fileCount: summary.files.length,
          totalBytes: summary.totalBytes,
          averageSpeedBps: summary.averageSpeedBps,
          status: summary.status,
          timestamp: Date.now(),
        };
        setHistory((prev) => {
          const updated = [entry, ...prev].slice(0, 50);
          saveHistory(updated);
          return updated;
        });
      },
    });

    engineRef.current = engine;
    engine.connect();

    // Android Kotlin UDP multicast callback support
    const win = window as unknown as {
      onAndroidHostDiscovered?: (hostUrl: string) => void;
    };
    win.onAndroidHostDiscovered = (hostUrl: string) => {
      if (!settingsRef.current.customServerUrl && hostUrl) {
        setSettings((prev) => {
          const next = { ...prev, customServerUrl: hostUrl };
          saveSettings(next);
          engine.updateSettings(next);
          return next;
        });
      }
    };

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [peerId]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      engineRef.current?.updateSettings(next);
      return next;
    });
  }, []);

  const handleToggleFavorite = useCallback((targetPeerId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(targetPeerId)
        ? prev.filter((id) => id !== targetPeerId)
        : [...prev, targetPeerId];
      saveFavorites(next);
      return next;
    });
  }, []);

  const handleAddStagedItems = useCallback((items: StagedItem[]) => {
    setStagedItems((prev) => [...prev, ...items]);
  }, []);

  const handleRemoveStagedItem = useCallback((id: string) => {
    setStagedItems((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const handleSendToPeer = useCallback(
    async (peer: PeerDevice) => {
      if (!engineRef.current || stagedItems.length === 0) return;
      await engineRef.current.sendStagedItems(peer, stagedItems);
    },
    [stagedItems]
  );

  const handleAcceptOffer = useCallback((offer: IncomingTransferOffer) => {
    setIncomingOffer(null);
    engineRef.current?.acceptOffer(offer);
  }, []);

  const handleDeclineOffer = useCallback((offer: IncomingTransferOffer) => {
    setIncomingOffer(null);
    engineRef.current?.declineOffer(offer);
  }, []);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'receive', label: 'Receive', icon: <Wifi className="w-5 h-5" /> },
    { id: 'send', label: 'Send', icon: <Send className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-[#0A0B0E] text-slate-900 dark:text-[#F1F4F9]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:w-60 md:shrink-0 flex-col bg-white dark:bg-[#111318] border-r border-slate-200 dark:border-white/[0.07] px-4 py-7 select-none">
        <div className="px-3 mb-9 flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M3.5 9.5L8 4.5L12.5 9.5M5.5 12L8 9.2L10.5 12"
                stroke="white"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="text-xl font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            SwiftBeam
          </span>
        </div>

        <nav aria-label="Primary navigation" className="space-y-1.5 flex-1">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3.5 text-sm font-medium border transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-600/10 border-blue-600/20 text-blue-600 dark:bg-blue-500/14 dark:border-blue-400/20 dark:text-blue-400'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-[#949CA8] dark:hover:text-white dark:hover:bg-white/[0.04]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-3 pt-4 border-t border-slate-200 dark:border-white/[0.07] text-xs text-slate-500 dark:text-[#7E8794]">
          <div className="font-medium text-slate-700 dark:text-[#CBD2DC] truncate">
            {settings.alias}
          </div>
          <div className="font-mono mt-0.5 truncate">
            {settings.code} · {peers.length} nearby
          </div>
        </div>
      </aside>

      {/* Mobile Compact Header */}
      <header className="md:hidden sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white/95 dark:bg-[#111318]/95 backdrop-blur-md border-b border-slate-200 dark:border-white/[0.07]">
        <div className="h-13 px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3.5 9.5L8 4.5L12.5 9.5M5.5 12L8 9.2L10.5 12"
                  stroke="white"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <span className="text-lg font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              SwiftBeam
            </span>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-[#8E96A3] truncate max-w-[46vw]">
            {settings.alias} {settings.code}
          </span>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0 flex flex-col">
        {activeTab === 'receive' && (
          <ReceiveView
            settings={settings}
            wsConnected={wsConnected}
            networkInfo={networkInfo}
            incomingOffer={incomingOffer}
            receivedFiles={receivedFiles}
            receivedFromAlias={receivedFromAlias}
            onAcceptOffer={handleAcceptOffer}
            onDeclineOffer={handleDeclineOffer}
            onDismissReceived={() => setReceivedFiles([])}
            onOpenReceiveLink={() => setQrModalMode('receive-link')}
            onOpenHistory={() => setHistoryOpen(true)}
            onUpdateAlias={(alias) => updateSettings({ alias })}
          />
        )}

        {activeTab === 'send' && (
          <SendView
            settings={settings}
            peers={peers}
            favorites={favorites}
            stagedItems={stagedItems}
            wsConnected={wsConnected}
            networkInfo={networkInfo}
            onAddStagedItems={handleAddStagedItems}
            onRemoveStagedItem={handleRemoveStagedItem}
            onClearStaged={() => setStagedItems([])}
            onSendToPeer={handleSendToPeer}
            onToggleFavorite={handleToggleFavorite}
            onScanNow={() => engineRef.current?.scanNow()}
            onOpenManualPair={() => setQrModalMode('manual-pair')}
            onOpenReceiveLink={() => setQrModalMode('receive-link')}
            onUpdateSpeedSettings={(chunkSizeMb, parallelStreams) =>
              updateSettings({ chunkSizeMb, parallelStreams })
            }
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            networkInfo={networkInfo}
            onUpdateSettings={updateSettings}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (under 15% sticky height cap) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 pb-[env(safe-area-inset-bottom)] bg-white/95 dark:bg-[#111318]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.07]"
      >
        <div className="h-16 grid grid-cols-3 items-center">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`h-full flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                  isActive
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-[#8E96A3]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals & Drawers */}
      <TransferProgressModal
        transfer={activeTransfer}
        onCancel={() => {
          engineRef.current?.cancelActiveTransfer();
          setActiveTransfer(null);
        }}
      />

      <QrCodeModal
        isOpen={qrModalMode !== null}
        mode={qrModalMode || 'receive-link'}
        onClose={() => setQrModalMode(null)}
        roomId={settings.roomId}
        networkInfo={networkInfo}
        customServerUrl={settings.customServerUrl}
        onApplyConnection={(roomId, customServerUrl) =>
          updateSettings({ roomId, customServerUrl })
        }
      />

      <HistoryDrawer
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        entries={history}
        onClear={() => {
          setHistory([]);
          saveHistory([]);
        }}
      />
    </div>
  );
}
