import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Globe, Link2, X } from 'lucide-react';
import type { NetworkInfo } from '../types';

interface QrCodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomId: string;
  networkInfo: NetworkInfo | null;
  customServerUrl: string;
  onApplyConnection: (roomId: string, serverUrl: string) => void;
  mode: 'receive-link' | 'manual-pair';
}

export const QrCodeModal: React.FC<QrCodeModalProps> = ({
  isOpen,
  onClose,
  roomId,
  networkInfo,
  customServerUrl,
  onApplyConnection,
  mode,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [roomInput, setRoomInput] = useState(roomId);
  const [serverInput, setServerInput] = useState(customServerUrl);

  useEffect(() => {
    setRoomInput(roomId);
    setServerInput(customServerUrl);
  }, [roomId, customServerUrl, isOpen]);

  const primaryLanIp = networkInfo?.lanIps?.[0];
  const shareUrl = (() => {
    if (typeof window === 'undefined') return '';
    const origin =
      primaryLanIp && window.location.hostname === 'localhost'
        ? `http://${primaryLanIp}:${networkInfo?.port || 3000}`
        : window.location.protocol.startsWith('http')
          ? window.location.origin
          : primaryLanIp
            ? `http://${primaryLanIp}:${networkInfo?.port || 3000}`
            : 'http://127.0.0.1:3000';
    return `${origin}/?room=${encodeURIComponent(roomId)}`;
  })();

  useEffect(() => {
    if (!isOpen || !shareUrl) return;
    QRCode.toDataURL(shareUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0A0B0E',
        light: '#FFFFFF',
      },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [isOpen, shareUrl]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onApplyConnection(roomInput.trim() || 'local-wifi', serverInput.trim());
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13161D] border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            {mode === 'receive-link' ? (
              <Globe className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            ) : (
              <Link2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            )}
            <h2 id="qr-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
              {mode === 'receive-link' ? 'Receive via link' : 'Pair by Wi-Fi IP or Room'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {mode === 'receive-link' ? (
          <div className="space-y-5">
            <p className="text-sm text-slate-600 dark:text-[#949CA8] leading-relaxed">
              Scan this QR code or open the link on any phone or computer on the same Wi-Fi network
              to appear immediately in Nearby devices.
            </p>

            {qrDataUrl && (
              <div className="flex justify-center">
                <div className="p-3 rounded-xl bg-white border border-slate-200">
                  <img
                    src={qrDataUrl}
                    alt="QR code to connect on local Wi-Fi"
                    className="w-48 h-48 block"
                    referrerPolicy="no-referrer"
                  />
                </div>
              </div>
            )}

            {networkInfo && networkInfo.lanIps.length > 0 && (
              <div className="text-xs text-slate-500 dark:text-[#8E96A3] text-center font-mono">
                Wi-Fi LAN IP: {networkInfo.lanIps.join(' · ')} · Port {networkInfo.port}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                aria-label="Shareable Wi-Fi link"
                className="flex-1 rounded-xl px-3.5 py-2.5 text-xs font-mono bg-slate-100 dark:bg-[#0D0F14] text-slate-800 dark:text-[#E2E6EE] border border-slate-200 dark:border-white/[0.08] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-[#949CA8] leading-relaxed">
              Connect directly to another SwiftBeam host IP on your Wi-Fi router, or match a shared
              Discovery Room ID across devices.
            </p>

            <div>
              <label
                htmlFor="pair-room-id"
                className="block text-xs font-medium text-slate-600 dark:text-[#949CA8] mb-1.5"
              >
                Discovery Room ID
              </label>
              <input
                id="pair-room-id"
                type="text"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
                placeholder="local-wifi"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm font-mono bg-slate-100 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="pair-server-url"
                className="block text-xs font-medium text-slate-600 dark:text-[#949CA8] mb-1.5"
              >
                Direct Host URL (optional, for Android / Desktop LAN IP)
              </label>
              <input
                id="pair-server-url"
                type="text"
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="e.g. http://192.168.1.42:3000"
                className="w-full rounded-xl px-3.5 py-2.5 text-sm font-mono bg-slate-100 dark:bg-[#0D0F14] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.08] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-[#949CA8] hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0"
              >
                Connect
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
