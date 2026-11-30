import React from 'react';
import { ArrowDownToLine, ArrowUpFromLine, X } from 'lucide-react';
import type { ActiveTransferState } from '../types';
import { formatBytes, formatEta, formatSpeed } from '../lib/device';

interface TransferProgressModalProps {
  transfer: ActiveTransferState | null;
  onCancel: () => void;
}

export const TransferProgressModal: React.FC<TransferProgressModalProps> = ({
  transfer,
  onCancel,
}) => {
  if (!transfer) return null;

  const progressRatio =
    transfer.totalBytes > 0
      ? Math.min(1, Math.max(0, transfer.bytesTransferred / transfer.totalBytes))
      : 0;
  const percent = Math.round(progressRatio * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-progress-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600/12 dark:bg-blue-500/15 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              {transfer.direction === 'send' ? (
                <ArrowUpFromLine className="w-5 h-5" />
              ) : (
                <ArrowDownToLine className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="transfer-progress-title"
                className="text-base font-semibold text-slate-900 dark:text-white truncate"
              >
                {transfer.status === 'waiting-accept'
                  ? `Waiting for ${transfer.peerAlias}`
                  : transfer.direction === 'send'
                    ? `Sending to ${transfer.peerAlias}`
                    : `Receiving from ${transfer.peerAlias}`}
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#8E96A3] truncate mt-0.5">
                {transfer.peerCode} ·{' '}
                {transfer.transport === 'webrtc' ? 'WebRTC P2P Direct' : 'Parallel Wi-Fi Stream'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel transfer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {transfer.status === 'error' ? (
          <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-4 text-sm text-red-600 dark:text-red-300 mb-5">
            {transfer.errorMessage || 'Transfer interrupted on local network.'}
          </div>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between gap-4 text-sm">
              <span className="text-slate-700 dark:text-[#E2E6EE] font-medium truncate">
                {transfer.currentFileName || 'Preparing stream...'}
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-[#8E96A3] shrink-0">
                {transfer.currentFileIndex + 1} / {transfer.files.length}
              </span>
            </div>

            {/* GPU-composited scaleX progress bar */}
            <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-[#0D0F14] overflow-hidden mb-4">
              <div
                className="h-full w-full origin-left bg-blue-600 dark:bg-blue-500 transition-transform duration-150 ease-out"
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-4 text-xs pt-1 border-t border-slate-100 dark:border-white/[0.06]">
              <div>
                <div className="text-slate-500 dark:text-[#8E96A3] mb-0.5">Transferred</div>
                <div className="font-mono text-sm font-medium text-slate-900 dark:text-white">
                  {formatBytes(transfer.bytesTransferred)}{' '}
                  <span className="text-slate-400 dark:text-[#6B7380]">
                    / {formatBytes(transfer.totalBytes)}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-[#8E96A3] mb-0.5">Speed</div>
                <div className="font-mono text-sm font-medium text-blue-600 dark:text-blue-400">
                  {transfer.status === 'waiting-accept'
                    ? 'Pending'
                    : formatSpeed(transfer.speedBytesPerSec)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-500 dark:text-[#8E96A3] mb-0.5">Remaining</div>
                <div className="font-mono text-sm font-medium text-slate-900 dark:text-white">
                  {transfer.status === 'waiting-accept'
                    ? '--'
                    : `${formatEta(transfer.etaSeconds)} · ${percent}%`}
                </div>
              </div>
            </div>
          </>
        )}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-[#E2E6EE] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
          >
            {transfer.status === 'error' ? 'Dismiss' : 'Cancel transfer'}
          </button>
        </div>
      </div>
    </div>
  );
};
