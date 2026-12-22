'use client';

import React, { useMemo, useState } from 'react';
import {
  Clock,
  Edit2,
  Gauge,
  MapPin,
  Plus,
  Route as RouteIcon,
  School,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import {
  addMinutesToHHmm,
  estimateRouteStopSchedule,
  haversineDistanceKm,
} from '@/services';
import {
  BusRoute,
  RouteFormInput,
  RouteShift,
  Stop,
  StopFormInput,
} from '@/types';
import { cn } from '@/lib/utils';
import {
  extractFieldErrors,
  routeFormSchema,
  stopFormSchema,
} from '@/lib/validators';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { BusMap } from '@/components/map/BusMap';
import { SCHOOL_INFO } from '@/data/mock';

const ROUTE_COLORS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#0891B2',
];

const EMPTY_ROUTE_FORM: RouteFormInput = {
  code: '',
  name: '',
  description: '',
  color: '#2563EB',
  shift: 'morning',
  startTime: '06:30',
  endTime: '07:20',
  isActive: true,
};

export function RouteStopManagement() {
  const {
    snapshot,
    tripRecords,
    createRoute,
    updateRoute,
    deleteRoute,
    createStop,
    updateStop,
    deleteStop,
    pushToast,
  } = useTracking();

  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    snapshot.routes[0]?.id ?? ''
  );
  const [planningSpeedKmh, setPlanningSpeedKmh] = useState<number>(26);

  // Route modal state
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<BusRoute | null>(null);
  const [routeForm, setRouteForm] = useState<RouteFormInput>(EMPTY_ROUTE_FORM);
  const [routeErrors, setRouteErrors] = useState<Record<string, string>>({});
  const [deletingRoute, setDeletingRoute] = useState<BusRoute | null>(null);

  // Stop modal state
  const [stopModalOpen, setStopModalOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<Stop | null>(null);
  const [stopForm, setStopForm] = useState<StopFormInput>({
    routeId: '',
    name: '',
    address: '',
    lat: SCHOOL_INFO.lat,
    lng: SCHOOL_INFO.lng,
    orderIndex: 1,
    scheduledTime: '06:45',
    isSchool: false,
  });
  const [stopErrors, setStopErrors] = useState<Record<string, string>>({});
  const [deletingStop, setDeletingStop] = useState<Stop | null>(null);

  const selectedRoute =
    snapshot.routes.find((r) => r.id === selectedRouteId) ??
    snapshot.routes[0] ??
    null;

  const routeStops = useMemo(() => {
    if (!selectedRoute) return [];
    return snapshot.stops
      .filter((s) => s.routeId === selectedRoute.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, selectedRoute]);

  const routeBuses = useMemo(() => {
    if (!selectedRoute) return [];
    return snapshot.buses.filter((b) => b.routeId === selectedRoute.id);
  }, [snapshot.buses, selectedRoute]);

  // Tốc độ trung bình đo được từ lịch sử các chuyến gần nhất của tuyến này
  const measuredRouteSpeedKmh = useMemo(() => {
    if (!selectedRoute) return null;
    const matched = tripRecords.filter(
      (t) => t.routeId === selectedRoute.id && t.avgSpeedKmh >= 6
    );
    if (matched.length === 0) return null;
    const avg =
      matched.reduce((sum, t) => sum + t.avgSpeedKmh, 0) / matched.length;
    return Number(avg.toFixed(1));
  }, [selectedRoute, tripRecords]);

  // Bảng ước lượng khoảng cách & thời gian giữa các trạm theo tốc độ thiết lập / tốc độ đo
  const routeScheduleEstimate = useMemo(() => {
    if (!selectedRoute || routeStops.length === 0) {
      return { totalDistanceKm: 0, totalMinutes: 0, items: [] };
    }
    return estimateRouteStopSchedule(
      routeStops,
      selectedRoute.startTime || '06:30',
      planningSpeedKmh
    );
  }, [selectedRoute, routeStops, planningSpeedKmh]);

  const scheduleItemByStopId = useMemo(
    () => new Map(routeScheduleEstimate.items.map((i) => [i.stopId, i])),
    [routeScheduleEstimate.items]
  );

  // Ước lượng trực tiếp ngay khi Admin chấm tọa độ trạm mới trên bản đồ trong modal
  const draftStopEtaPreview = useMemo(() => {
    if (!selectedRoute || routeStops.length === 0) return null;
    const prevStop =
      routeStops
        .filter((s) => s.id !== editingStop?.id && s.orderIndex < stopForm.orderIndex)
        .sort((a, b) => b.orderIndex - a.orderIndex)[0] ??
      routeStops[routeStops.length - 1];
    if (!prevStop) return null;
    const segKm =
      haversineDistanceKm(
        { lat: prevStop.lat, lng: prevStop.lng },
        { lat: stopForm.lat, lng: stopForm.lng }
      ) * 1.22;
    const minutes = Math.max(1, Math.round((segKm / Math.max(10, planningSpeedKmh)) * 60));
    const suggestedTime = addMinutesToHHmm(prevStop.scheduledTime || selectedRoute.startTime, minutes);
    return {
      prevStopName: prevStop.name,
      distanceKm: Number(segKm.toFixed(2)),
      minutes,
      suggestedTime,
    };
  }, [selectedRoute, routeStops, editingStop?.id, stopForm.orderIndex, stopForm.lat, stopForm.lng, planningSpeedKmh]);

  const openCreateRoute = () => {
    setEditingRoute(null);
    setRouteForm({
      ...EMPTY_ROUTE_FORM,
      code: `T0${snapshot.routes.length + 1}`,
      color: ROUTE_COLORS[snapshot.routes.length % ROUTE_COLORS.length],
    });
    setRouteErrors({});
    setRouteModalOpen(true);
  };

  const openEditRoute = (route: BusRoute) => {
    setEditingRoute(route);
    setRouteForm({
      code: route.code,
      name: route.name,
      description: route.description,
      color: route.color,
      shift: route.shift,
      startTime: route.startTime,
      endTime: route.endTime,
      isActive: route.isActive,
    });
    setRouteErrors({});
    setRouteModalOpen(true);
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = routeFormSchema.safeParse(routeForm);
    if (!parsed.success) {
      setRouteErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Dữ liệu tuyến đường chưa hợp lệ',
        description: 'Vui lòng kiểm tra lại các trường báo lỗi.',
      });
      return;
    }

    if (editingRoute) {
      await updateRoute(editingRoute.id, parsed.data);
    } else {
      await createRoute(parsed.data);
    }
    setRouteModalOpen(false);
  };

  const openCreateStop = () => {
    if (!selectedRoute) return;
    setEditingStop(null);
    setStopForm({
      routeId: selectedRoute.id,
      name: '',
      address: '',
      lat: Number((SCHOOL_INFO.lat + 0.005).toFixed(6)),
      lng: Number((SCHOOL_INFO.lng - 0.005).toFixed(6)),
      orderIndex: routeStops.length + 1,
      scheduledTime: '06:45',
      isSchool: false,
    });
    setStopErrors({});
    setStopModalOpen(true);
  };

  const openEditStop = (stop: Stop) => {
    setEditingStop(stop);
    setStopForm({
      routeId: stop.routeId,
      name: stop.name,
      address: stop.address,
      lat: stop.lat,
      lng: stop.lng,
      orderIndex: stop.orderIndex,
      scheduledTime: stop.scheduledTime,
      isSchool: Boolean(stop.isSchool),
    });
    setStopErrors({});
    setStopModalOpen(true);
  };

  const handleSaveStop = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = stopFormSchema.safeParse(stopForm);
    if (!parsed.success) {
      setStopErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Thông tin trạm dừng chưa hợp lệ',
        description: 'Vui lòng kiểm tra tên trạm, địa chỉ và tọa độ GPS.',
      });
      return;
    }

    if (editingStop) {
      await updateStop(editingStop.id, parsed.data);
    } else {
      await createStop(parsed.data);
    }
    setStopModalOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Quản lý tuyến đường & trạm dừng
          </h2>
          <p className="text-sm text-slate-500">
            Thiết lập lộ trình đưa đón học sinh, thứ tự trạm và tọa độ GPS trực quan trên OpenStreetMap.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateRoute}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4 text-amber-400" />
          <span>Tạo tuyến mới</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Danh sách tuyến đường */}
        <div className="space-y-3 xl:col-span-4">
          {snapshot.routes.map((route) => {
            const countStops = snapshot.stops.filter(
              (s) => s.routeId === route.id
            ).length;
            const countStudents = snapshot.students.filter(
              (s) => s.routeId === route.id
            ).length;
            const active = selectedRoute?.id === route.id;

            return (
              <div
                key={route.id}
                onClick={() => setSelectedRouteId(route.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedRouteId(route.id);
                  }
                }}
                className={cn(
                  'cursor-pointer rounded-2xl border p-4 transition',
                  active
                    ? 'border-amber-400 bg-amber-50/40 ring-2 ring-amber-200/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-xs font-extrabold text-white"
                      style={{ backgroundColor: route.color }}
                    >
                      {route.code}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {route.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Ca {route.shift === 'morning' ? 'Sáng' : 'Chiều'} •{' '}
                        {route.startTime} – {route.endTime}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditRoute(route);
                      }}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-900"
                      title="Sửa tuyến"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingRoute(route);
                      }}
                      className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                      title="Xóa tuyến"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {route.description && (
                  <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                    {route.description}
                  </p>
                )}
                <div className="mt-3 flex items-center gap-3 text-xs font-semibold text-slate-600">
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {countStops} trạm
                  </span>
                  <span className="flex items-center gap-1">
                    <RouteIcon className="h-3.5 w-3.5 text-slate-400" />
                    {countStudents} học sinh
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Chi tiết trạm dừng + bản đồ tuyến đang chọn */}
        <div className="space-y-4 xl:col-span-8">
          {selectedRoute ? (
            <>
              <BusMap
                buses={routeBuses}
                routes={[selectedRoute]}
                stops={routeStops}
                students={snapshot.students}
                heightClassName="h-[320px]"
              />

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Danh sách trạm dừng — {selectedRoute.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Tổng cộng {routeStops.length} điểm đón trả •{' '}
                      <strong className="text-slate-700">
                        {routeScheduleEstimate.totalDistanceKm} km
                      </strong>{' '}
                      • Ước lượng{' '}
                      <strong className="text-amber-700">
                        ~{routeScheduleEstimate.totalMinutes} phút
                      </strong>{' '}
                      ở tốc độ {planningSpeedKmh} km/h.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openCreateStop}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Thêm trạm dừng</span>
                  </button>
                </div>

                {/* Thanh tính toán ước lượng thời gian đến từng trạm theo tốc độ đo */}
                <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-xs">
                    <Gauge className="h-4 w-4 shrink-0 text-amber-600" />
                    <span className="font-bold text-slate-800">
                      Tốc độ ước lượng ETA trạm:
                    </span>
                    <span className="rounded-full bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-400">
                      {planningSpeedKmh} km/h
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="range"
                      min={15}
                      max={50}
                      step={1}
                      value={planningSpeedKmh}
                      onChange={(e) => setPlanningSpeedKmh(Number(e.target.value))}
                      aria-label="Điều chỉnh tốc độ ước lượng thời gian giữa các trạm"
                      className="h-1.5 w-32 cursor-pointer accent-amber-500"
                    />
                    {measuredRouteSpeedKmh && (
                      <button
                        type="button"
                        onClick={() =>
                          setPlanningSpeedKmh(Math.round(measuredRouteSpeedKmh))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>
                          Dùng tốc độ đo TB ({measuredRouteSpeedKmh} km/h)
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  {routeStops.map((stop) => {
                    const stuCount = snapshot.students.filter(
                      (s) => s.stopId === stop.id
                    ).length;
                    const est = scheduleItemByStopId.get(stop.id);
                    return (
                      <div
                        key={stop.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3.5 sm:flex-row sm:items-center"
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
                            style={{
                              backgroundColor: stop.isSchool
                                ? '#0F172A'
                                : selectedRoute.color,
                            }}
                          >
                            {stop.isSchool ? (
                              <School className="h-4 w-4 text-amber-400" />
                            ) : (
                              stop.orderIndex
                            )}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">
                                {stop.name}
                              </span>
                              {stop.isSchool && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  Điểm trường
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500">
                              {stop.address}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                              <span className="flex items-center gap-1 font-semibold text-slate-700">
                                <Clock className="h-3 w-3" />
                                Lịch: {stop.scheduledTime}
                              </span>
                              {est && est.segmentDistanceKm > 0 && (
                                <span className="rounded-full bg-amber-100/80 px-2 py-0.5 font-mono font-bold text-amber-900">
                                  +{est.segmentDistanceKm} km • ~{est.segmentMinutes}p
                                  (tới lúc {est.suggestedTime})
                                </span>
                              )}
                              <span className="font-mono">
                                {stop.lat.toFixed(4)}, {stop.lng.toFixed(4)}
                              </span>
                              {!stop.isSchool && (
                                <span className="font-semibold text-blue-700">
                                  {stuCount} học sinh đón tại đây
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => openEditStop(stop)}
                            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            title="Sửa trạm"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingStop(stop)}
                            className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
                            title="Xóa trạm"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
              Chưa có tuyến đường nào. Hãy nhấn &quot;Tạo tuyến mới&quot; để bắt đầu.
            </div>
          )}
        </div>
      </div>

      {/* Modal tạo/sửa tuyến */}
      <Modal
        open={routeModalOpen}
        onClose={() => setRouteModalOpen(false)}
        title={editingRoute ? 'Cập nhật tuyến đường' : 'Tạo tuyến đường mới'}
      >
        <form onSubmit={(e) => void handleSaveRoute(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Mã tuyến <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={routeForm.code}
                onChange={(e) => {
                  setRouteForm({ ...routeForm, code: e.target.value });
                  setRouteErrors((p) => ({ ...p, code: '' }));
                }}
                placeholder="VD: T04"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 font-mono text-sm uppercase outline-none focus:border-amber-500"
              />
              {routeErrors.code && (
                <p className="mt-1 text-xs text-rose-600">{routeErrors.code}</p>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tên tuyến đường <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={routeForm.name}
                onChange={(e) => {
                  setRouteForm({ ...routeForm, name: e.target.value });
                  setRouteErrors((p) => ({ ...p, name: '' }));
                }}
                placeholder="VD: Tuyến 04: Thủ Đức – Quận 1"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {routeErrors.name && (
                <p className="mt-1 text-xs text-rose-600">{routeErrors.name}</p>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Mô tả lộ trình
            </label>
            <textarea
              rows={2}
              value={routeForm.description}
              onChange={(e) =>
                setRouteForm({ ...routeForm, description: e.target.value })
              }
              placeholder="Ghi chú các khu vực đi qua..."
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Ca chạy
              </label>
              <select
                value={routeForm.shift}
                onChange={(e) =>
                  setRouteForm({
                    ...routeForm,
                    shift: e.target.value as RouteShift,
                  })
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-amber-500"
              >
                <option value="morning">Đón sáng</option>
                <option value="afternoon">Trả chiều</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Giờ xuất phát
              </label>
              <input
                type="time"
                value={routeForm.startTime}
                onChange={(e) =>
                  setRouteForm({ ...routeForm, startTime: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {routeErrors.startTime && (
                <p className="mt-1 text-xs text-rose-600">
                  {routeErrors.startTime}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Giờ đến trường
              </label>
              <input
                type="time"
                value={routeForm.endTime}
                onChange={(e) =>
                  setRouteForm({ ...routeForm, endTime: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {routeErrors.endTime && (
                <p className="mt-1 text-xs text-rose-600">
                  {routeErrors.endTime}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-bold text-slate-700">
              Màu hiển thị trên bản đồ
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {ROUTE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setRouteForm({ ...routeForm, color: c })}
                  className={cn(
                    'h-8 w-8 rounded-full border-2 transition',
                    routeForm.color === c
                      ? 'scale-110 border-slate-900 ring-2 ring-amber-300'
                      : 'border-white shadow-xs'
                  )}
                  style={{ backgroundColor: c }}
                  aria-label={`Chọn màu ${c}`}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setRouteModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
            >
              {editingRoute ? 'Cập nhật tuyến' : 'Tạo tuyến đường'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal thêm/sửa trạm dừng có chọn tọa độ trực tiếp trên bản đồ */}
      <Modal
        open={stopModalOpen}
        onClose={() => setStopModalOpen(false)}
        title={editingStop ? 'Cập nhật trạm dừng' : 'Thêm trạm dừng mới'}
        subtitle="Nhấp trực tiếp lên bản đồ bên dưới để chọn nhanh tọa độ vĩ độ/kinh độ."
        size="lg"
      >
        <form onSubmit={(e) => void handleSaveStop(e)} className="space-y-4">
          <BusMap
            buses={[]}
            routes={selectedRoute ? [selectedRoute] : []}
            stops={routeStops}
            pickMode
            pickedPoint={{ lat: stopForm.lat, lng: stopForm.lng }}
            onPickCoordinate={(pt) =>
              setStopForm((prev) => ({ ...prev, lat: pt.lat, lng: pt.lng }))
            }
            heightClassName="h-[240px]"
          />

          {draftStopEtaPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
              <span>
                Cách trạm <strong>{draftStopEtaPreview.prevStopName}</strong>{' '}
                khoảng{' '}
                <strong className="font-mono">
                  {draftStopEtaPreview.distanceKm} km
                </strong>{' '}
                • Ước lượng{' '}
                <strong>~{draftStopEtaPreview.minutes} phút</strong> (ở{' '}
                {planningSpeedKmh} km/h) → Dự kiến{' '}
                <strong className="font-mono">
                  {draftStopEtaPreview.suggestedTime}
                </strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  setStopForm((prev) => ({
                    ...prev,
                    scheduledTime: draftStopEtaPreview.suggestedTime,
                  }))
                }
                className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-amber-400 hover:bg-slate-800"
              >
                Áp dụng giờ {draftStopEtaPreview.suggestedTime}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tên trạm dừng <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={stopForm.name}
                onChange={(e) => {
                  setStopForm({ ...stopForm, name: e.target.value });
                  setStopErrors((p) => ({ ...p, name: '' }));
                }}
                placeholder="VD: Ngã tư Thủ Đức"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {stopErrors.name && (
                <p className="mt-1 text-xs text-rose-600">{stopErrors.name}</p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Địa chỉ chi tiết <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={stopForm.address}
                onChange={(e) => {
                  setStopForm({ ...stopForm, address: e.target.value });
                  setStopErrors((p) => ({ ...p, address: '' }));
                }}
                placeholder="VD: 120 Võ Văn Ngân, TP. Thủ Đức"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {stopErrors.address && (
                <p className="mt-1 text-xs text-rose-600">
                  {stopErrors.address}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Vĩ độ (Lat)
              </label>
              <input
                type="number"
                step="0.000001"
                value={stopForm.lat}
                onChange={(e) =>
                  setStopForm({ ...stopForm, lat: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Kinh độ (Lng)
              </label>
              <input
                type="number"
                step="0.000001"
                value={stopForm.lng}
                onChange={(e) =>
                  setStopForm({ ...stopForm, lng: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Thứ tự trạm
              </label>
              <input
                type="number"
                min={1}
                value={stopForm.orderIndex}
                onChange={(e) =>
                  setStopForm({
                    ...stopForm,
                    orderIndex: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Giờ dự kiến
              </label>
              <input
                type="time"
                value={stopForm.scheduledTime}
                onChange={(e) =>
                  setStopForm({ ...stopForm, scheduledTime: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(stopForm.isSchool)}
              onChange={(e) =>
                setStopForm({ ...stopForm, isSchool: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-400"
            />
            <span>Đánh dấu đây là điểm trường học (điểm đến cuối tuyến)</span>
          </label>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setStopModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
            >
              {editingStop ? 'Lưu trạm dừng' : 'Thêm trạm dừng'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingRoute)}
        onClose={() => setDeletingRoute(null)}
        onConfirm={() => {
          if (deletingRoute) void deleteRoute(deletingRoute.id);
        }}
        title="Xóa tuyến đường?"
        description={`Xóa tuyến "${deletingRoute?.name ?? ''}" cũng sẽ xóa các trạm dừng thuộc tuyến này. Bạn có chắc chắn muốn tiếp tục?`}
        confirmLabel="Xóa tuyến"
      />

      <ConfirmDialog
        open={Boolean(deletingStop)}
        onClose={() => setDeletingStop(null)}
        onConfirm={() => {
          if (deletingStop) void deleteStop(deletingStop.id);
        }}
        title="Xóa trạm dừng?"
        description={`Bạn có chắc muốn xóa trạm "${deletingStop?.name ?? ''}" khỏi tuyến?`}
        confirmLabel="Xóa trạm"
      />
    </div>
  );
}
