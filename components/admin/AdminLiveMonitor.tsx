'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  Gauge,
  MapPin,
  Pause,
  Phone,
  Play,
  Radio,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import { QuickCallButton } from '@/components/call/QuickCallButton';
import {
  BUS_STATUS_META,
  cn,
  formatPhone,
  formatRelativeMinutes,
  INCIDENT_SEVERITY_META,
  INCIDENT_TYPE_META,
} from '@/lib/utils';
import { SimulationSpeed } from '@/services';

export function AdminLiveMonitor() {
  const {
    snapshot,
    simRunning,
    simSpeed,
    toggleSimulation,
    setSimSpeed,
    resolveIncident,
  } = useTracking();

  const [selectedBusId, setSelectedBusId] = useState<string | null>(
    snapshot.buses[0]?.id ?? null
  );
  const [followBus, setFollowBus] = useState(false);

  const stats = useMemo(() => {
    const runningBuses = snapshot.buses.filter(
      (b) => b.status === 'running' || b.status === 'delayed'
    ).length;
    const boardedStudents = snapshot.students.filter(
      (s) => s.attendanceStatus === 'boarded'
    ).length;
    const droppedOffStudents = snapshot.students.filter(
      (s) => s.attendanceStatus === 'dropped_off'
    ).length;
    const openIncidents = snapshot.incidents.filter(
      (i) => i.status === 'open'
    ).length;

    return {
      runningBuses,
      totalBuses: snapshot.buses.length,
      boardedStudents,
      droppedOffStudents,
      totalStudents: snapshot.students.length,
      totalStops: snapshot.stops.length,
      openIncidents,
    };
  }, [snapshot]);

  const selectedBus = snapshot.buses.find((b) => b.id === selectedBusId);
  const selectedRoute = snapshot.routes.find(
    (r) => r.id === selectedBus?.routeId
  );
  const selectedRouteStops = useMemo(
    () =>
      snapshot.stops
        .filter((s) => s.routeId === selectedBus?.routeId)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [snapshot.stops, selectedBus?.routeId]
  );
  const selectedBusStudents = useMemo(
    () =>
      snapshot.students.filter((s) => s.routeId === selectedBus?.routeId),
    [snapshot.students, selectedBus?.routeId]
  );

  const openIncidents = snapshot.incidents.filter((i) => i.status === 'open');

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Xe đang hoạt động
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <BusIcon className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-slate-900">
              {stats.runningBuses}
            </span>
            <span className="text-sm font-medium text-slate-500">
              / {stats.totalBuses} xe buýt
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            Theo dõi đồng thời trên bản đồ OpenStreetMap
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Học sinh trên xe
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Users className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-slate-900">
              {stats.boardedStudents}
            </span>
            <span className="text-sm font-medium text-slate-500">
              / {stats.totalStudents} học sinh
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            Đã xuống trường an toàn: {stats.droppedOffStudents} em
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Tuyến & Trạm dừng
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <MapPin className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-slate-900">
              {snapshot.routes.length}
            </span>
            <span className="text-sm font-medium text-slate-500">
              tuyến • {stats.totalStops} trạm
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            Phủ sóng Bình Thạnh, Phú Nhuận, Q.7, Q.3, Q.1
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Cảnh báo sự cố mở
            </span>
            <div
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-xl',
                stats.openIncidents > 0
                  ? 'bg-rose-50 text-rose-600'
                  : 'bg-emerald-50 text-emerald-600'
              )}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span
              className={cn(
                'text-3xl font-extrabold',
                stats.openIncidents > 0 ? 'text-rose-600' : 'text-slate-900'
              )}
            >
              {stats.openIncidents}
            </span>
            <span className="text-sm font-medium text-slate-500">
              sự cố chưa xử lý
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            Cập nhật tức thời từ ứng dụng Tài xế
          </p>
        </div>
      </div>

      {/* Thanh điều khiển mô phỏng GPS */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-900 px-5 py-3.5 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'flex h-10 w-10 items-center justify-center rounded-xl',
              simRunning
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-amber-500/20 text-amber-400'
            )}
          >
            <Radio className={cn('h-5 w-5', simRunning && 'animate-pulse')} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              Trình mô phỏng GPS thời gian thực (Simulate GPS)
            </h2>
            <p className="text-xs text-slate-300">
              Cho phép demo tất cả xe buýt di chuyển mượt dọc tuyến đường trên máy tính và đồng bộ sang giao diện Phụ huynh.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl bg-slate-800 p-1 text-xs font-semibold">
            {([1, 2, 5] as SimulationSpeed[]).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setSimSpeed(spd)}
                className={cn(
                  'rounded-lg px-2.5 py-1 transition',
                  simSpeed === spd
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                )}
              >
                {spd}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => toggleSimulation(null)}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition',
              simRunning
                ? 'bg-rose-500 text-white hover:bg-rose-600'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
            )}
          >
            {simRunning ? (
              <>
                <Pause className="h-4 w-4" />
                <span>Tạm dừng mô phỏng</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4" />
                <span>Mô phỏng xe chạy (Simulate GPS)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Grid: Bản đồ + Danh sách xe trực tiếp */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <BusMap
            buses={snapshot.buses}
            routes={snapshot.routes}
            stops={snapshot.stops}
            students={snapshot.students}
            incidents={snapshot.incidents}
            selectedBusId={selectedBusId}
            followSelectedBus={followBus}
            onSelectBus={(id) => {
              setSelectedBusId(id);
            }}
            heightClassName="h-[460px] lg:h-[540px]"
          />

          {/* Cảnh báo sự cố đang mở */}
          {openIncidents.length > 0 && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-rose-800">
                  <AlertTriangle className="h-4 w-4" />
                  <h3 className="text-sm font-bold">
                    Cảnh báo sự cố đang cần theo dõi ({openIncidents.length})
                  </h3>
                </div>
              </div>
              <div className="space-y-2.5">
                {openIncidents.map((inc) => {
                  const sev = INCIDENT_SEVERITY_META[inc.severity];
                  return (
                    <div
                      key={inc.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-rose-200/80 bg-white p-3.5 sm:flex-row sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {inc.busPlate}
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                              sev.bg,
                              sev.text,
                              sev.border
                            )}
                          >
                            {sev.label}
                          </span>
                          <span className="text-xs text-slate-500">
                            {INCIDENT_TYPE_META[inc.type].label} •{' '}
                            {formatRelativeMinutes(inc.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900">
                          {inc.title}
                        </p>
                        <p className="text-xs text-slate-600">
                          {inc.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void resolveIncident(inc.id)}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Đánh dấu đã xử lý</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Cột phải: Danh sách xe & Thông tin chi tiết xe đang chọn */}
        <div className="space-y-4 xl:col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Đội xe trực tuyến ({snapshot.buses.length})
              </h3>
              <span className="text-xs text-slate-500">
                Chọn xe để xem chi tiết
              </span>
            </div>

            <div className="space-y-2.5">
              {snapshot.buses.map((bus) => {
                const status = BUS_STATUS_META[bus.status];
                const route = snapshot.routes.find((r) => r.id === bus.routeId);
                const onboard = snapshot.students.filter(
                  (s) =>
                    s.routeId === bus.routeId &&
                    s.attendanceStatus === 'boarded'
                ).length;
                const active = bus.id === selectedBusId;

                return (
                  <button
                    key={bus.id}
                    type="button"
                    onClick={() => {
                      setSelectedBusId(bus.id);
                      setFollowBus(true);
                    }}
                    className={cn(
                      'w-full rounded-xl border p-3.5 text-left transition',
                      active
                        ? 'border-amber-400 bg-amber-50/50 ring-2 ring-amber-200/70'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: route?.color ?? '#64748B' }}
                        />
                        <span className="font-mono text-sm font-extrabold text-slate-900">
                          {bus.plateNumber}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                          status.bg,
                          status.text,
                          status.border
                        )}
                      >
                        <span
                          className={cn('h-1.5 w-1.5 rounded-full', status.dot)}
                        />
                        {status.label}
                      </span>
                    </div>

                    <p className="mt-1 truncate text-xs font-medium text-slate-600">
                      {route?.name ?? 'Chưa phân tuyến'}
                    </p>

                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500">
                      <span className="flex items-center gap-1">
                        <Gauge className="h-3.5 w-3.5 text-slate-400" />
                        <strong className="font-mono text-slate-800">
                          {bus.speedKmh} km/h
                        </strong>
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        <strong className="text-emerald-700">
                          {onboard}/{bus.capacity} HS
                        </strong>
                      </span>
                      <span className="font-mono text-[11px]">
                        {Math.round(bus.routeProgress * 100)}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Chi tiết xe đang chọn */}
          {selectedBus && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Thông tin giám sát xe
                  </span>
                  <h4 className="mt-0.5 text-base font-bold text-slate-900">
                    {selectedBus.name}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Tài xế: <strong className="text-slate-800">{selectedBus.driverName}</strong>
                  </p>
                </div>
                <QuickCallButton
                  target={{
                    name: `TX. ${selectedBus.driverName}`,
                    phone: selectedBus.driverPhone,
                    roleLabel: `Tài xế xe ${selectedBus.plateNumber}`,
                    calleeRole: 'driver',
                    busId: selectedBus.id,
                  }}
                  variant="subtle"
                />
              </div>

              <div className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Tuyến phụ trách</span>
                  <span className="font-semibold text-slate-800">
                    {selectedRoute?.code ?? '--'} • {selectedRoute?.startTime} -{' '}
                    {selectedRoute?.endTime}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Trạm kế tiếp</span>
                  <span className="font-semibold text-slate-900">
                    {selectedRouteStops[selectedBus.currentStopIndex]?.name ??
                      'Chưa có trạm'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Tọa độ GPS</span>
                  <span className="font-mono text-[11px] text-slate-700">
                    {selectedBus.currentLat.toFixed(4)},{' '}
                    {selectedBus.currentLng.toFixed(4)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Tín hiệu gần nhất</span>
                  <span className="flex items-center gap-1 text-slate-700">
                    <Clock className="h-3 w-3 text-slate-400" />
                    {formatRelativeMinutes(selectedBus.lastUpdatedAt)}
                  </span>
                </div>
              </div>

              {/* Thanh tiến độ tuyến */}
              <div className="mt-4">
                <div className="mb-1 flex justify-between text-[11px] font-semibold text-slate-500">
                  <span>Tiến độ hành trình</span>
                  <span className="font-mono text-slate-800">
                    {Math.round(selectedBus.routeProgress * 100)}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.max(4, Math.round(selectedBus.routeProgress * 100))}%`,
                      backgroundColor: selectedRoute?.color ?? '#2563EB',
                    }}
                  />
                </div>
              </div>

              {/* Tóm tắt học sinh trên tuyến */}
              <div className="mt-4 border-t border-slate-100 pt-3">
                <p className="mb-2 text-xs font-bold text-slate-700">
                  Học sinh thuộc tuyến ({selectedBusStudents.length} em)
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-emerald-50 p-2">
                    <p className="text-base font-extrabold text-emerald-700">
                      {
                        selectedBusStudents.filter(
                          (s) => s.attendanceStatus === 'boarded'
                        ).length
                      }
                    </p>
                    <p className="text-[11px] font-medium text-emerald-800">
                      Đã lên xe
                    </p>
                  </div>
                  <div className="rounded-xl bg-amber-50 p-2">
                    <p className="text-base font-extrabold text-amber-700">
                      {
                        selectedBusStudents.filter(
                          (s) => s.attendanceStatus === 'waiting'
                        ).length
                      }
                    </p>
                    <p className="text-[11px] font-medium text-amber-800">
                      Chờ đón
                    </p>
                  </div>
                  <div className="rounded-xl bg-blue-50 p-2">
                    <p className="text-base font-extrabold text-blue-700">
                      {
                        selectedBusStudents.filter(
                          (s) => s.attendanceStatus === 'dropped_off'
                        ).length
                      }
                    </p>
                    <p className="text-[11px] font-medium text-blue-800">
                      Xuống xe
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
