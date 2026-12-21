'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  User,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import {
  cn,
  formatDateTime,
  INCIDENT_SEVERITY_META,
  INCIDENT_TYPE_META,
} from '@/lib/utils';

export function IncidentManagement() {
  const { snapshot, resolveIncident } = useTracking();
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');

  const items = snapshot.incidents.filter((i) =>
    filter === 'all' ? true : i.status === filter
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Trung tâm cảnh báo & sự cố ({snapshot.incidents.length})
          </h2>
          <p className="text-sm text-slate-500">
            Tiếp nhận cảnh báo khẩn cấp từ tài xế theo thời gian thực và theo dõi tiến trình xử lý.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-bold">
          {[
            { id: 'all', label: 'Tất cả' },
            { id: 'open', label: 'Chưa xử lý' },
            { id: 'resolved', label: 'Đã xử lý' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as 'all' | 'open' | 'resolved')}
              className={cn(
                'rounded-lg px-3.5 py-2 transition',
                filter === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {items.map((inc) => {
          const sev = INCIDENT_SEVERITY_META[inc.severity];
          const isOpen = inc.status === 'open';
          return (
            <div
              key={inc.id}
              className={cn(
                'rounded-2xl border bg-white p-5 shadow-2xs transition',
                isOpen ? 'border-rose-200' : 'border-slate-200 opacity-85'
              )}
            >
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-slate-900 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-400">
                      {inc.busPlate}
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-xs font-bold',
                        sev.bg,
                        sev.text,
                        sev.border
                      )}
                    >
                      {sev.label}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {INCIDENT_TYPE_META[inc.type].label}
                    </span>
                    {isOpen ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-700">
                        <AlertTriangle className="h-3 w-3" />
                        Đang mở
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        Đã xử lý
                      </span>
                    )}
                  </div>

                  <h3 className="text-base font-bold text-slate-900">
                    {inc.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-slate-600">
                    {inc.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      <User className="h-3.5 w-3.5" />
                      Tài xế: <strong className="text-slate-700">{inc.driverName}</strong>
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {inc.locationName}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Báo lúc: {formatDateTime(inc.createdAt)}
                    </span>
                    {inc.resolvedAt && (
                      <span className="text-emerald-700">
                        Xử lý lúc: {formatDateTime(inc.resolvedAt)}
                      </span>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <button
                    type="button"
                    onClick={() => void resolveIncident(inc.id)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Xác nhận đã xử lý</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {items.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
            Không có cảnh báo sự cố nào trong mục này.
          </div>
        )}
      </div>
    </div>
  );
}
