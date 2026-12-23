'use client';

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  Radio,
  Smartphone,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { toLiveBusCode } from '@/services';
import { cn } from '@/lib/utils';

type QrPreset = 'portal' | 'install' | 'track' | 'driver';

interface QrSharePanelProps {
  compact?: boolean;
  defaultPreset?: QrPreset;
}

export function QrSharePanel({
  compact = false,
  defaultPreset = 'portal',
}: QrSharePanelProps) {
  const { snapshot, pushToast } = useTracking();
  const [origin, setOrigin] = useState<string>('');
  const [preset, setPreset] = useState<QrPreset>(defaultPreset);
  const [busCode, setBusCode] = useState<string>('BUS-01');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  const targetUrl = useMemo(() => {
    const base = origin || '';
    if (preset === 'install') {
      return `${base}/install`;
    }
    if (preset === 'track') {
      return `${base}/track?bus=${encodeURIComponent(busCode)}`;
    }
    if (preset === 'driver') {
      return `${base}/driver`;
    }
    return `${base}/login`;
  }, [origin, preset, busCode]);

  useEffect(() => {
    if (!targetUrl || !targetUrl.startsWith('http')) return;
    let active = true;
    QRCode.toDataURL(targetUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [targetUrl]);

  const handleCopy = async () => {
    if (!targetUrl) return;
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      pushToast({
        type: 'success',
        title: 'Đã sao chép đường dẫn',
        description: targetUrl,
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      pushToast({
        type: 'info',
        title: 'Đường dẫn chia sẻ',
        description: targetUrl,
      });
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `qr-schoolbus-${preset === 'track' ? busCode.toLowerCase() : preset}.png`;
    a.click();
    pushToast({
      type: 'success',
      title: 'Đã tải ảnh mã QR (.png)',
    });
  };

  const presets: {
    id: QrPreset;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'portal',
      label: 'Cổng đăng nhập',
      desc: '1 link duy nhất cho cả 3 vai trò',
      icon: QrCode,
    },
    {
      id: 'install',
      label: 'Tải App (PWA)',
      desc: 'Cài về điện thoại & máy tính',
      icon: Download,
    },
    {
      id: 'track',
      label: 'Xem xe Live',
      desc: `Mở thẳng bản đồ /track?bus=${busCode}`,
      icon: Radio,
    },
    {
      id: 'driver',
      label: 'Máy Tài xế',
      desc: 'Mở nhanh app phát GPS ngoài đường',
      icon: Smartphone,
    },
  ];

  return (
    <div
      className={cn(
        'rounded-2xl border border-slate-200 bg-white',
        compact ? 'p-4' : 'p-6 shadow-2xs'
      )}
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {presets.map((item) => {
          const Icon = item.icon;
          const active = preset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreset(item.id)}
              className={cn(
                'flex flex-col items-start rounded-xl border p-3 text-left transition',
                active
                  ? 'border-amber-400 bg-amber-50/70 ring-2 ring-amber-200/70'
                  : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100/70'
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                <Icon className="h-3.5 w-3.5 text-amber-600" />
                <span>{item.label}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-500">
                {item.desc}
              </p>
            </button>
          );
        })}
      </div>

      {preset === 'track' && (
        <div className="mt-3">
          <label
            htmlFor="qr-bus-select"
            className="mb-1 block text-xs font-bold text-slate-600"
          >
            Chọn xe gắn vào mã QR theo dõi nhanh
          </label>
          <select
            id="qr-bus-select"
            value={busCode}
            onChange={(e) => setBusCode(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
          >
            {snapshot.buses.map((b) => {
              const code = toLiveBusCode(b.id);
              return (
                <option key={b.id} value={code}>
                  {code} — {b.plateNumber} (TX. {b.driverName})
                </option>
              );
            })}
          </select>
        </div>
      )}

      {/* Khung hiển thị ảnh QR */}
      <div className="mt-4 flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50/70 p-5 text-center">
        <div className="flex h-52 w-52 items-center justify-center rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`Mã QR truy cập ${targetUrl}`}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="text-xs text-slate-400">Đang tạo mã QR...</div>
          )}
        </div>

        <p className="mt-3 text-xs font-bold text-slate-800">
          Dùng camera điện thoại quét để mở ngay không cần gõ link
        </p>
        <p className="mt-1 max-w-full break-all rounded-lg bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
          {targetUrl || 'Đang xác định tên miền hiện tại...'}
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span>{copied ? 'Đã sao chép' : 'Sao chép link'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadQr}
            disabled={!qrDataUrl}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-amber-600" />
            <span>Tải ảnh QR</span>
          </button>

          <a
            href={targetUrl || '/login'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Mở tab mới</span>
          </a>
        </div>
      </div>
    </div>
  );
}
