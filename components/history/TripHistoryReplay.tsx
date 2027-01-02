'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  ExternalLink,
  Gauge,
  History,
  Link2,
  MapPin,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Search,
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
  askAiAssistantPrompt,
  detectTripDwellStops,
  fetchRoadSegmentInfo,
  findStitchableTripPairs,
  formatCompassDirection,
  getCachedRoadInfo,
  getPolylineLengthKm,
  SnappedTrailResult,
  snapTrailToRoads,
  toLiveBusCode,
  tripHistoryService,
} from '@/services';
import {
  Bus,
  CompletedTripRecord,
  GpsTrailPoint,
  RoadSegmentInfo,
  TripRecordSource,
} from '@/types';
import { cn, formatTime } from '@/lib/utils';

type PlaybackSpeed = 1 | 2 | 5 | 10;
type DateRangePreset = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'custom';

function toLocalDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDateBounds(
  yyyyMmDd: string,
  endOfDay: boolean
): number | null {
  if (!yyyyMmDd) return null;
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

function parseClockMinutes(hhmm: string): number | null {
  if (!hhmm) return null;
  const parts = hhmm.split(':').map(Number);
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  return parts[0] * 60 + parts[1];
}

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
    stitchTripRecords,
    deleteTripRecord,
    updateRouteWaypoints,
    pushToast,
  } = useTracking();

  // Luôn chủ động kéo lịch sử chuyến mới nhất từ Cloudflare Worker (/api/trips) khi mở trang
  useEffect(() => {
    void tripHistoryService.syncFromServerOnce();
  }, []);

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
    // Bảo mật tuyệt đối: nếu tuyến của con chưa gán xe, KHÔNG fallback sang xe tuyến khác!
    return assigned.map((b) => toLiveBusCode(b.id));
  }, [forceBusCodes, session, snapshot.buses, snapshot.students]);

  const canSelectAnyBus = session?.role === 'admin' && !forceBusCodes;
  const canDelete = session?.role === 'admin';
  const canStitch = session?.role === 'admin' || session?.role === 'driver';

  const [busFilter, setBusFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TripRecordSource>('all');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [timeFrom, setTimeFrom] = useState<string>('');
  const [timeTo, setTimeTo] = useState<string>('');
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [deletingTrip, setDeletingTrip] = useState<CompletedTripRecord | null>(
    null
  );
  const [stitchingBusy, setStitchingBusy] = useState(false);
  const [refreshingTrips, setRefreshingTrips] = useState(false);
  const [stitchSelectIds, setStitchSelectIds] = useState<string[]>([]);
  const [stitchSelectMode, setStitchSelectMode] = useState(false);

  // Trạng thái phát lại (Playback) & Khớp đường phố thật + Tự nối mất GPS (OSRM Gap-Bridging)
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(2);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [snapToRoadEnabled, setSnapToRoadEnabled] = useState(true);
  const [snappingRoad, setSnappingRoad] = useState(false);
  const [snappedResult, setSnappedResult] = useState<SnappedTrailResult | null>(
    null
  );
  // Tra cứu tên đường & tốc độ cho phép tại vị trí con trỏ phát lại và tại các điểm dừng bất chợt
  const [cursorRoadInfo, setCursorRoadInfo] = useState<RoadSegmentInfo | null>(
    null
  );
  const [loadingCursorRoad, setLoadingCursorRoad] = useState(false);
  const [stopRoadMap, setStopRoadMap] = useState<
    Record<string, RoadSegmentInfo>
  >({});
  const [loadingStopRoadId, setLoadingStopRoadId] = useState<string | null>(
    null
  );

  const applyDatePreset = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    const today = new Date();
    const todayStr = toLocalDateInputValue(today);
    if (preset === 'today') {
      setDateFrom(todayStr);
      setDateTo(todayStr);
      return;
    }
    if (preset === 'yesterday') {
      const yest = new Date(today);
      yest.setDate(today.getDate() - 1);
      const yestStr = toLocalDateInputValue(yest);
      setDateFrom(yestStr);
      setDateTo(yestStr);
      return;
    }
    if (preset === 'last_7d') {
      const start = new Date(today);
      start.setDate(today.getDate() - 6);
      setDateFrom(toLocalDateInputValue(start));
      setDateTo(todayStr);
      return;
    }
    if (preset === 'last_30d') {
      const start = new Date(today);
      start.setDate(today.getDate() - 29);
      setDateFrom(toLocalDateInputValue(start));
      setDateTo(todayStr);
    }
  };

  const resetAllFilters = () => {
    setBusFilter('all');
    setSourceFilter('all');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setTimeFrom('');
    setTimeTo('');
  };

  const hasActiveFilters =
    (canSelectAnyBus && busFilter !== 'all') ||
    sourceFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(timeFrom) ||
    Boolean(timeTo);

  const filterValidationError = useMemo(() => {
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return 'Ngày bắt đầu không thể lớn hơn ngày kết thúc.';
    }
    const tf = parseClockMinutes(timeFrom);
    const tt = parseClockMinutes(timeTo);
    if (tf !== null && tt !== null && tf > tt) {
      return 'Giờ bắt đầu không thể lớn hơn giờ kết thúc.';
    }
    return null;
  }, [dateFrom, dateTo, timeFrom, timeTo]);

  // Danh sách chuyến theo phạm vi phân quyền RBAC (chưa áp bộ lọc giao diện)
  const roleScopedTrips = useMemo(() => {
    if (session?.role === 'parent' && allowedBusCodes.length === 0) {
      return [];
    }
    const allowedSet = new Set(allowedBusCodes);
    return tripRecords.filter((t) => {
      if (allowedSet.size > 0 && !allowedSet.has(toLiveBusCode(t.busCode))) {
        return false;
      }
      return true;
    });
  }, [tripRecords, allowedBusCodes, session?.role]);

  // Lọc danh sách chuyến theo xe, nguồn dữ liệu và khoảng ngày/giờ
  const scopedTrips = useMemo(() => {
    if (filterValidationError) return [];
    const fromMs = parseLocalDateBounds(dateFrom, false);
    const toMs = parseLocalDateBounds(dateTo, true);
    const fromClockMin = parseClockMinutes(timeFrom);
    const toClockMin = parseClockMinutes(timeTo);

    return roleScopedTrips.filter((t) => {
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

      const tripStart = t.startedAt || t.endedAt;
      const tripEnd = Math.max(t.endedAt || tripStart, tripStart);

      if (fromMs !== null && tripEnd < fromMs) {
        return false;
      }
      if (toMs !== null && tripStart > toMs) {
        return false;
      }

      if (fromClockMin !== null || toClockMin !== null) {
        const sDate = new Date(tripStart);
        const eDate = new Date(tripEnd);
        const sMin = sDate.getHours() * 60 + sDate.getMinutes();
        const eMin = eDate.getHours() * 60 + eDate.getMinutes();
        const minClock = Math.min(sMin, eMin);
        const maxClock = Math.max(sMin, eMin);

        if (fromClockMin !== null && toClockMin !== null) {
          // Khớp khi chuyến có giao nhau với khung giờ [fromClockMin, toClockMin]
          if (maxClock < fromClockMin || minClock > toClockMin) return false;
        } else if (fromClockMin !== null) {
          if (maxClock < fromClockMin) return false;
        } else if (toClockMin !== null) {
          if (minClock > toClockMin) return false;
        }
      }

      return true;
    });
  }, [
    roleScopedTrips,
    filterValidationError,
    canSelectAnyBus,
    busFilter,
    sourceFilter,
    dateFrom,
    dateTo,
    timeFrom,
    timeTo,
  ]);

  // Tự động phát hiện các đoạn chuyến bị ngắt gần nhau để gợi ý gộp 1 chạm
  const stitchablePairs = useMemo(
    () => (canStitch ? findStitchableTripPairs(scopedTrips) : []),
    [canStitch, scopedTrips]
  );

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

  // Tự động khớp đường đi thực tế + tự động nối các khoảng hở mất GPS theo mặt đường phố thật OSRM
  useEffect(() => {
    let cancelled = false;
    if (!selectedTrip || selectedTrip.path.length < 2) {
      setSnappedResult(null);
      setSnappingRoad(false);
      return;
    }
    setSnappingRoad(true);
    void snapTrailToRoads(selectedTrip.path)
      .then((res) => {
        if (cancelled) return;
        setSnappedResult(res);
        setCursorIndex((prev) => {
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

  const snappedPath = snappedResult?.points ?? null;
  const snappedSource = snappedResult?.source ?? 'raw';

  // Tự động phát hiện mọi điểm dừng >= 30s trên chuyến đang xem (phân biệt Dừng tại trạm vs Dừng bất chợt giữa đường)
  const tripRouteStops = useMemo(() => {
    if (!selectedTrip?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === selectedTrip.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, selectedTrip?.routeId]);

  const detectedTripStops = useMemo(() => {
    if (!selectedTrip?.path?.length) return [];
    return detectTripDwellStops(selectedTrip.path, tripRouteStops, 30);
  }, [selectedTrip?.path, tripRouteStops]);

  // Tự động tra sẵn tên đường & giới hạn tốc độ cho tối đa 4 điểm dừng bất chợt đầu tiên của chuyến
  useEffect(() => {
    setCursorRoadInfo(null);
    if (!detectedTripStops.length) return;
    let cancelled = false;
    const targets = detectedTripStops
      .slice()
      .sort((a, b) =>
        a.kind === b.kind ? b.durationSec - a.durationSec : a.kind === 'unexpected_stop' ? -1 : 1
      )
      .slice(0, 4);

    void (async () => {
      for (const ev of targets) {
        if (cancelled) break;
        const cached = getCachedRoadInfo(ev.lat, ev.lng);
        if (cached) {
          setStopRoadMap((prev) => ({ ...prev, [ev.id]: cached }));
          continue;
        }
        const info = await fetchRoadSegmentInfo(ev.lat, ev.lng);
        if (!cancelled && info) {
          setStopRoadMap((prev) => ({ ...prev, [ev.id]: info }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedTrip?.id, detectedTripStops]);

  const handleLookupCursorLocation = async () => {
    if (!activePoint) return;
    setLoadingCursorRoad(true);
    try {
      const info = await fetchRoadSegmentInfo(activePoint.lat, activePoint.lng);
      setCursorRoadInfo(info);
      if (!info) {
        pushToast({
          type: 'warning',
          title: 'Chưa tra được tên đường tại vị trí này',
          description: 'Bạn có thể bấm mở trực tiếp trên Google Maps để xem chi tiết.',
        });
      }
    } finally {
      setLoadingCursorRoad(false);
    }
  };

  const handleLookupStopLocation = async (stopId: string, lat: number, lng: number) => {
    setLoadingStopRoadId(stopId);
    try {
      const info = await fetchRoadSegmentInfo(lat, lng);
      if (info) {
        setStopRoadMap((prev) => ({ ...prev, [stopId]: info }));
      }
    } finally {
      setLoadingStopRoadId(null);
    }
  };

  const activePath = useMemo(() => {
    if (!selectedTrip) return [];
    if (snapToRoadEnabled) {
      if (snappedPath && snappedPath.length >= 2) {
        return snappedPath;
      }
      if (snappingRoad && selectedTrip.path.length > 0) {
        return [selectedTrip.path[0]];
      }
    }
    return selectedTrip.path;
  }, [selectedTrip, snapToRoadEnabled, snappedPath, snappingRoad]);

  const gpsCoveragePct =
    snappedResult?.gpsCoveragePct ?? selectedTrip?.gpsStats?.gpsCoveragePct ?? 100;
  const bridgedSegmentsCount =
    snappedResult?.bridgedSegmentsCount ??
    selectedTrip?.gpsStats?.bridgedSegmentsCount ??
    0;
  const bridgedDistanceKm =
    snappedResult?.bridgedDistanceKm ??
    selectedTrip?.gpsStats?.bridgedDistanceKm ??
    0;

  // Dữ liệu biểu đồ tốc độ theo thời gian (Speed Profile SVG)
  const speedChartData = useMemo(() => {
    if (activePath.length < 2) return null;
    const maxSpd = Math.max(
      40,
      Math.ceil(Math.max(...activePath.map((p) => p.speedKmh || 0)) / 10) * 10
    );
    const width = 640;
    const height = 96;
    const padX = 6;
    const padY = 10;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const coords = activePath.map((pt, idx) => {
      const x = padX + (idx / (activePath.length - 1)) * innerW;
      const clampedSpd = Math.max(0, Math.min(maxSpd, pt.speedKmh || 0));
      const y = padY + innerH - (clampedSpd / maxSpd) * innerH;
      return { x, y, spd: clampedSpd, interpolated: Boolean(pt.interpolated) };
    });

    const lineD = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${(
      height - padY
    ).toFixed(1)} L${coords[0].x.toFixed(1)},${(height - padY).toFixed(1)} Z`;

    // Các vùng mất GPS được tự nối (tô tím nhạt trên biểu đồ)
    const bridgedRects: Array<{ x1: number; x2: number }> = [];
    let openStart: number | null = null;
    for (let i = 0; i < coords.length; i++) {
      if (coords[i].interpolated && openStart === null) {
        openStart = coords[Math.max(0, i - 1)].x;
      } else if (!coords[i].interpolated && openStart !== null) {
        bridgedRects.push({ x1: openStart, x2: coords[i].x });
        openStart = null;
      }
    }
    if (openStart !== null) {
      bridgedRects.push({ x1: openStart, x2: coords[coords.length - 1].x });
    }

    return { width, height, padY, maxSpd, coords, lineD, areaD, bridgedRects };
  }, [activePath]);

  const handleStitchPair = async (ids: string[]) => {
    if (stitchingBusy || ids.length < 2) return;
    setStitchingBusy(true);
    try {
      const merged = await stitchTripRecords(ids);
      if (merged) {
        setSelectedTripId(merged.id);
        setSnappedResult(null);
        setStitchSelectIds([]);
        setStitchSelectMode(false);
      }
    } finally {
      setStitchingBusy(false);
    }
  };

  const handleRefreshTrips = async () => {
    if (refreshingTrips) return;
    setRefreshingTrips(true);
    try {
      const ok = await tripHistoryService.syncFromServerOnce();
      pushToast(
        ok
          ? {
              type: 'success',
              title: 'Đã cập nhật lịch sử chuyến mới nhất từ máy chủ',
            }
          : {
              type: 'warning',
              title: 'Không thể kết nối máy chủ lịch sử lúc này',
            }
      );
    } finally {
      setRefreshingTrips(false);
    }
  };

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
    setSnappedResult(null);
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
                {hasActiveFilters
                  ? `${scopedTrips.length} / ${roleScopedTrips.length} chuyến khớp lọc`
                  : `${roleScopedTrips.length} chuyến đã lưu`}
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
          <button
            type="button"
            disabled={refreshingTrips}
            onClick={() => void handleRefreshTrips()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 transition hover:border-amber-400 hover:bg-amber-50/60 disabled:opacity-60"
          >
            <RefreshCw
              className={cn(
                'h-3.5 w-3.5 text-amber-600',
                refreshingTrips && 'animate-spin'
              )}
            />
            <span>{refreshingTrips ? 'Đang tải...' : 'Làm mới'}</span>
          </button>
          {canStitch && scopedTrips.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setStitchSelectMode((v) => !v);
                setStitchSelectIds([]);
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition',
                stitchSelectMode
                  ? 'border-violet-400 bg-violet-600 text-white'
                  : 'border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100'
              )}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>{stitchSelectMode ? 'Hủy chọn gộp' : 'Gộp chuyến bị ngắt'}</span>
            </button>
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

      {/* Gợi ý gộp 1 chạm khi phát hiện các đoạn chuyến bị ngắt sóng gần nhau của cùng 1 xe */}
      {canStitch && stitchablePairs.length > 0 && !stitchSelectMode && (
        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-violet-200 bg-violet-50/80 px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-xs text-violet-950">
            <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
            <div>
              <p className="font-extrabold">
                Phát hiện {stitchablePairs.length} cặp đoạn chuyến bị ngắt GPS có thể nối liền (
                {stitchablePairs[0].older.busCode} — {stitchablePairs[0].older.busPlate})
              </p>
              <p className="mt-0.5 text-[11.5px] text-violet-800">
                Đoạn <code className="font-mono">{stitchablePairs[0].older.id}</code> và{' '}
                <code className="font-mono">{stitchablePairs[0].newer.id}</code> cách nhau{' '}
                <strong>{stitchablePairs[0].gapMinutes} phút</strong> (~
                {stitchablePairs[0].gapMeters}m). Bấm để tự động gộp thành 1 hành trình liền mạch theo mặt đường thật!
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={stitchingBusy}
            onClick={() =>
              void handleStitchPair([
                stitchablePairs[0].older.id,
                stitchablePairs[0].newer.id,
              ])
            }
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-2xs transition hover:bg-violet-700 disabled:opacity-60"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{stitchingBusy ? 'Đang gộp...' : 'Gộp ngay thành 1 chuyến'}</span>
          </button>
        </div>
      )}

      {/* Thanh xác nhận khi bật chế độ tự chọn nhiều đoạn để gộp */}
      {stitchSelectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-300 bg-violet-50 px-4 py-3 text-xs">
          <span className="font-bold text-violet-950">
            Tick chọn ít nhất 2 đoạn chuyến của cùng 1 xe ở cột bên trái (đã chọn{' '}
            <strong>{stitchSelectIds.length}</strong> đoạn) để nối liền bằng OSRM Gap-Bridging.
          </span>
          <button
            type="button"
            disabled={stitchSelectIds.length < 2 || stitchingBusy}
            onClick={() => void handleStitchPair(stitchSelectIds)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 font-extrabold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>
              {stitchingBusy
                ? 'Đang gộp & đồng bộ...'
                : `Xác nhận gộp (${stitchSelectIds.length} đoạn)`}
            </span>
          </button>
        </div>
      )}

      {/* Bộ lọc nhanh theo xe, nguồn dữ liệu & khoảng thời gian */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
        {/* Hàng 1: Xe buýt + Nguồn dữ liệu + Đếm kết quả & Xóa bộ lọc */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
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

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-700">
              Hiển thị{' '}
              <span className="font-mono text-slate-950">
                {scopedTrips.length}
              </span>
              /{roleScopedTrips.length} chuyến
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Xóa bộ lọc</span>
              </button>
            )}
          </div>
        </div>

        {/* Hàng 2: Lọc theo khoảng ngày & khung giờ trong ngày */}
        <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Nút chọn nhanh khoảng ngày + ca sáng/chiều */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500">
              <Calendar className="h-3.5 w-3.5 text-amber-600" />
              Thời gian:
            </span>
            {(
              [
                { id: 'all', label: 'Mọi ngày' },
                { id: 'today', label: 'Hôm nay' },
                { id: 'yesterday', label: 'Hôm qua' },
                { id: 'last_7d', label: '7 ngày' },
                { id: 'last_30d', label: '30 ngày' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyDatePreset(preset.id)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition',
                  datePreset === preset.id
                    ? 'border-slate-900 bg-slate-900 text-amber-400'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                )}
              >
                {preset.label}
              </button>
            ))}

            <span className="mx-0.5 hidden h-4 w-px bg-slate-200 sm:inline-block" />

            <button
              type="button"
              onClick={() => {
                if (timeFrom === '05:00' && timeTo === '11:59') {
                  setTimeFrom('');
                  setTimeTo('');
                } else {
                  setTimeFrom('05:00');
                  setTimeTo('11:59');
                }
              }}
              className={cn(
                'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition',
                timeFrom === '05:00' && timeTo === '11:59'
                  ? 'border-amber-400 bg-amber-100 text-amber-950'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              )}
            >
              Ca sáng
            </button>
            <button
              type="button"
              onClick={() => {
                if (timeFrom === '12:00' && timeTo === '20:00') {
                  setTimeFrom('');
                  setTimeTo('');
                } else {
                  setTimeFrom('12:00');
                  setTimeTo('20:00');
                }
              }}
              className={cn(
                'rounded-lg border px-2.5 py-1 text-[11px] font-bold transition',
                timeFrom === '12:00' && timeTo === '20:00'
                  ? 'border-violet-400 bg-violet-100 text-violet-950'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              )}
            >
              Ca chiều
            </button>
          </div>

          {/* Ô chọn tùy chỉnh Từ ngày -> Đến ngày & Từ giờ -> Đến giờ */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600">
              <span className="shrink-0">Từ ngày</span>
              <input
                type="date"
                aria-label="Lọc từ ngày"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset(
                    e.target.value || dateTo ? 'custom' : 'all'
                  );
                }}
                className="min-w-0 flex-1 bg-transparent font-mono text-[11px] font-bold text-slate-900 outline-none"
              />
            </label>

            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600">
              <span className="shrink-0">Đến ngày</span>
              <input
                type="date"
                aria-label="Lọc đến ngày"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDatePreset(
                    dateFrom || e.target.value ? 'custom' : 'all'
                  );
                }}
                className="min-w-0 flex-1 bg-transparent font-mono text-[11px] font-bold text-slate-900 outline-none"
              />
            </label>

            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600">
              <Clock className="h-3 w-3 shrink-0 text-slate-400" />
              <span className="shrink-0">Từ giờ</span>
              <input
                type="time"
                aria-label="Lọc từ giờ"
                value={timeFrom}
                onChange={(e) => setTimeFrom(e.target.value)}
                className="min-w-0 flex-1 bg-transparent font-mono text-[11px] font-bold text-slate-900 outline-none"
              />
            </label>

            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600">
              <span className="shrink-0">Đến giờ</span>
              <input
                type="time"
                aria-label="Lọc đến giờ"
                value={timeTo}
                onChange={(e) => setTimeTo(e.target.value)}
                className="min-w-0 flex-1 bg-transparent font-mono text-[11px] font-bold text-slate-900 outline-none"
              />
            </label>
          </div>
        </div>

        {filterValidationError && (
          <p
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
          >
            {filterValidationError}
          </p>
        )}
      </div>

      {scopedTrips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <History className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-800">
            {filterValidationError
              ? filterValidationError
              : 'Chưa có chuyến đi nào khớp bộ lọc thời gian hiện tại'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {hasActiveFilters
              ? 'Hãy thử mở rộng khoảng ngày/giờ hoặc đặt lại bộ lọc để xem toàn bộ lịch sử chuyến đã lưu.'
              : 'Khi tài xế hoàn thành chuyến (GPS thật hoặc mô phỏng), tuyến đường đã đi sẽ tự động hiển thị để bạn xem lại và phát lại.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-amber-400 transition hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đặt lại toàn bộ bộ lọc</span>
            </button>
          )}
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
                      {stitchSelectMode && trip.source !== 'sample' && (
                        <input
                          type="checkbox"
                          checked={stitchSelectIds.includes(trip.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setStitchSelectIds((prev) => {
                              if (!checked) return prev.filter((id) => id !== trip.id);
                              // Chỉ cho chọn cùng 1 mã xe buýt
                              const firstPicked = scopedTrips.find((t) => t.id === prev[0]);
                              if (
                                firstPicked &&
                                toLiveBusCode(firstPicked.busCode) !==
                                  toLiveBusCode(trip.busCode)
                              ) {
                                pushToast({
                                  type: 'warning',
                                  title: 'Chỉ có thể gộp các đoạn của cùng 1 xe buýt',
                                });
                                return prev;
                              }
                              return [...prev, trip.id];
                            });
                          }}
                          aria-label={`Chọn chuyến ${trip.id} để gộp`}
                          className="h-4 w-4 rounded border-violet-300 accent-violet-600"
                        />
                      )}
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
                    {selectedTrip.attendanceSummary?.droppedOff ?? 0}/
                    {selectedTrip.attendanceSummary?.total ?? 0}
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
                            const ok = window.confirm(
                              'Cập nhật toàn bộ lộ trình mẫu của tuyến bằng vệt đường của chuyến này?\nLưu ý: Chỉ nên dùng chuyến đã bám đường thật hoàn chỉnh để tránh làm rối đường vẽ tuyến.'
                            );
                            if (!ok) return;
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
                        tripHistoryService.exportTripCsv(selectedTrip, activePath);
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

                    <button
                      type="button"
                      onClick={() => {
                        tripHistoryService.exportTripGpx(selectedTrip, activePath);
                        pushToast({
                          type: 'success',
                          title: 'Đã xuất file GPX chuẩn GIS (Google Earth / QGIS)',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-1.5 text-xs font-bold text-violet-800 hover:bg-violet-100"
                    >
                      <Download className="h-3.5 w-3.5 text-violet-600" />
                      <span>Xuất GPX</span>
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

                {/* Thanh chú giải minh bạch dữ liệu GPS thật vs Đoạn tự nối khi mất sóng */}
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/90 px-3 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-3 text-slate-700">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <span className="h-1.5 w-5 rounded-full bg-amber-500" />
                      GPS đo thực tế
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-violet-800">
                      <span className="w-5 border-t-2 border-dashed border-violet-600" />
                      Tự nối bám đường lúc mất GPS (OSRM)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 font-mono font-bold',
                        gpsCoveragePct >= 90
                          ? 'bg-emerald-100 text-emerald-800'
                          : gpsCoveragePct >= 70
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-violet-100 text-violet-800'
                      )}
                    >
                      Độ phủ GPS: {gpsCoveragePct}%
                    </span>
                    {bridgedSegmentsCount > 0 && (
                      <span className="rounded-full bg-violet-100 px-2.5 py-0.5 font-bold text-violet-800">
                        Đã tự nối {bridgedSegmentsCount} đoạn mất sóng (+
                        {bridgedDistanceKm} km)
                      </span>
                    )}
                    {selectedTrip.stitchedFromIds &&
                      selectedTrip.stitchedFromIds.length > 1 && (
                        <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-bold text-blue-800">
                          Đã gộp từ {selectedTrip.stitchedFromIds.length} đoạn
                        </span>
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

                    {/* Tra tên địa điểm & biển tốc độ thật tại đúng thời điểm con trỏ phát lại */}
                    {activePoint && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-800/70 px-3 py-2 text-[11px]">
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-200">
                            {cursorRoadInfo ? (
                              <>
                                📍 {cursorRoadInfo.address}{' '}
                                <span className="ml-1 inline-flex items-center rounded-full border border-rose-400/60 bg-white px-1.5 py-0.2 font-mono text-[10px] font-black text-slate-950">
                                  Tối đa {cursorRoadInfo.speedLimitKmh} km/h
                                </span>
                              </>
                            ) : (
                              <>
                                Tọa độ lúc {formatClockWithSec(activePoint.updatedAt)}:{' '}
                                <span className="font-mono text-amber-300">
                                  {activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)}
                                </span>
                              </>
                            )}
                          </p>
                          {cursorRoadInfo && (
                            <p className="mt-0.5 text-[10.5px] text-slate-400">
                              {cursorRoadInfo.highwayLabel} • {cursorRoadInfo.sourceLabel}
                              {activePoint.speedKmh > cursorRoadInfo.speedLimitKmh + 5
                                ? ` • ⚠️ Lúc này xe chạy ${activePoint.speedKmh} km/h (vượt mức ${cursorRoadInfo.speedLimitKmh} km/h)`
                                : ''}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingCursorRoad}
                            onClick={() => void handleLookupCursorLocation()}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-700 px-2.5 py-1 font-bold text-white hover:bg-slate-600 disabled:opacity-60"
                          >
                            <Search className="h-3 w-3 text-amber-400" />
                            <span>
                              {loadingCursorRoad ? 'Đang tra...' : 'Tra tên địa điểm'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const loc =
                                cursorRoadInfo?.address ??
                                `${activePoint.lat.toFixed(5)}, ${activePoint.lng.toFixed(5)}`;
                              askAiAssistantPrompt(
                                `Trong lịch sử chuyến ${selectedTrip.id} (${selectedTrip.busPlate}), lúc ${formatClockWithSec(activePoint.updatedAt)} xe ở vị trí "${loc}" với tốc độ ${activePoint.speedKmh} km/h${cursorRoadInfo ? ` (đoạn đường cho phép ${cursorRoadInfo.speedLimitKmh} km/h)` : ''}. Hãy phân tích vị trí này có gần trạm đón hay bất thường gì không?`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1 font-bold text-amber-300 hover:bg-amber-500/30"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>Hỏi AI vị trí này</span>
                          </button>
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${activePoint.lat},${activePoint.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-700 px-2.5 py-1 font-bold text-slate-200 hover:bg-slate-600"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Google Maps</span>
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Biểu đồ tốc độ theo thời gian (Speed Profile — nhấp trực tiếp để tua đến thời điểm đó) */}
                    {speedChartData && (
                      <div className="mt-3.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="flex items-center gap-1.5 font-bold text-slate-200">
                            <Activity className="h-3.5 w-3.5 text-amber-400" />
                            Biểu đồ tốc độ hành trình (km/h) — nhấp vào đồ thị để tua nhanh
                          </span>
                          <span className="font-mono text-[10.5px] text-slate-400">
                            Đỉnh: {selectedTrip.maxSpeedKmh} km/h • TB:{' '}
                            {selectedTrip.avgSpeedKmh} km/h
                            {activePoint?.interpolated
                              ? ' • Đang qua đoạn tự nối mất GPS'
                              : ''}
                          </span>
                        </div>
                        <svg
                          viewBox={`0 0 ${speedChartData.width} ${speedChartData.height}`}
                          role="img"
                          aria-label="Biểu đồ tốc độ xe buýt theo thời gian"
                          className="h-24 w-full cursor-pointer select-none overflow-visible"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const frac = Math.max(
                              0,
                              Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                            );
                            setIsPlaying(false);
                            setCursorIndex(
                              Math.round(frac * Math.max(0, activePath.length - 1))
                            );
                          }}
                        >
                          <defs>
                            <linearGradient id="speedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.45" />
                              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.02" />
                            </linearGradient>
                          </defs>
                          {/* Các vùng tự động nối đoạn mất GPS */}
                          {speedChartData.bridgedRects.map((r, i) => (
                            <rect
                              key={i}
                              x={r.x1}
                              y={speedChartData.padY}
                              width={Math.max(3, r.x2 - r.x1)}
                              height={speedChartData.height - speedChartData.padY * 2}
                              fill="#7C3AED"
                              opacity={0.28}
                              rx={2}
                            />
                          ))}
                          {/* Đường lưới tham chiếu 50% */}
                          <line
                            x1={6}
                            x2={speedChartData.width - 6}
                            y1={speedChartData.height / 2}
                            y2={speedChartData.height / 2}
                            stroke="#334155"
                            strokeDasharray="4 4"
                            strokeWidth={1}
                          />
                          <path d={speedChartData.areaD} fill="url(#speedAreaGrad)" />
                          <path
                            d={speedChartData.lineD}
                            fill="none"
                            stroke="#F59E0B"
                            strokeWidth={2}
                            strokeLinejoin="round"
                          />
                          {/* Con trỏ vị trí hiện tại */}
                          {(() => {
                            const cur =
                              speedChartData.coords[
                                Math.min(cursorIndex, speedChartData.coords.length - 1)
                              ];
                            if (!cur) return null;
                            return (
                              <>
                                <line
                                  x1={cur.x}
                                  x2={cur.x}
                                  y1={4}
                                  y2={speedChartData.height - 6}
                                  stroke="#38BDF8"
                                  strokeWidth={1.5}
                                  strokeDasharray="3 3"
                                />
                                <circle
                                  cx={cur.x}
                                  cy={cur.y}
                                  r={4.5}
                                  fill={cur.interpolated ? '#A78BFA' : '#FBBF24'}
                                  stroke="#0F172A"
                                  strokeWidth={1.5}
                                />
                              </>
                            );
                          })()}
                        </svg>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Phân tích các điểm xe dừng trên hành trình (tự động phát hiện Dừng bất chợt + tra tên đường & hỏi AI) */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span>
                        Điểm dừng phát hiện &amp; Tra cứu địa điểm trên hành trình (
                        {detectedTripStops.length})
                      </span>
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Tự động quét các vị trí xe dừng từ 30 giây trở lên, phân biệt{' '}
                      <strong>dừng tại trạm quy định</strong> với{' '}
                      <strong>dừng bất chợt giữa đường</strong> kèm tên đường thật &amp; giới hạn tốc độ.
                    </p>
                  </div>
                </div>

                {detectedTripStops.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                    ✓ Không phát hiện điểm dừng bất chợt (≥ 30 giây) nào trong chuyến đi này. Bạn vẫn có thể kéo thanh trượt phát lại phía trên đến bất kỳ điểm nào rồi bấm <strong>Tra tên địa điểm</strong> hoặc <strong>Hỏi AI vị trí này</strong>.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {detectedTripStops.map((ev) => {
                      const road = stopRoadMap[ev.id] ?? null;
                      const isUnexpected = ev.kind === 'unexpected_stop';
                      return (
                        <div
                          key={ev.id}
                          className={cn(
                            'rounded-xl border p-3.5 text-xs transition',
                            isUnexpected
                              ? 'border-amber-300 bg-amber-50/70'
                              : 'border-slate-200 bg-slate-50/70'
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-[10.5px] font-extrabold',
                                    isUnexpected
                                      ? 'bg-amber-500 text-slate-950'
                                      : 'bg-emerald-100 text-emerald-800'
                                  )}
                                >
                                  {isUnexpected
                                    ? 'Dừng bất chợt giữa đường'
                                    : `Trạm quy định: ${ev.matchedStopName}`}
                                </span>
                                <span className="font-mono text-[11px] font-bold text-slate-700">
                                  {formatClockWithSec(ev.startedAt)} →{' '}
                                  {formatClockWithSec(ev.endedAt)} (
                                  {formatDurationVietnamese(ev.durationSec)})
                                </span>
                                {road && (
                                  <span className="rounded-full border border-rose-300 bg-white px-2 py-0.5 font-mono text-[10px] font-black text-rose-700">
                                    Giới hạn {road.speedLimitKmh} km/h
                                  </span>
                                )}
                              </div>

                              <p className="mt-1.5 font-bold text-slate-900">
                                📍{' '}
                                {road
                                  ? road.address
                                  : `Tọa độ (${ev.lat.toFixed(5)}, ${ev.lng.toFixed(5)})`}
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {road ? `${road.highwayLabel} • ${road.sourceLabel}` : 'Bấm "Tra tên đường" để lấy địa chỉ chính xác từ OpenStreetMap.'}
                                {ev.distanceToStopMeters !== null && isUnexpected
                                  ? ` • Cách trạm gần nhất ${ev.distanceToStopMeters}m`
                                  : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  // Nhảy con trỏ phát lại đến điểm gần thời điểm bắt đầu dừng nhất
                                  let bestIdx = 0;
                                  let bestDiff = Infinity;
                                  for (let i = 0; i < activePath.length; i++) {
                                    const d = Math.abs(activePath[i].updatedAt - ev.startedAt);
                                    if (d < bestDiff) {
                                      bestDiff = d;
                                      bestIdx = i;
                                    }
                                  }
                                  setIsPlaying(false);
                                  setCursorIndex(bestIdx);
                                  if (road) setCursorRoadInfo(road);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-bold text-slate-800 hover:bg-slate-100"
                              >
                                <MapPin className="h-3 w-3 text-rose-600" />
                                <span>Xem trên bản đồ</span>
                              </button>

                              {!road && (
                                <button
                                  type="button"
                                  disabled={loadingStopRoadId === ev.id}
                                  onClick={() =>
                                    void handleLookupStopLocation(ev.id, ev.lat, ev.lng)
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                                >
                                  <Search className="h-3 w-3" />
                                  <span>
                                    {loadingStopRoadId === ev.id
                                      ? 'Đang tra...'
                                      : 'Tra tên đường'}
                                  </span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  const loc =
                                    road?.address ??
                                    `${ev.lat.toFixed(5)}, ${ev.lng.toFixed(5)}`;
                                  askAiAssistantPrompt(
                                    `Phân tích điểm ${isUnexpected ? 'dừng bất chợt giữa đường' : 'dừng tại trạm'} của xe ${selectedTrip.busPlate} (chuyến ${selectedTrip.id}) từ ${formatClockWithSec(ev.startedAt)} đến ${formatClockWithSec(ev.endedAt)} (dừng ${formatDurationVietnamese(ev.durationSec)}) tại địa chỉ "${loc}". Cho biết khu vực này có đặc điểm gì và hướng xử lý nếu nghi ngờ bất thường?`
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 font-bold text-amber-400 hover:bg-slate-800"
                              >
                                <Sparkles className="h-3 w-3" />
                                <span>Hỏi AI điểm dừng</span>
                              </button>

                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${ev.lat},${ev.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-bold text-slate-700 hover:bg-slate-100"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Google Maps</span>
                              </a>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Bảng đối chiếu các trạm xe đã đi qua */}
              {(selectedTrip.stopArrivals?.length ?? 0) > 0 && (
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
                        {(selectedTrip.stopArrivals ?? []).map((st) => (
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
