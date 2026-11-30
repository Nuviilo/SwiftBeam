import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Film,
  Globe,
  History,
  Info,
  Pencil,
  X,
} from 'lucide-react';
import type { AppSettings, IncomingTransferOffer, NetworkInfo } from '../types';
import type { ReadyDownloadFile } from '../lib/transferEngine';
import { formatBytes } from '../lib/device';
import { BeaconEmblem } from './BeaconEmblem';

interface ReceiveViewProps {
  settings: AppSettings;
  wsConnected: boolean;
  networkInfo: NetworkInfo | null;
  incomingOffer: IncomingTransferOffer | null;
  receivedFiles: ReadyDownloadFile[];
  receivedFromAlias: string;
  onAcceptOffer: (offer: IncomingTransferOffer) => void;
  onDeclineOffer: (offer: IncomingTransferOffer) => void;
  onDismissReceived: () => void;
  onOpenReceiveLink: () => void;
  onOpenHistory: () => void;
  onUpdateAlias: (alias: string) => void;
}

export const ReceiveView: React.FC<ReceiveViewProps> = ({
  settings,
  wsConnected,
  networkInfo,
  incomingOffer,
  receivedFiles,
  receivedFromAlias,
  onAcceptOffer,
  onDeclineOffer,
  onDismissReceived,
  onOpenReceiveLink,
  onOpenHistory,
  onUpdateAlias,
}) => {
  const [infoOpen, setInfoOpen] = useState(false);
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasDraft, setAliasDraft] = useState(settings.alias);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);

  const commitAlias = () => {
    const trimmed = aliasDraft.trim();
    if (trimmed) {
      onUpdateAlias(trimmed);
    } else {
      setAliasDraft(settings.alias);
    }
    setEditingAlias(false);
  };

  const handleCopyText = async (file: ReadyDownloadFile) => {
    try {
      await navigator.clipboard.writeText(file.textContent || '');
      setCopiedId(file.fileId);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="relative flex flex-col min-h-full p-6 md:p-8">
      {/* Top-right functional icon buttons */}
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onOpenHistory}
          aria-label="Transfer history"
          title="Transfer history"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-[#949CA8] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06] transition-colors"
        >
          <History className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          aria-label="Device and Wi-Fi info"
          title="Device and Wi-Fi info"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-[#949CA8] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.06] transition-colors"
        >
          <Info className="w-5 h-5" />
        </button>
      </div>

      {/* Centered Beacon Focal Anchor */}
      <div className="flex-1 flex flex-col items-center justify-center py-8 max-w-xl mx-auto w-full text-center">
        <BeaconEmblem active={wsConnected} size={160} />

        <div className="mt-7 w-full flex flex-col items-center">
          {editingAlias ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitAlias();
              }}
              className="flex items-center gap-2 max-w-xs w-full"
            >
              <input
                type="text"
                autoFocus
                maxLength={36}
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                onBlur={commitAlias}
                aria-label="Device alias"
                className="w-full text-center text-2xl font-display font-semibold bg-white dark:bg-[#13161D] border border-blue-500 rounded-xl px-3 py-1.5 text-slate-900 dark:text-white focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAliasDraft(settings.alias);
                setEditingAlias(true);
              }}
              className="group inline-flex items-center gap-2 px-3 py-1 rounded-xl hover:bg-slate-200/60 dark:hover:bg-white/[0.05] transition-colors"
              title="Click to rename device"
            >
              <h1 className="text-3xl md:text-4xl font-display font-semibold tracking-tight text-slate-900 dark:text-white">
                {settings.alias}
              </h1>
              <Pencil className="w-4 h-4 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
          )}

          <div className="mt-2 flex items-center justify-center gap-2 text-base font-mono text-slate-500 dark:text-[#9CA5B4]">
            <span>{settings.code}</span>
            {networkInfo?.lanIps?.[0] && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-sm">{networkInfo.lanIps[0]}</span>
              </>
            )}
          </div>
        </div>

        {/* Incoming Transfer Request */}
        {incomingOffer && (
          <div className="mt-8 w-full text-left rounded-2xl bg-white dark:bg-[#13161D] border border-blue-500/40 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4 mb-3">
              <div>
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  Incoming transfer request
                </p>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {incomingOffer.sender.alias}{' '}
                  <span className="font-mono text-xs text-slate-500 dark:text-[#8E96A3]">
                    {incomingOffer.sender.code}
                  </span>
                </h2>
              </div>
              <div className="text-right font-mono text-xs text-slate-600 dark:text-[#B4BCC9]">
                <div>{incomingOffer.files.length} item{incomingOffer.files.length > 1 ? 's' : ''}</div>
                <div>{formatBytes(incomingOffer.totalBytes)}</div>
              </div>
            </div>

            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06] mb-4">
              {incomingOffer.files.map((file) => (
                <div key={file.fileId} className="py-2 flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {file.mimeType.startsWith('video/') ? (
                      <Film className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="truncate text-slate-800 dark:text-[#E2E6EE]">{file.name}</span>
                  </div>
                  <span className="font-mono text-xs text-slate-500 dark:text-[#8E96A3] shrink-0">
                    {formatBytes(file.size)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => onDeclineOffer(incomingOffer)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-[#E2E6EE] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => onAcceptOffer(incomingOffer)}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Accept
              </button>
            </div>
          </div>
        )}

        {/* Completed Received Files Card */}
        {receivedFiles.length > 0 && (
          <div className="mt-8 w-full text-left rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-5">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Received from {receivedFromAlias}
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#8E96A3]">
                  {receivedFiles.length} file{receivedFiles.length > 1 ? 's' : ''} ready
                </p>
              </div>
              <button
                type="button"
                onClick={onDismissReceived}
                aria-label="Dismiss received files"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {receivedFiles.map((file) => (
                <div
                  key={file.fileId}
                  className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-[#0D0F14] border border-slate-200 dark:border-white/[0.06] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {file.isText ? 'Text snippet' : file.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#8E96A3] truncate">
                      {file.isText
                        ? file.textContent
                        : `${formatBytes(file.size)} · ${file.mimeType}`}
                    </div>
                  </div>

                  {file.isText ? (
                    <button
                      type="button"
                      onClick={() => handleCopyText(file)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-600/12 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {copiedId === file.fileId ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === file.fileId ? 'Copied' : 'Copy'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {file.mimeType.startsWith('video/') && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewVideoUrl(
                              file.downloadUrl.startsWith('blob:')
                                ? file.downloadUrl
                                : `${file.downloadUrl}?inline=1`
                            )
                          }
                          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-[#E2E6EE] hover:bg-slate-100 dark:hover:bg-white/[0.06] whitespace-nowrap shrink-0"
                        >
                          Play
                        </button>
                      )}
                      <a
                        href={file.downloadUrl}
                        download={file.name}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Receive via link button */}
        <div className="mt-10">
          <button
            type="button"
            onClick={onOpenReceiveLink}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.1] hover:border-blue-500/60 dark:hover:border-blue-400/50 text-sm font-medium text-slate-800 dark:text-[#E8ECF4] hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Receive via link
          </button>
        </div>
      </div>

      {/* Inline Video Preview Modal */}
      {previewVideoUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl rounded-2xl bg-[#0A0B0E] border border-white/10 overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <span className="text-sm font-medium text-white">Received Video Preview</span>
              <button
                type="button"
                onClick={() => setPreviewVideoUrl(null)}
                aria-label="Close video preview"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <video src={previewVideoUrl} controls autoPlay className="w-full max-h-[75vh] bg-black" />
          </div>
        </div>
      )}

      {/* Network & Device Info Modal */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="device-info-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 id="device-info-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                Device &amp; Network Info
              </h2>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                aria-label="Close info"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-white/[0.06]">
                <dt className="text-slate-500 dark:text-[#8E96A3]">Device Alias</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {settings.alias} {settings.code}
                </dd>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-white/[0.06]">
                <dt className="text-slate-500 dark:text-[#8E96A3]">Discovery Room</dt>
                <dd className="font-mono text-slate-900 dark:text-white">{settings.roomId}</dd>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-white/[0.06]">
                <dt className="text-slate-500 dark:text-[#8E96A3]">Signaling Socket</dt>
                <dd className="font-medium text-slate-900 dark:text-white">
                  {wsConnected ? 'Connected' : 'Reconnecting'}
                </dd>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-white/[0.06]">
                <dt className="text-slate-500 dark:text-[#8E96A3]">LAN IPv4</dt>
                <dd className="font-mono text-slate-900 dark:text-white">
                  {networkInfo?.lanIps?.length ? networkInfo.lanIps.join(', ') : 'Browser / Cloud Host'}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-slate-500 dark:text-[#8E96A3]">LAN UDP Beacon</dt>
                <dd className="font-mono text-slate-900 dark:text-white">
                  {networkInfo?.udpDiscoveryActive
                    ? `Active (UDP ${networkInfo.udpPort})`
                    : 'WebSocket Hub'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
};
