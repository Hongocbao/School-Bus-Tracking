'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bus,
  CheckCircle2,
  MapPin,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import { SCHOOL_INFO } from '@/data/mock';
import { cn } from '@/lib/utils';

export function LandingPortal() {
  const { snapshot, simRunning, toggleSimulation, backendMode } = useTracking();

  const runningBuses = snapshot.buses.filter(
    (b) => b.status === 'running' || b.status === 'delayed'
  ).length;
  const boardedCount = snapshot.students.filter(
    (s) => s.attendanceStatus === 'boarded'
  ).length;
  const openIncidents = snapshot.incidents.filter(
    (i) => i.status === 'open'
  ).length;

  const roles = [
    {
      href: '/admin',
      badge: 'SaaS Dashboard',
      title: 'Quản trị viên (Admin)',
      description:
        'Giám sát đồng thời toàn bộ đội xe trên bản đồ OpenStreetMap, quản lý xe buýt, tuyến đường, trạm dừng, hồ sơ học sinh và tiếp nhận sự cố.',
      icon: ShieldCheck,
      accent: 'bg-slate-900 text-amber-400',
      features: [
        'Bản đồ theo dõi tất cả xe buýt real-time',
        'CRUD đầy đủ Xe, Tuyến, Trạm dừng, Học sinh',
        'Chọn tọa độ trạm trực tiếp trên bản đồ',
      ],
    },
    {
      href: '/driver',
      badge: 'Mobile-First PWA',
      title: 'Tài xế xe buýt',
      description:
        'Giao diện tối ưu thao tác một tay trên điện thoại: bắt đầu/kết thúc chuyến, điểm danh học sinh lên/xuống xe nhanh và gửi cảnh báo khẩn cấp.',
      icon: Smartphone,
      accent: 'bg-amber-500 text-slate-950',
      features: [
        'Bắt đầu / kết thúc chuyến chỉ với 1 chạm',
        'Điểm danh Lên xe / Xuống xe / Vắng mặt',
        'Gửi cảnh báo sự cố tức thời có tọa độ GPS',
      ],
    },
    {
      href: '/parent',
      badge: 'Realtime Tracking',
      title: 'Phụ huynh học sinh',
      description:
        'An tâm theo dõi xe buýt chở con theo thời gian thực, xem ước tính thời gian xe đến trạm đón (ETA) và nhận cập nhật trạng thái điểm danh ngay lập tức.',
      icon: Users,
      accent: 'bg-emerald-600 text-white',
      features: [
        'Bản đồ vị trí xe & trạm đón của con',
        'Tính toán khoảng cách & ETA tự động',
        'Nhật ký điểm danh lên/xuống xe theo giờ',
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-10 px-4 py-8 sm:px-6 lg:py-10">
      {/* Hero Banner */}
      <section className="grid grid-cols-1 items-center gap-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs lg:grid-cols-12 lg:p-8">
        <div className="space-y-5 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-900">
            <Radio className="h-3.5 w-3.5 text-amber-600" />
            <span>
              {SCHOOL_INFO.name} •{' '}
              {backendMode === 'supabase'
                ? 'Supabase Realtime'
                : 'Demo Realtime Đa Tab'}
            </span>
          </div>

          <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-4xl">
            Hệ thống Giám sát Xe Buýt Đưa Đón Học Sinh{' '}
            <span className="text-amber-600">Thời Gian Thực</span>
          </h1>

          <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
            Giải pháp Web App Responsive hỗ trợ PWA kết hợp bản đồ miễn phí{' '}
            <strong className="text-slate-900">Leaflet + OpenStreetMap</strong>{' '}
            và đồng bộ dữ liệu thời gian thực cho cả 3 vai trò: Quản trị nhà
            trường, Tài xế và Phụ huynh.
          </p>

          {/* Mini Live Stats */}
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
              <p className="text-xs font-medium text-slate-500">Xe đang chạy</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-slate-900">
                {runningBuses}/{snapshot.buses.length}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
              <p className="text-xs font-medium text-slate-500">HS trên xe</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-700">
                {boardedCount}/{snapshot.students.length}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
              <p className="text-xs font-medium text-slate-500">Sự cố mở</p>
              <p
                className={cn(
                  'mt-1 font-mono text-2xl font-extrabold',
                  openIncidents > 0 ? 'text-rose-600' : 'text-slate-900'
                )}
              >
                {openIncidents}
              </p>
            </div>
          </div>

          {/* Primary CTAs */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => toggleSimulation(null)}
              className={cn(
                'inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold shadow-sm transition',
                simRunning
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              )}
            >
              {simRunning ? (
                <>
                  <Pause className="h-4 w-4" />
                  <span>Đang mô phỏng GPS (Nhấn dừng)</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  <span>Mô phỏng xe chạy (Simulate GPS)</span>
                </>
              )}
            </button>

            <Link
              href="/track?bus=BUS-01"
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800"
            >
              <Radio className="h-4 w-4 text-emerald-400" />
              <span>Xem bản đồ Live (/track)</span>
            </Link>

            <Link
              href="/driver"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
            >
              <span>Phát GPS (/driver)</span>
              <ArrowRight className="h-4 w-4 text-amber-600" />
            </Link>
          </div>
        </div>

        {/* Live Map Preview */}
        <div className="lg:col-span-6">
          <BusMap
            buses={snapshot.buses}
            routes={snapshot.routes}
            stops={snapshot.stops}
            students={snapshot.students}
            incidents={snapshot.incidents}
            heightClassName="h-[360px] lg:h-[420px]"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-amber-600" />
              Dữ liệu mẫu 3 tuyến thực tế tại TP. Hồ Chí Minh (OpenStreetMap)
            </span>
            <span className="flex items-center gap-1.5 font-semibold text-slate-700">
              <Bus className="h-3.5 w-3.5 text-emerald-600" />
              Mở song song 2 tab để xem đồng bộ real-time
            </span>
          </div>
        </div>
      </section>

      {/* Chọn vai trò trải nghiệm */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
            Chọn vai trò để trải nghiệm hệ thống
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Mọi thao tác điểm danh, bắt đầu chuyến, báo sự cố hoặc mô phỏng GPS đều đồng bộ tức thời giữa 3 giao diện.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {roles.map((role) => {
            const Icon = role.icon;
            return (
              <Link
                key={role.href}
                href={role.href}
                className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs transition hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div
                      className={cn(
                        'flex h-12 w-12 items-center justify-center rounded-2xl shadow-xs',
                        role.accent
                      )}
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
                      {role.badge}
                    </span>
                  </div>

                  <h3 className="mt-4 text-lg font-extrabold text-slate-900 group-hover:text-amber-700">
                    {role.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {role.description}
                  </p>

                  <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                    {role.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2 text-xs font-medium text-slate-700"
                      >
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 flex items-center gap-1.5 text-sm font-bold text-slate-900 group-hover:text-amber-700">
                  <span>Mở giao diện {role.title}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
