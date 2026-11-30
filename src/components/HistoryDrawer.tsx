import React from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Trash2, X } from 'lucide-react';
import type { TransferHistoryEntry } from '../types';
import { formatBytes, formatSpeed } from '../lib/device';

interface HistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  entries: TransferHistoryEntry[];
  onClear: () => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  isOpen,
  onClose,
  entries,
  onClear,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div
        className="w-full max-w-md h-full bg-white dark:bg-[#111318] border-l border-slate-200 dark:border-white/[0.08] flex flex-col shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-drawer-title"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-white/[0.07]">
          <h2 id="history-drawer-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            Transfer History
          </h2>
          <div className="flex items-center gap-1">
            {entries.length > 0 && (
              <button
                type="button"
                onClick={onClear}
                aria-label="Clear history"
                className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-slate-500 hover:text-red-500 dark:text-[#949CA8] dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-4 h-4" />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close history"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {entries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
              <p className="text-sm font-medium text-slate-700 dark:text-[#E2E6EE] mb-1">
                No recent transfers
              </p>
              <p className="text-xs text-slate-500 dark:text-[#8E96A3]">
                Completed video and file transfers on your Wi-Fi network will appear here.
              </p>
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl p-3.5 bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-white/[0.06]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-blue-600/12 dark:bg-blue-500/15 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                      {entry.direction === 'send' ? (
                        <ArrowUpFromLine className="w-4 h-4" />
                      ) : (
                        <ArrowDownToLine className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {entry.fileNames[0] || 'Transfer'}
                        {entry.fileCount > 1 ? ` +${entry.fileCount - 1}` : ''}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#8E96A3] truncate">
                        {entry.direction === 'send' ? 'To' : 'From'} {entry.peerAlias} ({entry.peerCode})
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-xs font-medium text-slate-800 dark:text-[#E2E6EE]">
                      {formatBytes(entry.totalBytes)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-[#8E96A3]">
                      {entry.status === 'completed'
                        ? formatSpeed(entry.averageSpeedBps)
                        : entry.status}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
