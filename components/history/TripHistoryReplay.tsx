'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  Gauge,
  History,
  MapPin,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Route as RouteIcon,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  formatCompassDirection,
  getPolylineLengthKm,
  snapTrailToRoads,
  toLiveBusCode,
  tripHistoryService,
} from '@/services';
import {
  Bus,
  CompletedTripRecord,
  GpsTrailPoint,
  TripRecordSource,
} from '@/types';
import { cn, formatTime } from '@/lib/utils';

type PlaybackSpeed = 1 | 2 | 5 | 10;

interface TripHistoryReplayProps {
  /** Ẩn phần header lớn khi nhúng thành tab trong Admin/Parent/Driver */
  embedded?: boolean;
  /** Giới hạn rõ danh sách mã xe (ví dụ BUS-01); nếu bỏ trống sẽ tự suy ra theo RBAC */
  forceBusCodes?: string[];
}

const SOURCE_META: Record<
  TripRecordSource,
  { label: string; badgeClass: string }
> = {
  real_gps: {
    label: 'GPS thật ngoài đường',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  simulated: {
    label: 'Mô phỏng GPS',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  sample: {
    label: 'Chuyến mẫu',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-700',
  },
};

function formatDurationVietnamese(durationSec: number): string {
  const mins = Math.floor(durationSec / 60);
  const secs = durationSec % 60;
  if (mins <= 0) return `${secs} giây`;
  if (mins < 60) return `${mins} phút ${secs > 0 ? `${secs}s` : ''}`.trim();
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  return `${h}g ${remM}p`;
}

function formatDateTimeShort(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min} • ${dd}/${mm}`;
}

function formatClockWithSec(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function TripHistoryReplay({
  embedded = false,
  forceBusCodes,
}: TripHistoryReplayProps) {
  const { session } = useAuth();
  const {
    snapshot,
    tripRecords,
    deleteTripRecord,
    updateRouteWaypoints,
    pushToast,
  } = useTracking();

  // Xác định quyền xem xe theo RBAC nghiêm ngặt
  const allowedBusCodes = useMemo(() => {
    if (forceBusCodes && forceBusCodes.length > 0) {
      return forceBusCodes.map((c) => toLiveBusCode(c));
    }
    if (!session) return [];
    if (session.role === 'admin') {
      return snapshot.buses.map((b) => toLiveBusCode(b.id));
    }
    if (session.role === 'driver') {
      const assigned = snapshot.buses.filter((b) => b.id === session.busId);
      const list = assigned.length > 0 ? assigned : snapshot.buses.slice(0, 1);
      return list.map((b) => toLiveBusCode(b.id));
    }
    // Phụ huynh CHỈ xem được lịch sử chuyến của đúng xe đưa đón con mình
    const phoneDigits = session.parentPhone?.replace(/\D/g, '') ?? '';
    const myRouteIds = new Set(
      snapshot.students
        .filter(
          (s) =>
            Boolean(session.studentIds?.includes(s.id)) ||
            (Boolean(phoneDigits) &&
              s.parentPhone.replace(/\D/g, '') === phoneDigits)
        )
        .map((s) => s.routeId)
    );
    const assigned = snapshot.buses.filter(
      (b) => b.routeId && myRouteIds.has(b.routeId)
    );
    const list = assigned.length > 0 ? assigned : snapshot.buses.slice(0, 1);
    return list.map((b) => toLiveBusCode(b.id));
  }, [forceBusCodes, session, snapshot.buses, snapshot.students]);

  const canSelectAnyBus = session?.role === 'admin' && !forceBusCodes;
  const canDelete = session?.role === 'admin';

  const [busFilter, setBusFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TripRecordSource>('all');
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [deletingTrip, setDeletingTrip] = useState<CompletedTripRecord | null>(
    null
  );

  // Trạng thái phát lại (Playback) & Khớp đường phố thật (OSRM Road Snapping)
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(2);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [snapToRoadEnabled, setSnapToRoadEnabled] = useState(true);
  const [snappingRoad, setSnappingRoad] = useState(false);
  const [snappedPath, setSnappedPath] = useState<GpsTrailPoint[] | null>(null);
  const [snappedSource, setSnappedSource] = useState<
    'osrm_match' | 'osrm_route' | 'raw'
  >('raw');

  // Lọc danh sách chuyến theo đúng phân quyền
  const scopedTrips = useMemo(() => {
    const allowedSet = new Set(allowedBusCodes);
    return tripRecords.filter((t) => {
      if (allowedSet.size > 0 && !allowedSet.has(toLiveBusCode(t.busCode))) {
        return false;
      }
      if (
        canSelectAnyBus &&
        busFilter !== 'all' &&
        toLiveBusCode(t.busCode) !== busFilter
      ) {
        return false;
      }
      if (sourceFilter !== 'all' && t.source !== sourceFilter) {
        return false;
      }
      return true;
    });
  }, [tripRecords, allowedBusCodes, canSelectAnyBus, busFilter, sourceFilter]);

  // Tự chọn chuyến đầu tiên nếu chưa chọn hoặc chuyến đang chọn bị lọc mất
  useEffect(() => {
    if (
      scopedTrips.length > 0 &&
      !scopedTrips.some((t) => t.id === selectedTripId)
    ) {
      setSelectedTripId(scopedTrips[0].id);
      setCursorIndex(Math.max(0, scopedTrips[0].path.length - 1));
      setIsPlaying(false);
    }
  }, [scopedTrips, selectedTripId]);

  const selectedTrip =
    scopedTrips.find((t) => t.id === selectedTripId) ?? scopedTrips[0] ?? null;

  // Tự động khớp đường đi thực tế (kể cả khi tài xế đi tuyến khác so với Admin thiết kế) bám sát đường phố thật OSRM
  useEffect(() => {
    let cancelled = false;
    if (!selectedTrip || selectedTrip.path.length < 2) {
      setSnappedPath(null);
      setSnappedSource('raw');
      setSnappingRoad(false);
      return;
    }
    setSnappingRoad(true);
    void snapTrailToRoads(selectedTrip.path)
      .then((res) => {
        if (cancelled) return;
        setSnappedPath(res.points);
        setSnappedSource(res.source);
        setCursorIndex((prev) => {
          // Nếu đang ở cuối đường cũ thì giữ ở cuối đường mới
          if (prev >= selectedTrip.path.length - 1 || prev === 0) {
            return Math.max(0, res.points.length - 1);
          }
          return Math.min(prev, res.points.length - 1);
        });
      })
      .finally(() => {
        if (!cancelled) setSnappingRoad(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrip]);

  const activePath = useMemo(() => {
    if (!selectedTrip) return [];
    if (snapToRoadEnabled) {
      if (snappedPath && snappedPath.length >= 2) {
        return snappedPath;
      }
      // Trong khi đang chờ OSRM bám đường (~250ms), giữ điểm xuất phát thay vì chớp đường thẳng xuyên nhà
      if (snappingRoad && selectedTrip.path.length > 0) {
        return [selectedTrip.path[0]];
      }
    }
    return selectedTrip.path;
  }, [selectedTrip, snapToRoadEnabled, snappedPath, snappingRoad]);

  // Vòng lặp phát lại mượt mà dọc theo tọa độ bám đường phố thật
  useEffect(() => {
    if (!isPlaying || activePath.length < 2) return;
    const intervalMs = Math.max(60, Math.round(520 / playbackSpeed));
    const timer = setInterval(() => {
      setCursorIndex((prev) => {
        if (prev >= activePath.length - 1) {
          setIsPlaying(false);
          return activePath.length - 1;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPlaying, playbackSpeed, activePath.length]);

  const handleSelectTrip = (trip: CompletedTripRecord) => {
    setSelectedTripId(trip.id);
    setIsPlaying(false);
    setSnappedPath(null);
    setCursorIndex(Math.max(0, trip.path.length - 1));
  };

  const handleTogglePlay = () => {
    if (activePath.length < 2) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (cursorIndex >= activePath.length - 1) {
      setCursorIndex(0);
    }
    setIsPlaying(true);
  };

  const activePoint =
    activePath.length > 0
      ? activePath[Math.min(cursorIndex, activePath.length - 1)]
      : null;

  const partialPath = useMemo(() => {
    if (activePath.length === 0) return [];
    const endIdx = Math.min(cursorIndex + 1, activePath.length);
    return activePath.slice(0, Math.max(1, endIdx));
  }, [activePath, cursorIndex]);

  const distanceAtCursorKm = useMemo(
    () => getPolylineLengthKm(partialPath),
    [partialPath]
  );

  const selectedRoute = useMemo(
    () =>
      selectedTrip?.routeId
        ? snapshot.routes.find((r) => r.id === selectedTrip.routeId) ?? null
        : null,
    [snapshot.routes, selectedTrip?.routeId]
  );

  const selectedRouteStops = useMemo(() => {
    if (!selectedTrip?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === selectedTrip.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, selectedTrip?.routeId]);

  const playbackBus: Bus | null = useMemo(() => {
    if (!selectedTrip || !activePoint) return null;
    return {
      id: selectedTrip.busId,
      plateNumber: selectedTrip.busPlate,
      name: `${selectedTrip.busCode} (Phát lại)`,
      capacity: 16,
      driverName: selectedTrip.driverName,
      driverPhone: '',
      routeId: selectedTrip.routeId,
      status: isPlaying ? 'running' : 'idle',
      tripStatus: 'completed',
      currentLat: activePoint.lat,
      currentLng: activePoint.lng,
      speedKmh: activePoint.speedKmh,
      heading: activePoint.heading,
      currentStopIndex: 0,
      routeProgress:
        activePath.length > 1
          ? cursorIndex / (activePath.length - 1)
          : 1,
      tripStartedAt: new Date(selectedTrip.startedAt).toISOString(),
      lastUpdatedAt: new Date(activePoint.updatedAt).toISOString(),
    };
  }, [selectedTrip, activePoint, isPlaying, cursorIndex, activePath.length]);

  return (
    <div
      className={cn(
        'space-y-5',
        !embedded && 'mx-auto max-w-[1560px] px-4 py-6 sm:px-6'
      )}
    >
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-amber-400">
            <History className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
                Lịch sử hành trình & Phát lại tuyến xe
              </h1>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                {scopedTrips.length} chuyến đã lưu
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
              Xem lại chính xác cung đường xe buýt đã chạy, tốc độ đo theo thời
              gian thực, giờ qua từng trạm và tua phát lại trên bản đồ
              OpenStreetMap.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canSelectAnyBus && allowedBusCodes.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5" />
              Phạm vi xe của bạn: {allowedBusCodes.join(', ')}
            </span>
          )}
          <Link
            href={`/track?bus=${encodeURIComponent(
              selectedTrip?.busCode ?? allowedBusCodes[0] ?? 'BUS-01'
            )}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
          >
            <Radio className="h-3.5 w-3.5 text-amber-400" />
            <span>Theo dõi trực tiếp</span>
          </Link>
        </div>
      </div>

      {/* Bộ lọc nhanh */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          {canSelectAnyBus && (
            <select
              value={busFilter}
              onChange={(e) => setBusFilter(e.target.value)}
              aria-label="Lọc lịch sử theo xe buýt"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả xe buýt ({snapshot.buses.length})</option>
              {snapshot.buses.map((b) => {
                const code = toLiveBusCode(b.id);
                return (
                  <option key={b.id} value={code}>
                    {code} — {b.plateNumber} ({b.driverName})
                  </option>
                );
              })}
            </select>
          )}

          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs font-bold">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'real_gps', label: 'GPS thật' },
                { id: 'simulated', label: 'Mô phỏng' },
                { id: 'sample', label: 'Chuyến mẫu' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceFilter(tab.id)}
                className={cn(
                  'rounded-lg px-3 py-1.5 transition',
                  sourceFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs text-slate-500">
          Mỗi khi Tài xế bấm <strong>Kết thúc chuyến</strong> hoặc hoàn thành 1
          vòng tuyến, hành trình tự động lưu vào đây.
        </p>
      </div>

      {scopedTrips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <History className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-800">
            Chưa có chuyến đi nào khớp bộ lọc hiện tại
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Khi tài xế hoàn thành chuyến (GPS thật hoặc mô phỏng), tuyến đường đã
            đi sẽ tự động hiển thị để bạn xem lại và phát lại.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Cột trái: Danh sách các chuyến đã đi */}
          <div className="space-y-2.5 xl:col-span-4">
            {scopedTrips.map((trip) => {
              const active = selectedTrip?.id === trip.id;
              const srcMeta = SOURCE_META[trip.source];
              return (
                <div
                  key={trip.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectTrip(trip)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectTrip(trip);
                    }
                  }}
                  className={cn(
                    'cursor-pointer rounded-2xl border p-4 transition',
                    active
                      ? 'border-amber-400 bg-amber-50/50 ring-2 ring-amber-200/70'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded-lg px-2 py-0.5 font-mono text-xs font-extrabold text-white"
                        style={{ backgroundColor: trip.routeColor || '#0F172A' }}
                      >
                        {trip.busCode}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-800">
                        {trip.busPlate}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                        srcMeta.badgeClass
                      )}
                    >
                      {srcMeta.label}
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-1 text-sm font-bold text-slate-900">
                    {trip.routeName}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {formatDateTimeShort(trip.startedAt)} →{' '}
                      {formatTime(new Date(trip.endedAt).toISOString())}
                    </span>
                  </p>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-center text-[11px]">
                    <div>
                      <p className="text-slate-400">Quãng đường</p>
                      <p className="font-mono font-extrabold text-slate-900">
                        {trip.totalDistanceKm} km
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Tốc độ TB</p>
                      <p className="font-mono font-extrabold text-emerald-700">
                        {trip.avgSpeedKmh} km/h
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Thời lượng</p>
                      <p className="font-mono font-extrabold text-slate-800">
                        {formatDurationVietnamese(trip.durationSec)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span>TX. {trip.driverName}</span>
                    <span>{trip.pointsCount} điểm GPS</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cột phải: Bản đồ phát lại hành trình + Thống kê & Đối chiếu trạm */}
          {selectedTrip && (
            <div className="space-y-4 xl:col-span-8">
              {/* Thanh KPI chuyến đang xem */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <RouteIcon className="h-3.5 w-3.5 text-amber-600" />
                    Tổng quãng đường
                  </p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">
                    {selectedTrip.totalDistanceKm}{' '}
                    <span className="text-xs font-semibold text-slate-400">
                      km
                    </span>
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <Gauge className="h-3.5 w-3.5 text-emerald-600" />
                    Tốc độ TB / Tối đa
                  </p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700">
                    {selectedTrip.avgSpeedKmh}
                    <span className="text-xs font-semibold text-slate-400">
                      {' '}
                      / {selectedTrip.maxSpeedKmh} km/h
                    </span>
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <Clock className="h-3.5 w-3.5 text-blue-600" />
                    Thời lượng chuyến
                  </p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">
                    {formatDurationVietnamese(selectedTrip.durationSec)}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <Users className="h-3.5 w-3.5 text-violet-600" />
                    Học sinh tuyến
                  </p>
                  <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">
                    {selectedTrip.attendanceSummary.droppedOff}/
                    {selectedTrip.attendanceSummary.total}
                    <span className="ml-1 text-xs font-semibold text-slate-400">
                      đã trả
                    </span>
                  </p>
                </div>
              </div>

              {/* Bản đồ xem lại vệt đường đi */}
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
                  <div>
                    <p className="text-sm font-extrabold text-slate-900">
                      {selectedTrip.routeName} — {selectedTrip.busPlate}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Mã chuyến: <code className="font-mono">{selectedTrip.id}</code>{' '}
                      • Tài xế: {selectedTrip.driverName}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSnapToRoadEnabled((v) => !v);
                        setIsPlaying(false);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition',
                        snapToRoadEnabled
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      )}
                    >
                      <RouteIcon className="h-3.5 w-3.5" />
                      <span>
                        {snappingRoad
                          ? 'Đang khớp đường phố...'
                          : snapToRoadEnabled
                            ? snappedSource === 'raw'
                              ? 'Bám đường thật: Bật'
                              : 'Đã bám đường thật (OSRM)'
                            : 'Đang xem GPS thô'}
                      </span>
                    </button>

                    {canDelete &&
                      selectedTrip.routeId &&
                      activePath.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!selectedTrip.routeId) return;
                            void updateRouteWaypoints(
                              selectedTrip.routeId,
                              activePath.map((p) => ({
                                lat: p.lat,
                                lng: p.lng,
                              }))
                            );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                          <span>Dùng làm lộ trình mẫu tuyến</span>
                        </button>
                      )}

                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob(
                          [JSON.stringify(selectedTrip, null, 2)],
                          { type: 'application/json;charset=utf-8' }
                        );
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${selectedTrip.id}-sample.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        pushToast({
                          type: 'success',
                          title: 'Đã tải dữ liệu mẫu JSON của chuyến xe',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5 text-blue-600" />
                      <span>Xuất JSON mẫu</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        tripHistoryService.exportTripCsv(selectedTrip);
                        pushToast({
                          type: 'success',
                          title: 'Đã xuất file CSV hành trình chuyến xe',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Xuất CSV</span>
                    </button>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeletingTrip(selectedTrip)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Xóa</span>
                      </button>
                    )}
                  </div>
                </div>

                <BusMap
                  buses={playbackBus ? [playbackBus] : []}
                  routes={selectedRoute ? [selectedRoute] : []}
                  stops={selectedRouteStops}
                  selectedBusId={playbackBus?.id ?? null}
                  followSelectedBus={isPlaying}
                  trailPoints={partialPath}
                  heightClassName="h-[380px] sm:h-[440px]"
                />

                {/* Thanh điều khiển Phát lại hành trình (Playback Replay) */}
                <div className="mt-3 rounded-2xl bg-slate-900 p-4 text-white">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleTogglePlay}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="h-4 w-4" />
                            <span>Tạm dừng</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-4 w-4" />
                            <span>Phát lại hành trình</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setCursorIndex(0);
                        }}
                        title="Về điểm xuất phát"
                        aria-label="Về điểm xuất phát"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                      >
                        <RotateCcw className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Chọn tốc độ phát lại */}
                    <div className="flex items-center gap-1 rounded-xl bg-slate-800 p-1 text-xs font-bold">
                      <span className="px-2 text-[11px] text-slate-400">
                        Tốc độ tua:
                      </span>
                      {([1, 2, 5, 10] as PlaybackSpeed[]).map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => setPlaybackSpeed(spd)}
                          className={cn(
                            'rounded-lg px-2.5 py-1 transition',
                            playbackSpeed === spd
                              ? 'bg-amber-500 text-slate-950'
                              : 'text-slate-300 hover:bg-slate-700'
                          )}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Thanh trượt tua thời gian */}
                  <div className="mt-3.5">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, activePath.length - 1)}
                      value={Math.min(
                        cursorIndex,
                        Math.max(0, activePath.length - 1)
                      )}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setCursorIndex(Number(e.target.value));
                      }}
                      aria-label="Tua tiến độ hành trình chuyến xe"
                      className="h-2 w-full cursor-pointer accent-amber-400"
                    />
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      <div className="rounded-lg bg-slate-800/80 px-2.5 py-1.5">
                        <span className="block text-[10px] text-slate-400">
                          Thời điểm
                        </span>
                        <span className="font-mono font-bold text-white">
                          {activePoint
                            ? formatClockWithSec(activePoint.updatedAt)
                            : '--'}
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-800/80 px-2.5 py-1.5">
                        <span className="block text-[10px] text-slate-400">
                          Tốc độ lúc đó
                        </span>
                        <span className="font-mono font-bold text-amber-400">
                          {activePoint ? `${activePoint.speedKmh} km/h` : '--'}
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-800/80 px-2.5 py-1.5">
                        <span className="block text-[10px] text-slate-400">
                          Quãng đường đã đi
                        </span>
                        <span className="font-mono font-bold text-emerald-400">
                          {distanceAtCursorKm.toFixed(2)} /{' '}
                          {selectedTrip.totalDistanceKm} km
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-800/80 px-2.5 py-1.5">
                        <span className="block text-[10px] text-slate-400">
                          Hướng di chuyển
                        </span>
                        <span className="flex items-center gap-1 font-bold text-sky-300">
                          <Compass className="h-3 w-3" />
                          {activePoint
                            ? `${formatCompassDirection(activePoint.heading)} (${activePoint.heading}°)`
                            : '--'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bảng đối chiếu các trạm xe đã đi qua */}
              {selectedTrip.stopArrivals.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                    <MapPin className="h-4 w-4 text-amber-600" />
                    <span>
                      Chi tiết các trạm xe đã đi qua trong chuyến này
                    </span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Đối chiếu giờ dự kiến với thời điểm và tốc độ thực tế hệ
                    thống GPS ghi nhận khi xe đi qua mỗi trạm.
                  </p>

                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-[11px] font-bold uppercase text-slate-400">
                          <th className="py-2 pr-3">Trạm</th>
                          <th className="py-2 px-3">Giờ dự kiến</th>
                          <th className="py-2 px-3">Giờ thực tế qua trạm</th>
                          <th className="py-2 px-3">Tốc độ qua trạm</th>
                          <th className="py-2 pl-3 text-right">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedTrip.stopArrivals.map((st) => (
                          <tr key={st.stopId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3 font-bold text-slate-900">
                              <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-[10px] font-extrabold text-amber-400">
                                {st.orderIndex}
                              </span>
                              {st.stopName}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600">
                              {st.scheduledTime}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                              {st.arrivedAt
                                ? formatClockWithSec(st.arrivedAt)
                                : 'Chưa ghi nhận'}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-700">
                              {st.arrivedAt ? `${st.speedKmhAtPass} km/h` : '--'}
                            </td>
                            <td className="py-2.5 pl-3 text-right">
                              {st.arrivedAt ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-bold text-emerald-700">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Đã đi qua
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-500">
                                  Không qua ({st.distanceMeters}m)
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTrip)}
        onClose={() => setDeletingTrip(null)}
        onConfirm={() => {
          if (deletingTrip) void deleteTripRecord(deletingTrip.id);
        }}
        title="Xóa bản ghi lịch sử chuyến đi?"
        description={`Bản ghi hành trình "${deletingTrip?.routeName ?? ''}" (${deletingTrip?.busPlate ?? ''}) sẽ bị xóa vĩnh viễn khỏi hệ thống.`}
        confirmLabel="Xóa lịch sử"
      />
    </div>
  );
}
