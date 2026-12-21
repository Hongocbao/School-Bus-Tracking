'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bus,
  Database,
  Download,
  Home,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { isFirebaseConfigured } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

const NAV_ITEMS = [
  { href: '/', label: 'Tổng quan', icon: Home },
  { href: '/track?bus=BUS-01', matchPath: '/track', label: 'Theo dõi GPS', icon: Radio },
  { href: '/driver', matchPath: '/driver', label: 'Tài xế (Mobile)', icon: Smartphone },
  { href: '/parent', matchPath: '/parent', label: 'Phụ huynh', icon: Users },
  { href: '/admin', matchPath: '/admin', label: 'Quản trị', icon: ShieldCheck },
];

export function TopNav() {
  const pathname = usePathname();
  const {
    backendMode,
    simRunning,
    toggleSimulation,
    resetDemoData,
    canInstallPwa,
    installPwa,
    snapshot,
  } = useTracking();
  const [confirmReset, setConfirmReset] = useState(false);

  const openIncidents = snapshot.incidents.filter((i) => i.status === 'open').length;

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-amber-400 shadow-xs">
              <Bus className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
                  Sao Mai Bus
                </span>
                <span className="hidden rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 sm:inline-block">
                  PWA
                </span>
              </div>
              <p className="hidden text-[11px] font-medium text-slate-500 sm:block">
                Giám sát xe buýt đưa đón học sinh
              </p>
            </div>
          </Link>

          {/* Navigation Role Switcher */}
          <nav
            aria-label="Điều hướng vai trò"
            className="hidden items-center gap-1 rounded-xl bg-slate-100 p-1 lg:flex"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const match = item.matchPath ?? item.href;
              const active =
                match === '/' ? pathname === '/' : pathname.startsWith(match);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition',
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {match === '/admin' && openIncidents > 0 && (
                    <span className="ml-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">
                      {openIncidents}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2">
            {/* Realtime Backend Badge */}
            <div
              title={
                isFirebaseConfigured
                  ? 'Đang kết nối Firebase Realtime Database (Live GPS 2 thiết bị)'
                  : backendMode === 'supabase'
                    ? 'Đang kết nối Supabase PostgreSQL & Realtime'
                    : 'Đang chạy chế độ Demo Realtime (tự động đồng bộ nhiều tab)'
              }
              className={cn(
                'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold md:flex',
                isFirebaseConfigured || backendMode === 'supabase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-sky-200 bg-sky-50 text-sky-700'
              )}
            >
              <Database className="h-3.5 w-3.5" />
              <span>
                {isFirebaseConfigured
                  ? 'Firebase RTDB'
                  : backendMode === 'supabase'
                    ? 'Supabase Live'
                    : 'Demo Realtime'}
              </span>
            </div>

            {/* Global Simulate GPS Button */}
            <button
              type="button"
              onClick={() => toggleSimulation(null)}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold shadow-xs transition sm:px-3.5 sm:text-sm',
                simRunning
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              )}
            >
              {simRunning ? (
                <>
                  <Pause className="h-4 w-4" />
                  <span className="hidden sm:inline">Đang mô phỏng GPS</span>
                  <span className="sm:hidden">Dừng GPS</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  <span className="hidden sm:inline">Mô phỏng xe chạy</span>
                  <span className="sm:hidden">Mô phỏng</span>
                </>
              )}
            </button>

            {canInstallPwa && (
              <button
                type="button"
                onClick={() => void installPwa()}
                title="Cài đặt ứng dụng PWA"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <Download className="h-4 w-4 text-amber-600" />
                <span className="hidden xl:inline">Cài PWA</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              title="Khôi phục dữ liệu mẫu"
              aria-label="Khôi phục dữ liệu mẫu"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Mobile Role Switcher Strip */}
        <div className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 bg-slate-50/80 px-3 py-1.5 lg:hidden">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const match = item.matchPath ?? item.href;
            const active =
              match === '/' ? pathname === '/' : pathname.startsWith(match);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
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
    </>
  );
}
