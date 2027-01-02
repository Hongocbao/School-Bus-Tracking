'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Bus,
  GraduationCap,
  Headphones,
  History,
  Map,
  QrCode,
  Route,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { cn } from '@/lib/utils';
import { AdminLiveMonitor } from './AdminLiveMonitor';
import { BusManagement } from './BusManagement';
import { RouteStopManagement } from './RouteStopManagement';
import { StudentManagement } from './StudentManagement';
import { IncidentManagement } from './IncidentManagement';
import { AccountApprovalManagement } from './AccountApprovalManagement';
import { SupportTicketManagement } from './SupportTicketManagement';
import { SafetySpeedManagement } from './SafetySpeedManagement';
import { QrSharePanel } from '@/components/qr/QrSharePanel';
import { TripHistoryReplay } from '@/components/history/TripHistoryReplay';

type AdminTab =
  | 'live'
  | 'history'
  | 'safety'
  | 'approvals'
  | 'buses'
  | 'routes'
  | 'students'
  | 'incidents'
  | 'support'
  | 'qr';

export function AdminDashboard() {
  const { snapshot, tripRecords, pendingAccountsCount, openSupportCount } =
    useTracking();
  const [activeTab, setActiveTab] = useState<AdminTab>('live');

  const openIncidentsCount = snapshot.incidents.filter(
    (i) => i.status === 'open'
  ).length;

  const menuItems: {
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeTone?: 'danger' | 'neutral';
  }[] = [
    { id: 'live', label: 'Giám sát bản đồ', icon: Map },
    {
      id: 'history',
      label: 'Lịch sử chuyến đi',
      icon: History,
      badge: tripRecords.length,
      badgeTone: 'neutral',
    },
    {
      id: 'safety',
      label: 'An toàn & Tốc độ',
      icon: ShieldAlert,
    },
    {
      id: 'approvals',
      label: 'Duyệt hồ sơ ĐK',
      icon: UserCheck,
      badge: pendingAccountsCount,
      badgeTone: pendingAccountsCount > 0 ? 'danger' : 'neutral',
    },
    {
      id: 'buses',
      label: 'Xe buýt',
      icon: Bus,
      badge: snapshot.buses.length,
      badgeTone: 'neutral',
    },
    {
      id: 'routes',
      label: 'Tuyến & Trạm dừng',
      icon: Route,
      badge: snapshot.routes.length,
      badgeTone: 'neutral',
    },
    {
      id: 'students',
      label: 'Học sinh',
      icon: GraduationCap,
      badge: snapshot.students.length,
      badgeTone: 'neutral',
    },
    {
      id: 'incidents',
      label: 'Cảnh báo sự cố',
      icon: AlertTriangle,
      badge: openIncidentsCount,
      badgeTone: 'danger',
    },
    {
      id: 'support',
      label: 'Hỗ trợ & Tư vấn',
      icon: Headphones,
      badge: openSupportCount,
      badgeTone: openSupportCount > 0 ? 'danger' : 'neutral',
    },
    {
      id: 'qr',
      label: 'Mã QR chia sẻ',
      icon: QrCode,
    },
  ];

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sidebar điều hướng Admin */}
        <aside className="lg:col-span-3 xl:col-span-2">
          <div className="sticky top-20 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="mb-3 hidden border-b border-slate-100 px-3 pb-3 lg:block">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Bảng điều khiển
              </p>
              <p className="mt-0.5 text-sm font-extrabold text-slate-900">
                Quản trị vận hành
              </p>
            </div>

            <nav
              aria-label="Danh mục quản trị"
              className="flex gap-1.5 overflow-x-auto lg:flex-col"
            >
              {menuItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={cn(
                      'flex shrink-0 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition lg:w-full',
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className={cn(
                          'h-4 w-4',
                          active ? 'text-amber-400' : 'text-slate-500'
                        )}
                      />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={cn(
                          'flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold',
                          item.badgeTone === 'danger'
                            ? 'bg-rose-600 text-white'
                            : active
                              ? 'bg-slate-700 text-slate-100'
                              : 'bg-slate-100 text-slate-600'
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Nội dung chính — gắn ngữ cảnh sống để Trợ lý AI nhìn đúng tab đang mở */}
        <section
          data-ai-section={`admin-${activeTab}`}
          data-ai-title={
            menuItems.find((m) => m.id === activeTab)?.label ?? 'Trang Quản trị'
          }
          className="min-w-0 lg:col-span-9 xl:col-span-10"
        >
          {activeTab === 'live' && <AdminLiveMonitor />}
          {activeTab === 'history' && <TripHistoryReplay embedded />}
          {activeTab === 'safety' && <SafetySpeedManagement />}
          {activeTab === 'approvals' && <AccountApprovalManagement />}
          {activeTab === 'buses' && <BusManagement />}
          {activeTab === 'routes' && <RouteStopManagement />}
          {activeTab === 'students' && <StudentManagement />}
          {activeTab === 'incidents' && <IncidentManagement />}
          {activeTab === 'support' && <SupportTicketManagement />}
          {activeTab === 'qr' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Mã QR chia sẻ truy cập nhanh
                </h2>
                <p className="text-sm text-slate-500">
                  Tạo mã QR tự động theo tên miền hiện tại để tài xế và phụ huynh quét mở nhanh trên điện thoại khi ra đường test GPS.
                </p>
              </div>
              <div className="max-w-2xl">
                <QrSharePanel />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
