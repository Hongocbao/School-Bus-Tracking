'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gauge,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Route as RouteIcon,
  Terminal,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { useIncrementalRoadTrail } from '@/hooks/useIncrementalRoadTrail';
import { BusMap } from '@/components/map/BusMap';
import { QuickCallButton } from '@/components/call/QuickCallButton';
import {
  BUS_STATUS_META,
  cn,
  formatRelativeMinutes,
  formatTime,
  INCIDENT_SEVERITY_META,
  INCIDENT_TYPE_META,
} from '@/lib/utils';
import {
  calculateEtaToStop,
  evaluateConnectionHealth,
  evaluateRouteDeviation,
  liveGpsService,
  SimulationSpeed,
  toLiveBusCode,
} from '@/services';
import {
  Bus,
  BusSimAnomalyMode,
  ConnectionHealthResult,
  GpsTrailPoint,
  LiveGpsPayload,
  RouteDeviationResult,
} from '@/types';

interface BusMonitorTelemetry {
  bus: Bus;
  busCode: string;
  livePayload: LiveGpsPayload | null;
  connection: ConnectionHealthResult;
  isConnectionLostAlert: boolean;
  isOffRouteAlert: boolean;
  deviation: RouteDeviationResult;
  nextStopName: string;
  etaText: string;
  etaMinutes: number | null;
  lastTimestampMs: number | null;
}

