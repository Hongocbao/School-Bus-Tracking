'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bus,
  Compass,
  Database,
  Download,
  History,
  LogIn,
  LogOut,
  Pause,
  Play,
  QrCode,
  Radio,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { useAuth } from '@/components/providers/AuthProvider';
import { isFirebaseConfigured } from '@/lib/firebase';
import { ROLE_META } from '@/lib/authAccounts';
import { toLiveBusCode, toStoreBusId } from '@/services';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { QrSharePanel } from '@/components/qr/QrSharePanel';

export function TopNav() {
  const pathname = usePathname();
  const { session, logout } = useAuth();
  const {
    backendMode,
    simRunning,
    toggleSimulation,
    resetDemoData,
    canInstallPwa,
    installPwa,
    snapshot,
    pendingAccountsCount,
    openSupportCount,
  } = useTracking();

  const [confirmReset, setConfirmReset] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  // Ẩn thanh TopNav trên cổng đăng nhập riêng (/ và /login)
  if (pathname === '/' || pathname === '/login') {
    return null;
  }

  const openIncidents = snapshot.incidents.filter(
    (i) => i.status === 'open'
  ).length;
  const adminAttentionCount =
    openIncidents + pendingAccountsCount + openSupportCount;

  const role = session?.role ?? null;
  const roleMeta = role ? ROLE_META[role] : null;
  const homeHref = roleMeta?.homePath ?? '/login';

  // Xác định mã xe gắn đúng với tài khoản Tài xế hoặc Phụ huynh (không hardcode)
  const scopedBusCode = (() => {
    if (role === 'driver' && session?.busId) {
      return toLiveBusCode(session.busId);
    }
    if (role === 'parent') {
      const sessionDigits = session?.parentPhone?.replace(/\D/g, '') ?? '';
      const ownChild = snapshot.students.find(
        (s) =>
          (session?.studentIds && session.studentIds.includes(s.id)) ||
          (sessionDigits.length >= 8 &&
            s.parentPhone.replace(/\D/g, '') === sessionDigits)
      );
      const childBus = ownChild
        ? snapshot.buses.find((b) => b.routeId === ownChild.routeId)
        : null;
      return childBus ? toLiveBusCode(childBus.id) : '';
    }
    return 'BUS-01';
  })();

  // Xây dựng menu riêng gọn gàng theo đúng vai trò (không lẫn menu vai trò khác)
  const navItems: {
    href: string;
    matchPath: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] =
    role === 'admin'
      ? [
          {
            href: '/admin',
            matchPath: '/admin',
            label: 'Quản trị',
            icon: ShieldCheck,
            badge: adminAttentionCount,
          },
          {
            href: '/track?bus=BUS-01',
            matchPath: '/track',
            label: 'GPS Live',
            icon: Radio,
          },
          {
            href: '/history',
            matchPath: '/history',
            label: 'Lịch sử',
            icon: History,
          },
          {
            href: '/find-route',
            matchPath: '/find-route',
            label: 'Tìm tuyến',
            icon: Compass,
          },
        ]
      : role === 'driver'
        ? [
            {
              href: '/driver',
              matchPath: '/driver',
              label: 'Chuyến Tài xế',
              icon: Smartphone,
            },
            {
              href: `/track?bus=${encodeURIComponent(scopedBusCode)}`,
              matchPath: '/track',
              label: 'Bản đồ Live',
              icon: Radio,
            },
            {
              href: '/history',
              matchPath: '/history',
              label: 'Lịch sử chuyến',
              icon: History,
            },
          ]
        : role === 'parent'
          ? [
              {
                href: '/parent',
                matchPath: '/parent',
                label: 'Theo dõi con',
                icon: Users,
              },
              {
                href: scopedBusCode
                  ? `/track?bus=${encodeURIComponent(scopedBusCode)}`
                  : '/track',
                matchPath: '/track',
                label: 'GPS Live',
                icon: Radio,
              },
              {
                href: '/history',
                matchPath: '/history',
                label: 'Lịch sử xe',
                icon: History,
              },
              {
                href: '/find-route',
                matchPath: '/find-route',
                label: 'Tìm tuyến',
                icon: Compass,
              },
            ]
          : [
              {
                href: '/find-route',
                matchPath: '/find-route',
                label: 'Tìm tuyến gần nhà',
                icon: Compass,
              },
              {
                href: '/track?bus=BUS-01',
                matchPath: '/track',
                label: 'Bản đồ GPS Live',
                icon: Radio,
              },
            ];

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-2 px-3 sm:px-6">
          {/* Logo & huy hiệu vai trò */}
          <Link href={homeHref} className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-amber-400 shadow-xs sm:h-10 sm:w-10">
              <Bus className="h-5 w-5" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-sm font-extrabold tracking-tight text-slate-900 sm:text-base">
                  School Bus
                </span>
                {roleMeta && (
                  <span
                    className={cn(
                      'shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold',
                      roleMeta.badgeClass
                    )}
                  >
                    {roleMeta.shortLabel}
                  </span>
                )}
              </div>
              <p className="hidden max-w-[175px] truncate text-[11px] font-medium text-slate-500 sm:block">
                {session
                  ? `${session.displayName} (${session.username})`
                  : 'Theo dõi GPS xe buýt trực tiếp'}
              </p>
            </div>
          </Link>

          {/* Menu điều hướng riêng theo vai trò (1 hàng ngang chuẩn SaaS, không xuống dòng) */}
          <nav
            aria-label="Điều hướng vai trò hiện tại"
            className="hidden shrink-0 items-center gap-1 rounded-xl bg-slate-100 p-1 md:flex"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname.startsWith(item.matchPath);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition lg:px-3',
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="ml-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Nút tiện ích bên phải */}
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Trạng thái Realtime */}
            <div
              title={
                isFirebaseConfigured
                  ? 'Đang kết nối Firebase Realtime Database'
                  : backendMode === 'supabase'
                    ? 'Đang kết nối Supabase Live'
                    : 'Đang chạy chế độ Demo Realtime'
              }
              className={cn(
                'hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold xl:flex',
                isFirebaseConfigured || backendMode === 'supabase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-sky-200 bg-sky-50 text-sky-700'
              )}
            >
              <Database className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isFirebaseConfigured
                  ? 'Firebase RTDB'
                  : backendMode === 'supabase'
                    ? 'Supabase Live'
                    : 'Demo Realtime'}
              </span>
            </div>

            {/* Nút Mã QR cho Admin */}
            {role === 'admin' && (
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                title="Mở mã QR chia sẻ"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700 transition hover:border-amber-400 hover:bg-amber-50/70"
              >
                <QrCode className="h-4 w-4 shrink-0 text-amber-600" />
                <span className="hidden sm:inline">Mã QR</span>
              </button>
            )}

            {/* Nút Mô phỏng GPS (Phụ huynh chỉ mô phỏng đúng xe của con mình) */}
            {role !== 'driver' && (
              <button
                type="button"
                onClick={() =>
                  toggleSimulation(
                    role === 'parent' && scopedBusCode
                      ? toStoreBusId(scopedBusCode)
                      : null
                  )
                }
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-bold shadow-xs transition lg:px-3',
                  simRunning
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                )}
              >
                {simRunning ? (
                  <>
                    <Pause className="h-4 w-4 shrink-0" />
                    <span className="hidden sm:inline">Dừng mô phỏng</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 shrink-0" />
                    <span className="hidden sm:inline">Mô phỏng xe</span>
                  </>
                )}
              </button>
            )}

            {canInstallPwa ? (
              <button
                type="button"
                onClick={() => void installPwa()}
                title="Cài đặt ứng dụng về máy ngay"
                className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-2.5 text-xs font-bold text-amber-900 transition hover:bg-amber-100 sm:inline-flex"
              >
                <Download className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Tải App</span>
              </button>
            ) : (
              <Link
                href="/install"
                title="Cài đặt ứng dụng về điện thoại và máy tính"
                className={cn(
                  'hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-xs font-bold transition sm:inline-flex',
                  pathname.startsWith('/install')
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                )}
              >
                <Download className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Tải App</span>
              </Link>
            )}

            {role === 'admin' && (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                title="Khôi phục dữ liệu mẫu"
                aria-label="Khôi phục dữ liệu mẫu"
                className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 sm:flex"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}

            {/* Đăng xuất hoặc Đăng nhập */}
            {session ? (
              <button
                type="button"
                onClick={logout}
                aria-label="Đăng xuất"
                title="Đăng xuất"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="sm:hidden">Thoát</span>
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            ) : (
              <Link
                href="/login"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white transition hover:bg-slate-800"
              >
                <LogIn className="h-4 w-4 shrink-0 text-amber-400" />
                <span>Đăng nhập</span>
              </Link>
            )}
          </div>
        </div>

        {/* Thanh phụ di động chỉ hiển thị mục của vai trò hiện tại (cuộn ngang sạch, không đè chữ) */}
        <div className="border-t border-slate-100 bg-slate-50/90 px-3 py-1.5 md:hidden">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname.startsWith(item.matchPath);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </header>

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => void resetDemoData()}
        title="Khôi phục dữ liệu mẫu?"
        description="Toàn bộ trạng thái chuyến xe, điểm danh học sinh, cảnh báo sự cố và các bản ghi thử nghiệm sẽ quay về dữ liệu mẫu ban đầu."
        confirmLabel="Khôi phục ngay"
        variant="primary"
      />

      <Modal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title="Mã QR chia sẻ nhanh"
        subtitle="Quét bằng camera điện thoại để mở cổng đăng nhập hoặc theo dõi xe trực tiếp."
      >
        <QrSharePanel compact />
      </Modal>
    </>
  );
}
