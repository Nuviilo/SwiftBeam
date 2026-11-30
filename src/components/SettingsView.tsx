import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { AppSettings, DeviceType, NetworkInfo, TransferEngineMode } from '../types';
import { generateDeviceCode, generateRandomAlias } from '../lib/device';

interface SettingsViewProps {
  settings: AppSettings;
  networkInfo: NetworkInfo | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  networkInfo,
  onUpdateSettings,
}) => {
  return (
    <div className="p-6 md:p-8 max-w-3xl mx-auto w-full space-y-6">
      <div>
        <h1 className="text-2xl font-display font-semibold text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-slate-500 dark:text-[#8E96A3] mt-1">
          Configure device identity, Wi-Fi discovery, and large video streaming speed.
        </p>
      </div>

      {/* Device Identity */}
      <section className="rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Device Identity</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="settings-alias"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Alias
            </label>
            <div className="flex gap-2">
              <input
                id="settings-alias"
                type="text"
                maxLength={36}
                value={settings.alias}
                onChange={(e) => onUpdateSettings({ alias: e.target.value })}
                className="flex-1 rounded-xl px-3.5 py-2 text-sm bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    alias: generateRandomAlias(),
                    code: generateDeviceCode(),
                  })
                }
                aria-label="Randomize alias"
                title="Randomize alias"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#0D0F14] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#9CA5B4] hover:text-slate-900 dark:hover:text-white"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="settings-device-type"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Device Type Icon
            </label>
            <select
              id="settings-device-type"
              value={settings.deviceType}
              onChange={(e) => onUpdateSettings({ deviceType: e.target.value as DeviceType })}
              className="w-full rounded-xl px-3.5 py-2 text-sm bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            >
              <option value="desktop">Desktop</option>
              <option value="laptop">Laptop</option>
              <option value="phone">Phone</option>
              <option value="tablet">Tablet</option>
              <option value="browser">Browser</option>
            </select>
          </div>
        </div>
      </section>

      {/* Large Video Speed Optimization */}
      <section className="rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Large Video Transfer Engine
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#8E96A3] mt-0.5">
            Streams multi-gigabyte 4K videos directly from disk slices without buffering the full
            file in memory.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="settings-engine"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Transport Mode
            </label>
            <select
              id="settings-engine"
              value={settings.engineMode}
              onChange={(e) =>
                onUpdateSettings({ engineMode: e.target.value as TransferEngineMode })
              }
              className="w-full rounded-xl px-3.5 py-2 text-sm bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            >
              <option value="auto">Auto (WebRTC then Parallel HTTP)</option>
              <option value="http-parallel">Parallel HTTP Stream</option>
              <option value="webrtc">WebRTC Direct P2P</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-chunk"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Stream Chunk Size
            </label>
            <select
              id="settings-chunk"
              value={settings.chunkSizeMb}
              onChange={(e) =>
                onUpdateSettings({ chunkSizeMb: Number(e.target.value) as 2 | 4 | 8 | 16 })
              }
              className="w-full rounded-xl px-3.5 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            >
              <option value={2}>2 MB</option>
              <option value={4}>4 MB</option>
              <option value={8}>8 MB (Recommended)</option>
              <option value={16}>16 MB (Wi-Fi 6 / 6E)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-streams"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Concurrent Streams
            </label>
            <select
              id="settings-streams"
              value={settings.parallelStreams}
              onChange={(e) =>
                onUpdateSettings({ parallelStreams: Number(e.target.value) as 1 | 2 | 4 | 6 })
              }
              className="w-full rounded-xl px-3.5 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            >
              <option value={1}>1 stream</option>
              <option value={2}>2 streams</option>
              <option value={4}>4 streams (Optimal)</option>
              <option value={6}>6 streams</option>
            </select>
          </div>
        </div>
      </section>

      {/* Network & Discovery */}
      <section className="rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          Wi-Fi Network &amp; Discovery
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="settings-room"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Discovery Room ID
            </label>
            <input
              id="settings-room"
              type="text"
              value={settings.roomId}
              onChange={(e) => onUpdateSettings({ roomId: e.target.value })}
              className="w-full rounded-xl px-3.5 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="settings-server"
              className="block text-xs text-slate-500 dark:text-[#8E96A3] mb-1.5"
            >
              Custom Host URL (optional LAN IP)
            </label>
            <input
              id="settings-server"
              type="text"
              placeholder="http://192.168.1.42:3000"
              value={settings.customServerUrl}
              onChange={(e) => onUpdateSettings({ customServerUrl: e.target.value })}
              className="w-full rounded-xl px-3.5 py-2 text-sm font-mono bg-slate-50 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {networkInfo && (
          <div className="text-xs font-mono text-slate-500 dark:text-[#8E96A3] pt-1">
            Local LAN: {networkInfo.lanIps.length ? networkInfo.lanIps.join(', ') : 'Cloud Host'} ·
            Port {networkInfo.port} ·{' '}
            {networkInfo.udpDiscoveryActive
              ? `UDP Multicast ${networkInfo.udpPort} Active`
              : 'WebSocket Instant Sync'}
          </div>
        )}
      </section>

      {/* Receive & Appearance */}
      <section className="rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.07] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          Preferences &amp; Appearance
        </h2>

        <div className="space-y-3">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-sm text-slate-800 dark:text-[#E2E6EE]">
                Auto-accept from favorite devices
              </div>
              <div className="text-xs text-slate-500 dark:text-[#8E96A3]">
                Skip incoming confirmation prompt when sender is starred as a favorite.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoAcceptFavorites}
              onChange={(e) => onUpdateSettings({ autoAcceptFavorites: e.target.checked })}
              className="w-5 h-5 accent-blue-600 rounded"
            />
          </label>

          <label className="flex items-center justify-between gap-4 cursor-pointer pt-2 border-t border-slate-100 dark:border-white/[0.05]">
            <div>
              <div className="text-sm text-slate-800 dark:text-[#E2E6EE]">
                Auto-save received files
              </div>
              <div className="text-xs text-slate-500 dark:text-[#8E96A3]">
                Automatically trigger download when a transfer completes.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoDownloadReceived}
              onChange={(e) => onUpdateSettings({ autoDownloadReceived: e.target.checked })}
              className="w-5 h-5 accent-blue-600 rounded"
            />
          </label>

          <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-white/[0.05]">
            <div>
              <div className="text-sm text-slate-800 dark:text-[#E2E6EE]">Theme</div>
              <div className="text-xs text-slate-500 dark:text-[#8E96A3]">
                Switch between Carbon Dark and Crisp Light surfaces.
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0D0F14]">
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  settings.theme === 'dark'
                    ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-[#8E96A3]'
                }`}
              >
                Dark
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 dark:text-[#8E96A3]'
                }`}
              >
                Light
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