function formatClockSeconds(ms: number | null): string {
  if (!ms || ms <= 0) return '--:--:--';
  return new Date(ms).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function AdminLiveMonitor() {
  const {
    snapshot,
    simRunning,
    simSpeed,
    busSimModes,
    telemetryLogs,
    toggleSimulation,
    setSimSpeed,
    setBusSimMode,
    clearTelemetryLogs,
    reportIncident,
    resolveIncident,
  } = useTracking();

  const [selectedBusId, setSelectedBusId] = useState<string | null>(
    snapshot.buses[0]?.id ?? null
  );
  const [followBus, setFollowBus] = useState(false);
  const [liveByBusId, setLiveByBusId] = useState<
    Record<string, LiveGpsPayload | null>
  >({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showTelemetryLog, setShowTelemetryLog] = useState(false);
  const [loggingAlertBusId, setLoggingAlertBusId] = useState<string | null>(
    null
  );

  // Tự chọn xe đầu tiên nếu danh sách thay đổi
  useEffect(() => {
    if (
      snapshot.buses.length > 0 &&
      (!selectedBusId || !snapshot.buses.some((b) => b.id === selectedBusId))
    ) {
      setSelectedBusId(snapshot.buses[0].id);
    }
  }, [snapshot.buses, selectedBusId]);

  // Đồng hồ từng giây để tính chính xác thời gian trễ / cảnh báo mất kết nối GPS
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Lắng nghe gói GPS trực tiếp cho toàn bộ đội xe (Firebase RTDB + Simulator + Phone GPS)
  const busSubscriptionKey = useMemo(
    () => snapshot.buses.map((b) => b.id).join('|'),
    [snapshot.buses]
  );

  useEffect(() => {
    if (snapshot.buses.length === 0) return;
    const unsubs = snapshot.buses.map((b) => {
      const code = toLiveBusCode(b.id);
      return liveGpsService.subscribeLive(code, (payload) => {
        setLiveByBusId((prev) => ({ ...prev, [b.id]: payload }));
      });
    });
    return () => {
      unsubs.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busSubscriptionKey]);

  // Tổng hợp dữ liệu giám sát theo thời gian thực cho từng xe: vị trí gần nhất, ETA, kết nối & lệch tuyến
  const monitoredFleet: BusMonitorTelemetry[] = useMemo(() => {
    return snapshot.buses.map((storeBus) => {
      const busCode = toLiveBusCode(storeBus.id);
      const livePayload = liveByBusId[storeBus.id] ?? null;
      const simMode: BusSimAnomalyMode = busSimModes[storeBus.id] ?? 'normal';
      const route =
        snapshot.routes.find((r) => r.id === storeBus.routeId) ?? null;
      const stops = snapshot.stops
        .filter((s) => s.routeId === storeBus.routeId)
        .sort((a, b) => a.orderIndex - b.orderIndex);

      const storeUpdatedMs = storeBus.lastUpdatedAt
        ? new Date(storeBus.lastUpdatedAt).getTime()
        : 0;
      const liveUpdatedMs = livePayload?.updatedAt ?? 0;
      // Ưu tiên nguồn mới hơn (trừ trường hợp vừa giả lập mất kết nối)
      const useLive =
        livePayload !== null &&
        (simMode === 'disconnected' ||
          liveUpdatedMs >= storeUpdatedMs - 1500);

      const mergedBus: Bus = useLive
        ? {
            ...storeBus,
            currentLat: livePayload.lat,
            currentLng: livePayload.lng,
            speedKmh: livePayload.speedKmh,
            heading: livePayload.heading,
            status:
              livePayload.status === 'offline'
                ? 'delayed'
                : livePayload.status === 'running'
                  ? storeBus.status === 'delayed'
                    ? 'delayed'
                    : 'running'
                  : storeBus.status,
            lastUpdatedAt: new Date(livePayload.updatedAt).toISOString(),
          }
        : storeBus;

      const lastTimestampMs =
        useLive && liveUpdatedMs > 0
          ? liveUpdatedMs
          : Number.isFinite(storeUpdatedMs) && storeUpdatedMs > 0
            ? storeUpdatedMs
            : null;

      const effectiveStatus =
        simMode === 'disconnected'
          ? 'offline'
          : useLive
            ? livePayload.status
            : mergedBus.tripStatus === 'completed'
              ? 'completed'
              : mergedBus.tripStatus === 'in_progress'
                ? 'running'
                : 'stopped';

      const rawConnection = evaluateConnectionHealth(
        lastTimestampMs,
        nowMs,
        effectiveStatus
      );

      // Nếu xe đã dừng/không truyền GPS quá 45 phút từ ca trước (không phải đang bấm mô phỏng mất sóng),
      // tự coi là "Đã kết ca / Chờ khởi hành" thay vì treo cảnh báo đỏ "Mất GPS" mãi trên bảng điều khiển!
      const isStaleFromOldShift =
        simMode !== 'disconnected' &&
        rawConnection.secondsAgo !== null &&
        rawConnection.secondsAgo > 45 * 60;

      const connection: ConnectionHealthResult = isStaleFromOldShift
        ? {
            state: 'waiting',
            secondsAgo: rawConnection.secondsAgo,
            isLost: false,
            label: 'Đã kết ca / Chờ khởi hành',
            lastUpdatedMs: rawConnection.lastUpdatedMs,
          }
        : rawConnection;

      // Chỉ bật cảnh báo mất kết nối khi xe đang chạy trong ca (hoặc đang mô phỏng mất sóng)
      const isConnectionLostAlert =
        simMode === 'disconnected' ||
        (!isStaleFromOldShift &&
          connection.isLost &&
          (mergedBus.tripStatus === 'in_progress' ||
            (livePayload !== null && livePayload.status !== 'completed')));

      const displayBus: Bus = isStaleFromOldShift
        ? {
            ...mergedBus,
            status: mergedBus.status === 'maintenance' ? 'maintenance' : 'idle',
            tripStatus: 'not_started',
            speedKmh: 0,
          }
        : mergedBus;

      const deviation = evaluateRouteDeviation(
        { lat: displayBus.currentLat, lng: displayBus.currentLng },
        route,
        stops
      );

      // Chỉ bật cảnh báo lệch tuyến khi xe thực sự đang trong ca chạy (hoặc đang mô phỏng lệch tuyến)
      const isActiveShift =
        displayBus.status === 'running' ||
        displayBus.status === 'delayed' ||
        simMode === 'off_route';
      const isOffRouteAlert = isActiveShift && deviation.isOffRoute;

      const nextStop =
        stops[displayBus.currentStopIndex] ?? stops[stops.length - 1];
      const eta = calculateEtaToStop(
        displayBus,
        route ?? undefined,
        stops,
        nextStop
      );

      return {
        bus: displayBus,
        busCode,
        livePayload,
        connection,
        isConnectionLostAlert,
        isOffRouteAlert,
        deviation,
        nextStopName: nextStop?.name ?? 'Chưa có trạm',
        etaText: eta.statusLabel,
        etaMinutes: eta.arrived ? 0 : eta.passed ? null : eta.etaMinutes,
        lastTimestampMs,
      };
    });
  }, [
    snapshot.buses,
    snapshot.routes,
    snapshot.stops,
    liveByBusId,
    busSimModes,
    nowMs,
  ]);

  const mergedBuses = useMemo(
    () => monitoredFleet.map((m) => m.bus),
    [monitoredFleet]
  );

  const offRouteAlerts = useMemo(
    () => monitoredFleet.filter((m) => m.isOffRouteAlert),
    [monitoredFleet]
  );

  const connectionLostAlerts = useMemo(
    () => monitoredFleet.filter((m) => m.isConnectionLostAlert),
    [monitoredFleet]
  );

  const offRouteBusIds = useMemo(
    () => offRouteAlerts.map((m) => m.bus.id),
    [offRouteAlerts]
  );

  const offlineBusIds = useMemo(
    () => connectionLostAlerts.map((m) => m.bus.id),
    [connectionLostAlerts]
  );

  const deviationLines = useMemo(
    () =>
      offRouteAlerts
        .filter((m) => m.deviation.nearestPointOnRoute !== null)
        .map((m) => ({
          busId: m.bus.id,
          from: { lat: m.bus.currentLat, lng: m.bus.currentLng },
          to: m.deviation.nearestPointOnRoute!,
          meters: m.deviation.deviationMeters,
        })),
    [offRouteAlerts]
  );

  const stats = useMemo(() => {
    const runningBuses = mergedBuses.filter(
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
      totalBuses: mergedBuses.length,
      boardedStudents,
      droppedOffStudents,
      totalStudents: snapshot.students.length,
      totalStops: snapshot.stops.length,
      openIncidents,
      liveAnomalyCount: offRouteAlerts.length + connectionLostAlerts.length,
    };
  }, [
    mergedBuses,
    snapshot.students,
    snapshot.stops.length,
    snapshot.incidents,
    offRouteAlerts.length,
    connectionLostAlerts.length,
  ]);

  const selectedMonitor =
    monitoredFleet.find((m) => m.bus.id === selectedBusId) ??
    monitoredFleet[0] ??
    null;
  const selectedBus = selectedMonitor?.bus ?? null;
  const selectedBusCode = selectedMonitor?.busCode ?? null;
  const selectedTripId = selectedMonitor?.livePayload?.tripId ?? null;
  const [selectedRawTrail, setSelectedRawTrail] = useState<GpsTrailPoint[]>([]);

  useEffect(() => {
    if (!selectedBusCode || !selectedTripId) {
      setSelectedRawTrail([]);
      return;
    }
    const unsub = liveGpsService.subscribeHistory(
      selectedBusCode,
      selectedTripId,
      (pts) => setSelectedRawTrail(pts)
    );
    return () => unsub();
  }, [selectedBusCode, selectedTripId]);

  const { roadTrail: selectedRoadTrail } = useIncrementalRoadTrail(
    selectedRawTrail,
    Boolean(selectedBusCode)
  );
  const selectedRoute = snapshot.routes.find(
    (r) => r.id === selectedBus?.routeId
  );
  const selectedBusStudents = useMemo(
    () =>
      snapshot.students.filter((s) => s.routeId === selectedBus?.routeId),
    [snapshot.students, selectedBus?.routeId]
  );

  const openIncidents = snapshot.incidents.filter((i) => i.status === 'open');
  const activeSimTargetBus = selectedBus ?? snapshot.buses[0] ?? null;
  const activeSimMode: BusSimAnomalyMode = activeSimTargetBus
    ? busSimModes[activeSimTargetBus.id] ?? 'normal'
    : 'normal';

  const handleLogAnomalyIncident = async (
    item: BusMonitorTelemetry,
    kind: 'off_route' | 'signal_lost'
  ) => {
    setLoggingAlertBusId(`${item.bus.id}-${kind}`);
    try {
      const route = snapshot.routes.find((r) => r.id === item.bus.routeId);
      if (kind === 'off_route') {
        await reportIncident({
          busId: item.bus.id,
          type: 'off_route',
          severity: 'critical',
          title: `Cảnh báo xe ${item.bus.plateNumber} lệch tuyến +${item.deviation.deviationMeters}m`,
          description: `Server giám sát phát hiện xe ${item.busCode} (${item.bus.plateNumber}) đang cách hành lang tuyến ${
            route?.code ?? ''
          } khoảng ${item.deviation.deviationMeters}m (ngưỡng cho phép ${
            item.deviation.thresholdMeters
          }m) tại tọa độ ${item.bus.currentLat.toFixed(5)}, ${item.bus.currentLng.toFixed(5)}.`,
          locationName: `Lệch tuyến ${route?.code ?? ''} (+${item.deviation.deviationMeters}m)`,
        });
      } else {
        await reportIncident({
          busId: item.bus.id,
          type: 'signal_lost',
          severity: 'critical',
          title: `Cảnh báo mất kết nối GPS xe ${item.bus.plateNumber}`,
          description: `Không nhận được gói tọa độ mới từ xe ${item.busCode} trong ${
            item.connection.secondsAgo ?? 30
          } giây. Vị trí gần nhất ghi nhận lúc ${formatClockSeconds(
            item.lastTimestampMs
          )} tại (${item.bus.currentLat.toFixed(5)}, ${item.bus.currentLng.toFixed(5)}).`,
          locationName: `Vị trí cuối: ${item.bus.currentLat.toFixed(4)}, ${item.bus.currentLng.toFixed(4)}`,
        });
      }
    } finally {
      setLoggingAlertBusId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* BANNER CẢNH BÁO TỰ ĐỘNG TỪ SERVER: LỆCH TUYẾN & MẤT KẾT NỐI */}
      {offRouteAlerts.length > 0 && (
        <div
          role="alert"
          data-alert-banner="true"
          className="space-y-2.5 rounded-2xl border-2 border-orange-400 bg-gradient-to-r from-orange-600 to-rose-600 p-4 text-white shadow-md"
        >
          {offRouteAlerts.map((item) => {
            const route = snapshot.routes.find((r) => r.id === item.bus.routeId);
            const isSimOffRoute = busSimModes[item.bus.id] === 'off_route';
            return (
              <div
                key={`offroute-${item.bus.id}`}
                className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
                    <RouteIcon className="h-5 w-5 animate-pulse" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold uppercase tracking-wide">
                        Cảnh báo lệch tuyến • {item.bus.plateNumber} ({item.busCode})
                      </span>
                      <span className="rounded-full bg-black/30 px-2.5 py-0.5 font-mono text-xs font-extrabold text-amber-200">
                        Lệch +{item.deviation.deviationMeters}m / ngưỡng{' '}
                        {item.deviation.thresholdMeters}m
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-orange-50">
                      Xe đang đi ra ngoài hành lang{' '}
                      <strong>{route?.name ?? 'tuyến quy định'}</strong>. Vị trí
                      gần nhất:{' '}
                      <span className="font-mono font-bold text-white">
                        {item.bus.currentLat.toFixed(5)},{' '}
                        {item.bus.currentLng.toFixed(5)}
                      </span>{' '}
                      lúc {formatClockSeconds(item.lastTimestampMs)}.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBusId(item.bus.id);
                      setFollowBus(true);
                    }}
                    className="rounded-xl bg-white/20 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-white/30"
                  >
                    Xem trên bản đồ
                  </button>
                  <button
                    type="button"
                    disabled={loggingAlertBusId === `${item.bus.id}-off_route`}
                    onClick={() => void handleLogAnomalyIncident(item, 'off_route')}
                    className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60"
                  >
                    Ghi nhận sự cố
                  </button>
                  {isSimOffRoute && (
                    <button
                      type="button"
                      onClick={() => setBusSimMode(item.bus.id, 'normal')}
                      className="inline-flex items-center gap-1 rounded-xl bg-slate-950/80 px-3 py-1.5 text-xs font-bold text-amber-300 transition hover:bg-slate-950"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Đưa về đúng tuyến</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {connectionLostAlerts.length > 0 && (
        <div
          role="alert"
          data-alert-banner="true"
          className="space-y-2.5 rounded-2xl border-2 border-rose-400 bg-rose-700 p-4 text-white shadow-md"
        >
          {connectionLostAlerts.map((item) => {
            const isSimOffline = busSimModes[item.bus.id] === 'disconnected';
            return (
              <div
                key={`offline-${item.bus.id}`}
                className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
                    <WifiOff className="h-5 w-5 animate-pulse" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold uppercase tracking-wide">
                        Cảnh báo mất kết nối GPS • {item.bus.plateNumber} ({item.busCode})
                      </span>
                      <span className="rounded-full bg-rose-950/70 px-2.5 py-0.5 font-mono text-xs font-extrabold text-rose-100">
                        OFFLINE • {item.connection.secondsAgo ?? 30}s
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-rose-100">
                      Không nhận được tín hiệu GPS từ thiết bị trên xe. Vị trí
                      gần nhất lúc{' '}
                      <strong className="font-mono text-white">
                        {formatClockSeconds(item.lastTimestampMs)}
                      </strong>{' '}
                      tại{' '}
                      <span className="font-mono font-bold text-white">
                        {item.bus.currentLat.toFixed(5)},{' '}
                        {item.bus.currentLng.toFixed(5)}
                      </span>
                      .
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={loggingAlertBusId === `${item.bus.id}-signal_lost`}
                    onClick={() =>
                      void handleLogAnomalyIncident(item, 'signal_lost')
                    }
                    className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60"
                  >
                    Ghi nhận sự cố
                  </button>
                  {isSimOffline && (
                    <button
                      type="button"
                      onClick={() => setBusSimMode(item.bus.id, 'normal')}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 transition hover:bg-emerald-400"
                    >
                      <Wifi className="h-3.5 w-3.5" />
                      <span>Khôi phục kết nối</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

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
              Tuyến &amp; Trạm dừng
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
            Tự động kiểm tra lệch tuyến (ngưỡng 160m) &amp; tính ETA
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Cảnh báo &amp; Sự cố
            </span>
            <div
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-xl',
                stats.openIncidents > 0 || stats.liveAnomalyCount > 0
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
                stats.openIncidents > 0 || stats.liveAnomalyCount > 0
                  ? 'text-rose-600'
                  : 'text-slate-900'
              )}
            >
              {stats.openIncidents + stats.liveAnomalyCount}
            </span>
            <span className="text-sm font-medium text-slate-500">
              ({stats.liveAnomalyCount} GPS • {stats.openIncidents} sự cố)
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            Lệch tuyến: {offRouteAlerts.length} • Mất kết nối:{' '}
            {connectionLostAlerts.length}
          </p>
        </div>
      </div>

      {/* Client Mô phỏng Thiết bị GPS trên xe → Server Telemetry */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                simRunning
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-amber-500/20 text-amber-400'
              )}
            >
              <Radio className={cn('h-5 w-5', simRunning && 'animate-pulse')} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Client mô phỏng thiết bị GPS trên xe → Server (/api/gps/telemetry)
              </h2>
              <p className="text-xs text-slate-300">
                Gửi tọa độ &amp; thời gian thực về server để hiển thị tuyến đường, tính ETA và kiểm thử cảnh báo lệch tuyến / mất kết nối.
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

        {/* Hàng 2: Kịch bản thử nghiệm Lệch tuyến / Mất kết nối cho xe đang chọn + Nhật ký gói tin */}
        {activeSimTargetBus && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/60 px-5 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-400">
                Kịch bản kiểm thử thiết bị:
              </span>
              <select
                value={activeSimTargetBus.id}
                onChange={(e) => setSelectedBusId(e.target.value)}
                aria-label="Chọn xe để mô phỏng tình huống GPS"
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-white outline-none focus:border-amber-400"
              >
                {snapshot.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {toLiveBusCode(b.id)} • {b.plateNumber}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBusSimMode(activeSimTargetBus.id, 'normal')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-bold transition',
                    activeSimMode === 'normal'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  )}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Đúng tuyến</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBusSimMode(activeSimTargetBus.id, 'off_route', {
                      autoStartIfIdle: false,
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-bold transition',
                    activeSimMode === 'off_route'
                      ? 'bg-orange-500 text-white ring-2 ring-orange-300/60'
                      : 'border border-orange-500/40 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25'
                  )}
                >
                  <RouteIcon className="h-3.5 w-3.5" />
                  <span>Mô phỏng Lệch tuyến</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBusSimMode(activeSimTargetBus.id, 'disconnected')
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-bold transition',
                    activeSimMode === 'disconnected'
                      ? 'bg-rose-600 text-white ring-2 ring-rose-300/60'
                      : 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                  )}
                >
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>Mô phỏng Mất kết nối</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBusSimMode(activeSimTargetBus.id, 'overspeed', {
                      autoStartIfIdle: true,
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-bold transition',
                    activeSimMode === 'overspeed'
                      ? 'bg-rose-600 text-white ring-2 ring-rose-300/60'
                      : 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                  )}
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span>Vượt tốc độ</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBusSimMode(activeSimTargetBus.id, 'unexpected_stop', {
                      autoStartIfIdle: true,
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-bold transition',
                    activeSimMode === 'unexpected_stop'
                      ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-200/70'
                      : 'border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  )}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Dừng bất chợt</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowTelemetryLog((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-bold transition',
                showTelemetryLog
                  ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              )}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Nhật ký gói tin Server ({telemetryLogs.length})</span>
            </button>
          </div>
        )}

        {/* Khung nhật ký gói tin Client -> Server (/api/gps/telemetry) */}
        {showTelemetryLog && (
          <div className="border-t border-slate-800 bg-slate-950 px-5 py-3 text-xs">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-emerald-400">
                <Activity className="h-3.5 w-3.5" />
                POST /api/gps/telemetry — Gói tọa độ &amp; thời gian Client gửi về Server
              </span>
              {telemetryLogs.length > 0 && (
                <button
                  type="button"
                  onClick={clearTelemetryLogs}
                  className="text-[11px] font-semibold text-slate-400 hover:text-white"
                >
                  Xóa log
                </button>
              )}
            </div>
            {telemetryLogs.length === 0 ? (
              <p className="py-2 font-mono text-[11px] text-slate-400">
                Chưa có gói tin nào. Hãy bấm &ldquo;Mô phỏng xe chạy&rdquo; hoặc chọn một kịch bản thử nghiệm để xem gói tin GPS truyền lên Server.
              </p>
            ) : (
              <div className="max-h-44 space-y-1 overflow-y-auto font-mono text-[11px]">
                {telemetryLogs.slice(0, 10).map((pkt) => (
                  <div
                    key={pkt.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-slate-200"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-400">
                        {formatClockSeconds(pkt.timestamp)}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-bold text-amber-300">
                        {pkt.busCode}
                      </span>
                      <span>
                        ({pkt.lat.toFixed(5)}, {pkt.lng.toFixed(5)})
                      </span>
                      <span className="text-sky-300">{pkt.speedKmh} km/h</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {pkt.mode === 'disconnected' ? (
                        <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-bold text-rose-300">
                          OFFLINE • Mất kết nối
                        </span>
                      ) : (
                        <>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-bold',
                              pkt.serverOk
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-rose-500/20 text-rose-300'
                            )}
                          >
                            {pkt.serverOk
                              ? `HTTP ${pkt.httpStatus ?? 200} (${pkt.serverLatencyMs ?? 0}ms)`
                              : 'HTTP ERR'}
                          </span>
                          {pkt.isOffRoute ? (
                            <span className="rounded bg-orange-500/25 px-1.5 py-0.5 font-bold text-orange-300">
                              LỆCH +{pkt.deviationMeters ?? 0}m
                            </span>
                          ) : (
                            <span className="text-emerald-400">
                              Bám tuyến ({pkt.deviationMeters ?? 0}m)
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Grid: Bản đồ + Danh sách xe trực tiếp */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <BusMap
            buses={mergedBuses}
            routes={snapshot.routes}
            stops={snapshot.stops}
            students={snapshot.students}
            incidents={snapshot.incidents}
            selectedBusId={selectedBusId}
            trailPoints={selectedRoadTrail}
            followSelectedBus={followBus}
            offRouteBusIds={offRouteBusIds}
            offlineBusIds={offlineBusIds}
            deviationLines={deviationLines}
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
                Đội xe trực tuyến ({monitoredFleet.length})
              </h3>
              <span className="text-xs text-slate-500">
                Chọn xe để xem chi tiết
              </span>
            </div>

            <div className="space-y-2.5">
              {monitoredFleet.map((item) => {
                const {
                  bus,
                  busCode,
                  deviation,
                  isConnectionLostAlert,
                  isOffRouteAlert,
                } = item;
                const status = BUS_STATUS_META[bus.status];
                const route = snapshot.routes.find((r) => r.id === bus.routeId);
                const onboard = snapshot.students.filter(
                  (s) =>
                    s.routeId === bus.routeId &&
                    s.attendanceStatus === 'boarded'
                ).length;
                const active = bus.id === selectedBus?.id;
                const isRunningShift =
                  bus.status === 'running' || bus.status === 'delayed';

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
                      isConnectionLostAlert
                        ? 'border-rose-300 bg-rose-50/70'
                        : isOffRouteAlert
                          ? 'border-orange-300 bg-orange-50/70'
                          : active
                            ? 'border-amber-400 bg-amber-50/50 ring-2 ring-amber-200/70'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: route?.color ?? '#64748B' }}
                        />
                        <span className="font-mono text-sm font-extrabold text-slate-900">
                          {bus.plateNumber}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                          {busCode}
                        </span>
                      </div>
                      {isConnectionLostAlert ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10.5px] font-extrabold text-white">
                          <WifiOff className="h-3 w-3" />
                          Mất GPS
                        </span>
                      ) : isOffRouteAlert ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-orange-600 px-2 py-0.5 text-[10.5px] font-extrabold text-white">
                          <AlertTriangle className="h-3 w-3" />
                          Lệch +{deviation.deviationMeters}m
                        </span>
                      ) : (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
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
                      )}
                    </div>

                    <p className="mt-1 truncate text-xs font-medium text-slate-600">
                      {route?.name ?? 'Chưa phân tuyến'}
                    </p>

                    <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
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
                      {isRunningShift ? (
                        <span className="font-mono text-[11px] font-bold text-blue-700">
                          {item.etaMinutes !== null
                            ? `ETA ~${item.etaMinutes}p`
                            : `${Math.round(bus.routeProgress * 100)}%`}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-400">
                          Chưa xuất bến
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Chi tiết xe đang chọn */}
          {selectedMonitor && selectedBus && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Thông tin giám sát xe • {selectedMonitor.busCode}
                  </span>
                  <h4 className="mt-0.5 text-base font-bold text-slate-900">
                    {selectedBus.name}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Tài xế:{' '}
                    <strong className="text-slate-800">
                      {selectedBus.driverName}
                    </strong>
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Trạng thái kết nối</span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold',
                      selectedMonitor.isConnectionLostAlert
                        ? 'bg-rose-100 text-rose-700'
                        : selectedMonitor.connection.state === 'weak'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-700'
                    )}
                  >
                    {selectedMonitor.isConnectionLostAlert ? (
                      <WifiOff className="h-3 w-3" />
                    ) : (
                      <Wifi className="h-3 w-3" />
                    )}
                    {selectedMonitor.isConnectionLostAlert
                      ? selectedMonitor.connection.label
                      : selectedMonitor.connection.state === 'online'
                        ? selectedMonitor.connection.label
                        : 'Sẵn sàng giám sát'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Bám tuyến quy định</span>
                  {selectedBus.status !== 'running' &&
                  selectedBus.status !== 'delayed' &&
                  !selectedMonitor.isOffRouteAlert ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                      Chờ xuất bến
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                        selectedMonitor.isOffRouteAlert
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-emerald-50 text-emerald-700'
                      )}
                    >
                      {selectedMonitor.isOffRouteAlert
                        ? `LỆCH +${selectedMonitor.deviation.deviationMeters}m`
                        : `Đúng tuyến (±${selectedMonitor.deviation.deviationMeters}m)`}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Tuyến phụ trách</span>
                  <span className="font-semibold text-slate-800">
                    {selectedRoute?.code ?? '--'} • {selectedRoute?.startTime} -{' '}
                    {selectedRoute?.endTime}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Trạm kế tiếp &amp; ETA</span>
                  <span className="flex items-center gap-1 text-right font-semibold text-slate-900">
                    <Navigation className="h-3 w-3 text-blue-600" />
                    <span className="truncate max-w-[165px]">
                      {selectedMonitor.nextStopName}
                    </span>
                    {selectedBus.status === 'running' ||
                    selectedBus.status === 'delayed' ? (
                      selectedMonitor.etaMinutes !== null && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold text-blue-700">
                          ~{selectedMonitor.etaMinutes}p
                        </span>
                      )
                    ) : (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-500">
                        Chưa xuất bến
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Vị trí gần nhất</span>
                  <span className="font-mono text-[11px] text-slate-700">
                    {selectedBus.currentLat.toFixed(5)},{' '}
                    {selectedBus.currentLng.toFixed(5)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Cập nhật gần nhất</span>
                  <span className="flex items-center gap-1 font-mono text-[11px] text-slate-700">
                    <Clock className="h-3 w-3 text-slate-400" />
                    {formatClockSeconds(selectedMonitor.lastTimestampMs)} (
                    {formatTime(selectedBus.lastUpdatedAt)})
                  </span>
                </div>
              </div>

              <div className="mt-3 flex justify-end">
                <Link
                  href={`/track?bus=${encodeURIComponent(selectedMonitor.busCode)}`}
                  className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"
                >
                  <span>Mở màn hình theo dõi chi tiết ({selectedMonitor.busCode})</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>

              {/* Thanh tiến độ tuyến */}
              <div className="mt-3">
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
                      backgroundColor: selectedMonitor.isOffRouteAlert
                        ? '#EA580C'
                        : selectedRoute?.color ?? '#2563EB',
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
