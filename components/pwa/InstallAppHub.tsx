'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Bus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  History,
  Laptop,
  LogIn,
  MonitorDown,
  QrCode,
  Radio,
  Share,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { useAuth } from '@/components/providers/AuthProvider';
import { SCHOOL_INFO } from '@/data/mock';
import { cn } from '@/lib/utils';

type PlatformTab = 'android' | 'ios' | 'desktop';

function detectPlatform(): PlatformTab {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function InstallAppHub() {
  const { session } = useAuth();
  const { canInstallPwa, isStandalonePwa, installPwa, isOnline, pushToast } =
    useTracking();

  const [platform, setPlatform] = useState<PlatformTab>('android');
  const [origin, setOrigin] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [swActive, setSwActive] = useState(false);
  const [isHttps, setIsHttps] = useState(true);

  useEffect(() => {
    setPlatform(detectPlatform());
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
      setIsHttps(
        window.location.protocol === 'https:' ||
          window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1'
      );
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg?.active || reg?.installing || reg?.waiting) {
          setSwActive(true);
        }
      });
      void navigator.serviceWorker.ready.then(() => {
        setSwActive(true);
      });
    }
  }, []);

  const installUrl = origin ? `${origin}/install` : '';

  useEffect(() => {
    if (!installUrl || !installUrl.startsWith('http')) return;
    let active = true;
    QRCode.toDataURL(installUrl, {
      width: 300,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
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
  }, [installUrl]);

  const handleCopyInstallUrl = async () => {
    if (!installUrl) return;
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopiedUrl(true);
      pushToast({
        type: 'success',
        title: 'Đã sao chép đường dẫn tải ứng dụng',
        description: installUrl,
      });
      setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      pushToast({
        type: 'info',
        title: 'Đường dẫn cài ứng dụng',
        description: installUrl,
      });
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'qr-tai-app-school-bus.png';
    link.click();
    pushToast({
      type: 'success',
      title: 'Đã tải ảnh mã QR cài ứng dụng (.png)',
    });
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-slate-100 via-slate-50 to-white px-4 py-6 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Hero Banner */}
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-slate-900 p-6 text-white shadow-lg sm:p-8">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ứng dụng PWA — Cài đặt trực tiếp không cần qua App Store / CH Play</span>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-slate-950 shadow-md">
                  <Bus className="h-7 w-7" />
                </div>
                <div>
                  <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                    Tải App School Bus
                  </h1>
                  <p className="text-xs text-slate-300 sm:text-sm">
                    {SCHOOL_INFO.name} • Theo dõi xe buýt thời gian thực trên điện thoại & máy tính
                  </p>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-slate-300">
                Cài đặt ngay biểu tượng <strong>School Bus</strong> lên màn hình
                chính điện thoại (Android / iPhone) hoặc màn hình máy tính
                (Windows / macOS) để mở toàn màn hình như ứng dụng thật, phát GPS
                mượt hơn và xem bản đồ ngay cả khi mạng 4G chập chờn.
              </p>

              {/* Nút hành động chính */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {isStandalonePwa ? (
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/20 px-4 py-3 text-sm font-extrabold text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>Ứng dụng đã được cài đặt trên thiết bị này!</span>
                  </div>
                ) : canInstallPwa ? (
                  <button
                    type="button"
                    onClick={() => void installPwa()}
                    className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-amber-500 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-md transition hover:bg-amber-400"
                  >
                    <Download className="h-5 w-5" />
                    <span>Cài đặt ứng dụng ngay (1 chạm)</span>
                  </button>
                ) : (
                  <a
                    href="#huong-dan-cai-dat"
                    className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-amber-500 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-md transition hover:bg-amber-400"
                  >
                    <MonitorDown className="h-5 w-5" />
                    <span>Xem hướng dẫn cài PWA</span>
                  </a>
                )}

                <a
                  href="/downloads/school-bus-driver.apk"
                  download="school-bus-driver.apk"
                  className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-emerald-500 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-md transition hover:bg-emerald-400"
                >
                  <Smartphone className="h-5 w-5" />
                  <span>Tải App Android (.apk)</span>
                </a>

                <Link
                  href={session ? `/${session.role}` : '/login'}
                  className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-slate-700 bg-slate-800 px-5 py-3 text-sm font-bold text-white transition hover:bg-slate-700"
                >
                  <LogIn className="h-4 w-4 text-amber-400" />
                  <span>{session ? 'Vào trang làm việc' : 'Mở cổng đăng nhập'}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>

            {/* Cột phải: Mã QR tải app trực tiếp */}
            <div className="flex flex-col items-center rounded-2xl border border-slate-700/80 bg-slate-800/70 p-5 text-center lg:col-span-5">
              <div className="flex h-44 w-44 items-center justify-center rounded-2xl bg-white p-2.5 shadow-md">
                {qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrDataUrl}
                    alt={`Mã QR tải ứng dụng ${installUrl}`}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <QrCode className="h-10 w-10 text-slate-400" />
                )}
              </div>
              <p className="mt-3 text-xs font-bold text-white">
                Quét mã QR bằng điện thoại để tải App ngay
              </p>
              <p className="mt-1 max-w-full break-all rounded-lg bg-slate-950/70 px-2.5 py-1 font-mono text-[11px] text-amber-300">
                {installUrl || '/install'}
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyInstallUrl()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100"
                >
                  {copiedUrl ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedUrl ? 'Đã sao chép' : 'Sao chép link tải'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQr}
                  disabled={!qrDataUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5 text-amber-400" />
                  <span>Tải ảnh QR</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* App Android gốc (.apk) — Ghi GPS chạy nền ngay cả khi tắt màn hình */}
        <div
          id="android-apk"
          className="overflow-hidden rounded-3xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 p-6 shadow-sm"
        >
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div className="space-y-2.5 lg:max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-extrabold text-white">
                  <Smartphone className="h-3.5 w-3.5" />
                  DÀNH CHO TÀI XẾ ANDROID • BẢN NATIVE (.APK)
                </span>
                <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                  Khóa màn hình vẫn ghi GPS 100%
                </span>
              </div>

              <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                App Android Tài Xế gốc (.apk) — Chạy GPS ngầm Foreground Service
              </h2>
              <p className="text-sm leading-relaxed text-slate-600">
                Khác với trình duyệt web (dễ bị Android tạm ngủ GPS khi bạn bấm nút khóa tắt màn hình), bản ứng dụng Android gốc sử dụng{' '}
                <strong>Foreground Location Service + WakeLock</strong> để liên tục phát tọa độ lên bản đồ thời gian thực và{' '}
                <strong>tự động lưu lại toàn bộ lộ trình vào Lịch sử (/history)</strong> ngay cả khi bỏ điện thoại trong túi quần và tắt màn hình.
              </p>

              <div className="flex flex-wrap gap-2 pt-1 text-[11.5px] font-bold text-slate-700">
                <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1">
                  <Radio className="h-3.5 w-3.5 text-emerald-600" />
                  Android 8.0+
                </span>
                <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1">
                  <History className="h-3.5 w-3.5 text-blue-600" />
                  Tự lưu chuyến vào /history
                </span>
                <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1">
                  <Wifi className="h-3.5 w-3.5 text-amber-600" />
                  Lưu tạm khi mất 3G/4G &amp; tự đồng bộ bù
                </span>
                <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  Tích hợp sẵn giao diện Tài xế &amp; Điểm danh
                </span>
              </div>
            </div>

            <div className="flex shrink-0 flex-col gap-2.5 sm:items-end">
              <a
                href="/downloads/school-bus-driver.apk"
                download="school-bus-driver.apk"
                className="inline-flex min-h-13 items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-3.5 text-sm font-extrabold text-white shadow-md transition hover:bg-emerald-700"
              >
                <Download className="h-5 w-5" />
                <span>Tải ngay school-bus-driver.apk</span>
              </a>
              <p className="text-center font-mono text-[11px] text-slate-500 sm:text-right">
                Gói cài đặt: com.hutech.schoolbus • Miễn phí
              </p>
            </div>
          </div>

          {/* 3 bước thiết lập App Android để không bị tắt GPS */}
          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-emerald-200/80 pt-4 md:grid-cols-3">
            <div className="rounded-2xl border border-emerald-200/70 bg-white/90 p-3.5">
              <p className="text-xs font-extrabold text-emerald-800">
                Bước 1: Cài file APK vừa tải
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Mở file <strong>school-bus-driver.apk</strong> trong mục Tải xuống. Nếu máy hỏi, bật{' '}
                <em>Cho phép cài ứng dụng từ nguồn này</em> rồi bấm <strong>Cài đặt</strong>.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200/70 bg-white/90 p-3.5">
              <p className="text-xs font-extrabold text-emerald-800">
                Bước 2: Cấp quyền Vị trí &ldquo;Luôn cho phép&rdquo;
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Trong app, bấm nút <strong>Cấp quyền vị trí nền</strong> → chọn{' '}
                <strong>Luôn cho phép (Allow all the time)</strong> và bấm{' '}
                <strong>Bỏ qua tối ưu pin</strong>.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200/70 bg-white/90 p-3.5">
              <p className="text-xs font-extrabold text-emerald-800">
                Bước 3: Bấm Bắt đầu &amp; khóa màn hình chạy
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Chọn xe (VD: <strong>BUS-01</strong>) → bấm <strong>BẮT ĐẦU GHI GPS NỀN</strong>. Bạn có thể tắt hẳn màn hình chạy ngoài đường; về đến nơi bấm{' '}
                <strong>Kết thúc &amp; lưu</strong> để xem lại trên <code>/history</code>.
              </p>
            </div>
          </div>
        </div>

        {/* Hướng dẫn cài đặt chi tiết cho từng thiết bị */}
        <div
          id="huong-dan-cai-dat"
          className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs"
        >
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Hướng dẫn cài đặt về Điện thoại & Máy tính (3 bước)
              </h2>
              <p className="text-xs text-slate-500">
                Chọn đúng loại thiết bị bạn đang sử dụng để cài School Bus như ứng
                dụng chính thức.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1 text-xs font-bold">
              {(
                [
                  { id: 'android', label: 'Android', icon: Smartphone },
                  { id: 'ios', label: 'iPhone / iPad', icon: Share },
                  { id: 'desktop', label: 'Máy tính', icon: Laptop },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = platform === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPlatform(tab.id)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 transition',
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5',
                        active ? 'text-amber-400' : 'text-slate-500'
                      )}
                    />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Nội dung từng nền tảng */}
          {platform === 'android' && (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  1
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Mở bằng Chrome hoặc Edge
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Mở đường dẫn{' '}
                  <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
                    {installUrl || 'https://bus.hutechvn.workers.dev/install'}
                  </code>{' '}
                  bằng trình duyệt Chrome trên điện thoại Android.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  2
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Bấm nút &ldquo;Cài đặt ứng dụng&rdquo;
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Nhấn nút vàng <strong>Cài đặt ứng dụng ngay</strong> ở phía
                  trên, hoặc bấm menu <strong>⋮</strong> góc trên phải trình
                  duyệt → chọn <strong>Cài đặt ứng dụng</strong> (hoặc{' '}
                  <em>Thêm vào màn hình chính</em>).
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-xs font-extrabold text-white">
                  3
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Mở như App thật ngoài màn hình
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Biểu tượng <strong>School Bus</strong> sẽ xuất hiện trong ngăn
                  ứng dụng. Chạm để mở toàn màn hình, giữ sáng GPS khi tài xế
                  chạy ngoài đường.
                </p>
              </div>
            </div>
          )}

          {platform === 'ios' && (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  1
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Mở bằng trình duyệt Safari
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Trên iPhone / iPad, hãy mở đường dẫn này bằng{' '}
                  <strong>Safari</strong> (nếu đang mở từ Zalo, bấm biểu tượng ⋯
                  → <em>Mở bằng Safari</em>).
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  2
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Nhấn biểu tượng Chia sẻ (Share)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Chạm nút <strong>Chia sẻ (ô vuông có mũi tên lên ⬆️)</strong> ở
                  thanh dưới cùng Safari → cuộn xuống chọn{' '}
                  <strong>Thêm vào MH chính (Add to Home Screen)</strong>.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-xs font-extrabold text-white">
                  3
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Nhấn &ldquo;Thêm&rdquo; để hoàn tất
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Nhấn nút <strong>Thêm (Add)</strong> góc trên phải. Từ nay phụ
                  huynh và tài xế chỉ cần chạm biểu tượng <strong>School Bus</strong>{' '}
                  ngay trên màn hình iPhone!
                </p>
              </div>
            </div>
          )}

          {platform === 'desktop' && (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  1
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Mở trên Chrome hoặc Microsoft Edge
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Truy cập{' '}
                  <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
                    {origin || 'https://bus.hutechvn.workers.dev'}
                  </code>{' '}
                  trên máy tính Windows hoặc macOS.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-amber-400">
                  2
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Bấm biểu tượng Cài đặt trên thanh địa chỉ
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Nhấn nút <strong>Cài đặt ứng dụng ngay</strong> ở trên hoặc bấm
                  biểu tượng <strong>màn hình có mũi tên tải xuống</strong> ở góc
                  phải thanh URL Chrome/Edge → chọn <strong>Cài đặt (Install)</strong>.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-xs font-extrabold text-white">
                  3
                </span>
                <h3 className="mt-2.5 text-sm font-extrabold text-slate-900">
                  Ghim lên Taskbar / Desktop
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Ứng dụng mở thành cửa sổ riêng biệt, không bị lẫn tab trình
                  duyệt — rất tiện cho phòng Điều hành Admin giám sát toàn đội xe.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Kiểm tra chuẩn PWA & Lối tắt nhanh */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span>Trạng thái sẵn sàng cài App trên trình duyệt này</span>
            </h3>
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="flex items-center gap-2 text-slate-700">
                  <Globe className="h-4 w-4 text-slate-400" />
                  Kết nối bảo mật HTTPS (bắt buộc cho GPS)
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-bold',
                    isHttps
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-700'
                  )}
                >
                  {isHttps ? 'Đạt chuẩn' : 'Cần HTTPS'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="flex items-center gap-2 text-slate-700">
                  <Wifi className="h-4 w-4 text-slate-400" />
                  Service Worker hỗ trợ Offline & Cache bản đồ
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-bold',
                    swActive
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  )}
                >
                  {swActive ? 'Đang hoạt động' : 'Đang khởi tạo'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="flex items-center gap-2 text-slate-700">
                  <Smartphone className="h-4 w-4 text-slate-400" />
                  Trạng thái kết nối mạng hiện tại
                </span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-bold',
                    isOnline
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  )}
                >
                  {isOnline ? 'Trực tuyến' : 'Ngoại tuyến'}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h3 className="text-sm font-extrabold text-slate-900">
              Đường dẫn truy cập nhanh trong ứng dụng
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Sau khi cài App về máy, bạn có thể mở trực tiếp các chức năng chính:
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Link
                href="/login"
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-900 hover:border-amber-400 hover:bg-amber-50/50"
              >
                <LogIn className="h-4 w-4 text-amber-600" />
                <span>Cổng đăng nhập 3 vai trò</span>
              </Link>
              <Link
                href="/track?bus=BUS-01"
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-900 hover:border-amber-400 hover:bg-amber-50/50"
              >
                <Radio className="h-4 w-4 text-rose-600" />
                <span>Bản đồ GPS trực tiếp</span>
              </Link>
              <Link
                href="/history"
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-900 hover:border-amber-400 hover:bg-amber-50/50"
              >
                <History className="h-4 w-4 text-blue-600" />
                <span>Lịch sử chuyến & Phát lại</span>
              </Link>
              <a
                href="/manifest.webmanifest"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-900 hover:border-amber-400 hover:bg-amber-50/50"
              >
                <Download className="h-4 w-4 text-emerald-600" />
                <span>Xem PWA Manifest</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
