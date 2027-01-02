'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  ExternalLink,
  Gauge,
  MapPin,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import {
  askAiAssistantPrompt,
  reverseGeocodePoint,
  safetyService,
  toLiveBusCode,
} from '@/services';
import {
  CustomSpeedZone,
  GeoPoint,
  SafetyEventType,
  SafetyTelemetryEvent,
} from '@/types';
import { cn, generateId } from '@/lib/utils';

type ReportRange = 'today' | '7d' | '30d' | 'all';

const EVENT_TYPE_META: Record<
  SafetyEventType,
  { label: string; badgeClass: string }
> = {
  overspeed: {
    label: 'Vượt tốc độ',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  unexpected_stop: {
    label: 'Dừng bất chợt',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  off_route: {
    label: 'Lệch tuyến',
    badgeClass: 'border-orange-200 bg-orange-50 text-orange-700',
  },
};

export function SafetySpeedManagement() {
  const { snapshot, pushToast } = useTracking();

  const [zones, setZones] = useState<CustomSpeedZone[]>(
    () => safetyService.getSnapshot().speedZones
  );
  const [logs, setLogs] = useState<SafetyTelemetryEvent[]>(
    () => safetyService.getSnapshot().logs
  );
  const [refreshing, setRefreshing] = useState(false);

  // Bộ lọc báo cáo vi phạm
  const [range, setRange] = useState<ReportRange>('30d');
  const [typeFilter, setTypeFilter] = useState<'all' | SafetyEventType>('all');
  const [busFilter, setBusFilter] = useState<string>('all');

  // Form tạo/sửa Vùng giới hạn tốc độ riêng của Admin
  const [pickedPoint, setPickedPoint] = useState<GeoPoint>({
    lat: 10.855328,
    lng: 106.785433,
  });
  const [zoneName, setZoneName] = useState('');
  const [zoneRadius, setZoneRadius] = useState<number>(220);
  const [zoneSpeedLimit, setZoneSpeedLimit] = useState<number>(30);
  const [zoneNote, setZoneNote] = useState('');
  const [savingZone, setSavingZone] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = safetyService.subscribe((st) => {
      setZones(st.speedZones);
      setLogs(st.logs);
    });
    void safetyService.syncFromServer(true);
    return () => unsub();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await safetyService.syncFromServer(true);
      pushToast({
        type: 'info',
        title: 'Đã đồng bộ dữ liệu An toàn & Vùng tốc độ mới nhất',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handlePickMapCoord = async (pt: GeoPoint) => {
    setPickedPoint(pt);
    setFormError(null);
    const geo = await reverseGeocodePoint(pt.lat, pt.lng);
    if (geo?.name && !zoneName.trim()) {
      setZoneName(`Vùng giảm tốc: ${geo.name}`);
    }
  };

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (zoneName.trim().length < 4) {
      setFormError('Vui lòng nhập tên vùng giới hạn tốc độ (tối thiểu 4 ký tự).');
      return;
    }
    if (zoneSpeedLimit < 15 || zoneSpeedLimit > 100) {
      setFormError('Tốc độ tối đa phải nằm trong khoảng 15 – 100 km/h.');
      return;
    }
    if (zoneRadius < 50 || zoneRadius > 1500) {
      setFormError('Bán kính vùng áp dụng phải từ 50 m đến 1.500 m.');
      return;
    }

    setSavingZone(true);
    try {
      const newZone: CustomSpeedZone = {
        id: generateId('zone'),
        name: zoneName.trim(),
        lat: Number(pickedPoint.lat.toFixed(6)),
        lng: Number(pickedPoint.lng.toFixed(6)),
        radiusMeters: Math.round(zoneRadius),
        speedLimitKmh: Math.round(zoneSpeedLimit),
        note: zoneNote.trim() || undefined,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      const ok = await safetyService.saveSpeedZone(newZone);
      pushToast({
        type: ok ? 'success' : 'warning',
        title: `Đã lưu vùng giới hạn ${newZone.speedLimitKmh} km/h`,
        description: `${newZone.name} (bán kính ${newZone.radiusMeters}m) được ưu tiên cao hơn tốc độ OSM trên toàn hệ thống.`,
      });
      setZoneName('');
      setZoneNote('');
    } finally {
      setSavingZone(false);
    }
  };

  const handleToggleZone = async (zone: CustomSpeedZone) => {
    await safetyService.saveSpeedZone({ ...zone, isActive: !zone.isActive });
    pushToast({
      type: 'info',
      title: zone.isActive
        ? `Đã tạm tắt vùng "${zone.name}"`
        : `Đã kích hoạt vùng "${zone.name}" (${zone.speedLimitKmh} km/h)`,
    });
  };

  const handleDeleteZone = async (zone: CustomSpeedZone) => {
    await safetyService.deleteSpeedZone(zone.id);
    pushToast({
      type: 'success',
      title: `Đã xóa vùng tốc độ "${zone.name}"`,
    });
  };

  // Lọc nhật ký theo khoảng thời gian, loại sự kiện & xe buýt
  const filteredLogs = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const minTs =
      range === 'today'
        ? startOfToday.getTime()
        : range === '7d'
          ? now - 7 * 24 * 3600 * 1000
          : range === '30d'
            ? now - 30 * 24 * 3600 * 1000
            : 0;

    return logs.filter((ev) => {
      if (minTs > 0 && ev.occurredAt < minTs) return false;
      if (typeFilter !== 'all' && ev.type !== typeFilter) return false;
      if (busFilter !== 'all' && toLiveBusCode(ev.busCode) !== busFilter) {
        return false;
      }
      return true;
    });
  }, [logs, range, typeFilter, busFilter]);

  const kpi = useMemo(() => {
    let overspeed = 0;
    let unexpectedStop = 0;
    let offRoute = 0;
    for (const ev of filteredLogs) {
      if (ev.type === 'overspeed') overspeed++;
      else if (ev.type === 'unexpected_stop') unexpectedStop++;
      else if (ev.type === 'off_route') offRoute++;
    }
    return {
      total: filteredLogs.length,
      overspeed,
      unexpectedStop,
      offRoute,
    };
  }, [filteredLogs]);

  // Bảng xếp hạng an toàn theo từng xe / tài xế
  const driverScoreboard = useMemo(() => {
    const rows = snapshot.buses.map((b) => {
      const code = toLiveBusCode(b.id);
      const busLogs = filteredLogs.filter(
        (ev) => toLiveBusCode(ev.busCode) === code
      );
      const overspeedCount = busLogs.filter((e) => e.type === 'overspeed').length;
      const stopCount = busLogs.filter((e) => e.type === 'unexpected_stop').length;
      const offRouteCount = busLogs.filter((e) => e.type === 'off_route').length;
      const maxSpeed = busLogs.reduce((m, e) => Math.max(m, e.speedKmh), 0);
      // Điểm an toàn /100: vượt tốc -12đ, lệch tuyến -10đ, dừng bất chợt -5đ
      const score = Math.max(
        0,
        100 - overspeedCount * 12 - offRouteCount * 10 - stopCount * 5
      );
      return {
        busId: b.id,
        busCode: code,
        plateNumber: b.plateNumber,
        driverName: b.driverName,
        overspeedCount,
        stopCount,
        offRouteCount,
        maxSpeed,
        score,
      };
    });
    return rows.sort((a, b) => a.score - b.score);
  }, [snapshot.buses, filteredLogs]);

  const handleApplyStopPreset = (stopId: string) => {
    const stop = snapshot.stops.find((s) => s.id === stopId);
    if (!stop) return;
    setPickedPoint({ lat: stop.lat, lng: stop.lng });
    setZoneName(`Vùng giảm tốc: ${stop.name}`);
    setZoneSpeedLimit(stop.isSchool ? 25 : 35);
    setZoneRadius(stop.isSchool ? 250 : 180);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-center">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <ShieldAlert className="h-5 w-5 text-violet-600" />
            <span>Quản trị An toàn, Vùng tốc độ riêng &amp; Báo cáo vi phạm</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Cấu hình vùng giới hạn tốc độ riêng (cổng trường, giao lộ — ưu tiên cao hơn tốc độ bản đồ OSM) và thống kê tự động các lần vượt tốc độ, dừng bất chợt, lệch tuyến.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={() => {
              safetyService.exportLogsCsv(filteredLogs, `bao-cao-an-toan-${range}`);
              pushToast({
                type: 'success',
                title: `Đã xuất ${filteredLogs.length} bản ghi ra file CSV`,
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-extrabold text-amber-400 hover:bg-slate-800 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất báo cáo CSV ({filteredLogs.length})</span>
          </button>
        </div>
      </div>

      {/* PHẦN 1: CẤU HÌNH VÙNG GIỚI HẠN TỐC ĐỘ RIÊNG (SPEED ZONE OVERRIDE) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Bản đồ chấm chọn vùng tốc độ */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs xl:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                1. Bản đồ Vùng giới hạn tốc độ riêng ({zones.filter((z) => z.isActive).length}/{zones.length} đang bật)
              </h3>
              <p className="text-[11px] text-slate-500">
                Nhấp trực tiếp lên bản đồ OpenStreetMap (hoặc chọn nhanh một trạm bên phải) để đặt tâm vùng giảm tốc.
              </p>
            </div>
            <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-bold text-violet-800">
              Ưu tiên cao hơn OSM / TT38
            </span>
          </div>

          <BusMap
            buses={snapshot.buses}
            routes={snapshot.routes}
            stops={snapshot.stops}
            speedZones={zones}
            pickMode
            pickHintText="Nhấp lên bản đồ để chọn tâm Vùng giới hạn tốc độ mới"
            pickedPoint={pickedPoint}
            onPickCoordinate={(pt) => void handlePickMapCoord(pt)}
            heightClassName="h-[370px]"
          />

          {/* Danh sách các vùng đang cấu hình */}
          <div className="mt-4 space-y-2">
            {zones.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                Chưa có vùng giới hạn tốc độ riêng nào. Hãy chấm bản đồ và tạo vùng cổng trường đầu tiên!
              </p>
            ) : (
              zones.map((z) => (
                <div
                  key={z.id}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs',
                    z.isActive
                      ? 'border-violet-200 bg-violet-50/50'
                      : 'border-slate-200 bg-slate-50 opacity-75'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-[3.5px] border-rose-600 bg-white font-mono text-sm font-black text-slate-950 shadow-2xs">
                      {z.speedLimitKmh}
                    </div>
                    <div>
                      <p className="font-extrabold text-slate-900">{z.name}</p>
                      <p className="text-[11px] text-slate-500">
                        Bán kính <strong>{z.radiusMeters}m</strong> • Tọa độ{' '}
                        <span className="font-mono">
                          {z.lat.toFixed(5)}, {z.lng.toFixed(5)}
                        </span>
                        {z.note ? ` • ${z.note}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleZone(z)}
                      className={cn(
                        'rounded-lg px-2.5 py-1 text-[11px] font-bold transition',
                        z.isActive
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                      )}
                    >
                      {z.isActive ? 'Đang bật' : 'Tạm tắt'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Xóa vùng ${z.name}`}
                      onClick={() => void handleDeleteZone(z)}
                      className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Form thêm vùng tốc độ mới */}
        <form
          onSubmit={handleCreateZone}
          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs xl:col-span-5"
        >
          <div className="space-y-3.5">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Plus className="h-4 w-4 text-violet-600" />
              <span>Thêm Vùng giới hạn tốc độ mới</span>
            </h3>

            <div>
              <label className="mb-1 block text-[11px] font-bold text-slate-600">
                Chọn nhanh từ trạm đón / cổng trường sẵn có
              </label>
              <select
                defaultValue=""
                onChange={(e) => handleApplyStopPreset(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-violet-500"
              >
                <option value="">-- Nhấp chọn trạm để điền nhanh tọa độ --</option>
                {snapshot.stops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.isSchool ? '🏫 ' : '📍 '}
                    {s.name} ({s.lat.toFixed(4)}, {s.lng.toFixed(4)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="speed-zone-name"
                className="mb-1 block text-[11px] font-bold text-slate-700"
              >
                Tên khu vực giới hạn tốc độ <span className="text-rose-500">*</span>
              </label>
              <input
                id="speed-zone-name"
                type="text"
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
                placeholder="VD: Khu vực cổng trường HUTECH Khu E"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-violet-500 focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="speed-zone-limit"
                  className="mb-1 block text-[11px] font-bold text-slate-700"
                >
                  Tốc độ tối đa (km/h)
                </label>
                <input
                  id="speed-zone-limit"
                  type="number"
                  min={15}
                  max={100}
                  step={5}
                  value={zoneSpeedLimit}
                  onChange={(e) => setZoneSpeedLimit(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-extrabold text-rose-700 outline-none focus:border-violet-500 focus:bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor="speed-zone-radius"
                  className="mb-1 block text-[11px] font-bold text-slate-700"
                >
                  Bán kính áp dụng (mét)
                </label>
                <input
                  id="speed-zone-radius"
                  type="number"
                  min={50}
                  max={1500}
                  step={50}
                  value={zoneRadius}
                  onChange={(e) => setZoneRadius(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-extrabold text-slate-900 outline-none focus:border-violet-500 focus:bg-white"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
              <span className="font-bold text-slate-600">Tọa độ tâm đang chọn: </span>
              <span className="font-mono font-bold text-violet-700">
                {pickedPoint.lat.toFixed(6)}, {pickedPoint.lng.toFixed(6)}
              </span>
            </div>

            <div>
              <label
                htmlFor="speed-zone-note"
                className="mb-1 block text-[11px] font-bold text-slate-700"
              >
                Ghi chú lý do (tùy chọn)
              </label>
              <input
                id="speed-zone-note"
                type="text"
                value={zoneNote}
                onChange={(e) => setZoneNote(e.target.value)}
                placeholder="VD: Giờ cao điểm học sinh qua đường nhiều..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 outline-none focus:border-violet-500 focus:bg-white"
              />
            </div>

            {formError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
              >
                {formError}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={savingZone}
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-violet-700 disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            <span>
              {savingZone
                ? 'Đang lưu lên Firebase...'
                : `Lưu vùng giới hạn ${zoneSpeedLimit} km/h`}
            </span>
          </button>
        </form>
      </div>

      {/* PHẦN 2: BÁO CÁO TỔNG HỢP VI PHẠM TỐC ĐỘ & ĐIỂM DỪNG BẤT THƯỜNG */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Award className="h-5 w-5 text-amber-500" />
              <span>2. Thống kê Vi phạm Tốc độ, Dừng bất chợt &amp; Đánh giá An toàn Tài xế</span>
            </h3>
            <p className="text-xs text-slate-500">
              Hệ thống tự động ghi nhận mỗi khi xe vượt ngưỡng tốc độ, dừng bất chợt giữa đường hoặc đi lệch tuyến (có chống ghi trùng 60 giây).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 font-bold">
              {(
                [
                  { id: 'today', label: 'Hôm nay' },
                  { id: '7d', label: '7 ngày' },
                  { id: '30d', label: '30 ngày' },
                  { id: 'all', label: 'Tất cả' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRange(r.id)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 transition',
                    range === r.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <select
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as 'all' | SafetyEventType)
              }
              aria-label="Lọc theo loại vi phạm"
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800"
            >
              <option value="all">Tất cả loại sự kiện</option>
              <option value="overspeed">Vượt tốc độ</option>
              <option value="unexpected_stop">Dừng bất chợt</option>
              <option value="off_route">Lệch tuyến</option>
            </select>

            <select
              value={busFilter}
              onChange={(e) => setBusFilter(e.target.value)}
              aria-label="Lọc báo cáo theo xe"
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800"
            >
              <option value="all">Tất cả xe ({snapshot.buses.length})</option>
              {snapshot.buses.map((b) => {
                const code = toLiveBusCode(b.id);
                return (
                  <option key={b.id} value={code}>
                    {code} — {b.driverName}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* 4 KPI Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Tổng sự kiện ghi nhận</p>
            <p className="mt-1 font-mono text-2xl font-extrabold text-slate-900">{kpi.total}</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-semibold text-rose-700">
              <Gauge className="h-3.5 w-3.5" /> Vượt tốc độ
            </p>
            <p className="mt-1 font-mono text-2xl font-extrabold text-rose-700">{kpi.overspeed}</p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" /> Dừng bất chợt
            </p>
            <p className="mt-1 font-mono text-2xl font-extrabold text-amber-800">{kpi.unexpectedStop}</p>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-semibold text-orange-700">
              <RouteIcon className="h-3.5 w-3.5" /> Lệch tuyến
            </p>
            <p className="mt-1 font-mono text-2xl font-extrabold text-orange-700">{kpi.offRoute}</p>
          </div>
        </div>

        {/* Bảng điểm an toàn Tài xế */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="px-3.5 py-2.5">Xe / Tài xế</th>
                <th className="px-3 py-2.5 text-center">Vượt tốc</th>
                <th className="px-3 py-2.5 text-center">Dừng bất chợt</th>
                <th className="px-3 py-2.5 text-center">Lệch tuyến</th>
                <th className="px-3 py-2.5 text-center">Đỉnh tốc độ</th>
                <th className="px-3.5 py-2.5 text-right">Điểm an toàn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {driverScoreboard.map((row) => {
                const badgeCls =
                  row.score >= 85
                    ? 'bg-emerald-100 text-emerald-800'
                    : row.score >= 65
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-rose-100 text-rose-800';
                return (
                  <tr key={row.busId} className="hover:bg-slate-50/70">
                    <td className="px-3.5 py-2.5">
                      <span className="font-mono font-bold text-slate-900">{row.plateNumber}</span>{' '}
                      <span className="text-slate-500">({row.busCode})</span>
                      <p className="text-[11px] text-slate-600">TX. {row.driverName}</p>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-rose-700">
                      {row.overspeedCount}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-amber-700">
                      {row.stopCount}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-orange-700">
                      {row.offRouteCount}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-slate-700">
                      {row.maxSpeed > 0 ? `${row.maxSpeed} km/h` : '--'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold', badgeCls)}>
                        {row.score >= 85 && <CheckCircle2 className="h-3 w-3" />}
                        {row.score}/100
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Nhật ký chi tiết sự kiện */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Nhật ký sự kiện chi tiết ({filteredLogs.length})
            </h4>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Xóa toàn bộ nhật ký vi phạm & điểm dừng đã lưu?')) {
                    void safetyService.clearAllLogs();
                  }
                }}
                className="text-[11px] font-bold text-rose-600 hover:underline"
              >
                Xóa toàn bộ nhật ký
              </button>
            )}
          </div>

          {filteredLogs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
              Chưa có sự kiện vi phạm tốc độ, dừng bất chợt hay lệch tuyến nào trong khoảng thời gian này.
              <br />
              Mẹo kiểm thử: Vào tab <strong>Giám sát bản đồ</strong> hoặc <strong>GPS Live</strong> bấm nút <strong>Vượt tốc độ</strong> / <strong>Dừng bất chợt</strong> — sự kiện sẽ tự động ghi vào đây ngay lập tức!
            </div>
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {filteredLogs.map((ev) => {
                const meta = EVENT_TYPE_META[ev.type];
                return (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold',
                            meta.badgeClass
                          )}
                        >
                          {meta.label}
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {ev.busPlate} ({ev.busCode})
                        </span>
                        <span className="text-slate-500">• TX. {ev.driverName}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          • {new Date(ev.occurredAt).toLocaleString('vi-VN')}
                        </span>
                        {ev.zoneName && (
                          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                            Vùng Admin: {ev.zoneName}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 flex items-center gap-1 font-bold text-slate-800">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>{ev.address || ev.roadName}</span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {ev.type === 'overspeed' &&
                          `Tốc độ ghi nhận: ${ev.speedKmh} km/h / Giới hạn ${ev.speedLimitKmh} km/h (vượt +${ev.excessKmh} km/h)`}
                        {ev.type === 'unexpected_stop' &&
                          `Dừng bất chợt ${ev.dwellDurationSec ?? 60} giây ngoài trạm quy định (tốc độ 0 km/h)`}
                        {ev.type === 'off_route' &&
                          `Lệch hành lang tuyến +${ev.deviationMeters ?? 0}m (tốc độ ${ev.speedKmh} km/h)`}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          askAiAssistantPrompt(
                            `Phân tích sự kiện an toàn "${meta.label}" của xe ${ev.busPlate} (TX. ${ev.driverName}) lúc ${new Date(ev.occurredAt).toLocaleString('vi-VN')} tại "${ev.address || ev.roadName}" (${ev.speedKmh}/${ev.speedLimitKmh} km/h). Đề xuất biện pháp nhắc nhở và phòng ngừa phù hợp cho quản trị viên.`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-bold text-amber-400 hover:bg-slate-800"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Hỏi AI</span>
                      </button>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${ev.lat},${ev.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Map</span>
                      </a>
                      <button
                        type="button"
                        aria-label="Xóa dòng nhật ký"
                        onClick={() => void safetyService.deleteLog(ev.id)}
                        className="rounded-lg border border-slate-200 bg-white p-1 text-slate-400 hover:border-rose-200 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
