'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BookmarkCheck,
  Bus as BusIcon,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Filter,
  Gauge,
  History,
  Map as MapIcon,
  MapPin,
  Moon,
  Navigation,
  Pause,
  Phone,
  Play,
  Radio,
  School,
  Search,
  Send,
  ShieldAlert,
  Square,
  Sun,
  UserCheck,
  UserMinus,
  UserX,
  Wifi,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { useIncrementalRoadTrail } from '@/hooks/useIncrementalRoadTrail';
import { useLiveRoadSpeed } from '@/hooks/useLiveRoadSpeed';
import { SpeedLimitWidget } from '@/components/map/SpeedLimitWidget';
import {
  canTransitionAttendance,
  getInvalidAttendanceTransitionReason,
} from '@/lib/attendanceRules';
import {
  AttendanceStatus,
  GpsFilterStats,
  GpsTrailPoint,
  IncidentSeverity,
  IncidentType,
  LiveGpsPayload,
} from '@/types';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  cn,
  formatPhone,
  formatRelativeMinutes,
  formatTime,
  INCIDENT_SEVERITY_META,
  INCIDENT_TYPE_META,
  TRIP_STATUS_META,
} from '@/lib/utils';
import { extractFieldErrors, incidentFormSchema } from '@/lib/validators';
import { BusMap } from '@/components/map/BusMap';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ContactSupportPanel } from '@/components/support/ContactSupportPanel';
import { QuickCallButton } from '@/components/call/QuickCallButton';
import { SCHOOL_INFO } from '@/data/mock';
import {
  buildCompletedTripRecord,
  estimateMultiStopEtas,
  evaluateRouteDeviation,
  formatCompassDirection,
  generateTripId,
  getLiveTransportMode,
  getPolylineLengthKm,
  GpsNoiseFilter,
  haversineDistanceKm,
  isInsecureMobileContext,
  liveGpsService,
  mergeTrailPoints,
  postTelemetryToServer,
  reverseGeocodePoint,
  safetyService,
  SimulationSpeed,
  toLiveBusCode,
  trackingStore,
  tripHistoryService,
} from '@/services';

const ACTIVE_DRIVER_GPS_KEY = 'school_bus_active_driver_gps_v1';

interface SavedActiveGpsSession {
  busId: string;
  busCode: string;
  tripId: string;
  startedAt: number;
}

type DriverTab = 'trip' | 'attendance' | 'map' | 'incident';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (event: string, cb: () => void) => void;
}

const QUICK_INCIDENTS: {
  type: IncidentType;
  label: string;
  defaultTitle: string;
  defaultSeverity: IncidentSeverity;
}[] = [
  {
    type: 'traffic_jam',
    label: 'Kẹt xe',
    defaultTitle: 'Kẹt xe kéo dài trên tuyến đường đón học sinh',
    defaultSeverity: 'medium',
  },
  {
    type: 'breakdown',
    label: 'Hỏng xe',
    defaultTitle: 'Xe gặp sự cố kỹ thuật cần hỗ trợ ngay',
    defaultSeverity: 'critical',
  },
  {
    type: 'weather',
    label: 'Mưa ngập',
    defaultTitle: 'Thời tiết mưa lớn, đường ngập di chuyển chậm',
    defaultSeverity: 'medium',
  },
  {
    type: 'medical',
    label: 'Y tế HS',
    defaultTitle: 'Học sinh có dấu hiệu mệt / cần hỗ trợ y tế',
    defaultSeverity: 'critical',
  },
  {
    type: 'other',
    label: 'Sự cố khác',
    defaultTitle: 'Thông báo sự cố phát sinh trên chuyến đi',
    defaultSeverity: 'low',
  },
];

const INITIAL_FILTER_STATS: GpsFilterStats = {
  totalReceived: 0,
  acceptedCount: 0,
  rejectedAccuracy: 0,
  rejectedJitter: 0,
  rejectedSpike: 0,
  lastRejectReason: null,
};

export function DriverApp() {
  const { session } = useAuth();
  const {
    snapshot,
    supportTickets,
    simRunning,
    simSpeed,
    simTargetBusId,
    busSimModes,
    toggleSimulation,
    stopSimulation,
    setSimSpeed,
    setBusSimMode,
    startTrip,
    endTrip,
    saveTripSnapshot,
    createStop,
    updateRouteWaypoints,
    markAttendance,
    reportIncident,
    replySupportTicket,
    updateBusGps,
    pushToast,
  } = useTracking();

  // Tài xế chỉ được điều khiển đúng xe được phân công (không can thiệp xe tài xế khác)
  const assignedBusId = useMemo(() => {
    if (session?.busId && snapshot.buses.some((b) => b.id === session.busId)) {
      return session.busId;
    }
    const sessionPhoneDigits = session?.parentPhone?.replace(/\D/g, '') ?? '';
    if (sessionPhoneDigits.length >= 8) {
      const byPhone = snapshot.buses.find(
        (b) => b.driverPhone.replace(/\D/g, '') === sessionPhoneDigits
      );
      if (byPhone) return byPhone.id;
    }
    const byDriverName = snapshot.buses.find(
      (b) =>
        session?.displayName &&
        b.driverName.toLowerCase() === session.displayName.toLowerCase()
    );
    return byDriverName?.id ?? snapshot.buses[0]?.id ?? '';
  }, [session?.busId, session?.parentPhone, session?.displayName, snapshot.buses]);

  const [activeTab, setActiveTab] = useState<DriverTab>('trip');
  const [replyingTicketId, setReplyingTicketId] = useState<string | null>(null);
  const [supportSubTab, setSupportSubTab] = useState<'incident' | 'contact'>(
    'contact'
  );
  const [confirmEndTrip, setConfirmEndTrip] = useState(false);

  // Trạng thái phát GPS thật ngoài đường + Wake Lock + Lọc nhiễu
  const [isInsecureHttp, setIsInsecureHttp] = useState(false);
  const [liveGpsActive, setLiveGpsActive] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [lastLivePayload, setLastLivePayload] = useState<LiveGpsPayload | null>(
    null
  );
  const [filterStats, setFilterStats] =
    useState<GpsFilterStats>(INITIAL_FILTER_STATS);
  const [trailPoints, setTrailPoints] = useState<GpsTrailPoint[]>([]);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const [wakeLockSupported, setWakeLockSupported] = useState(true);
  const [copiedTrackLink, setCopiedTrackLink] = useState(false);
  const [savingFieldSample, setSavingFieldSample] = useState(false);
  const [pinningCurrentStop, setPinningCurrentStop] = useState(false);
  const [batterySaverHud, setBatterySaverHud] = useState(false);
  const [offlineQueuedCount, setOfflineQueuedCount] = useState(0);
  const [recoverableSession, setRecoverableSession] =
    useState<SavedActiveGpsSession | null>(null);
  const [lastCheckpointAt, setLastCheckpointAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const watchIdRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastGpsFixMsRef = useRef<number>(0);
  const lastCheckpointMsRef = useRef<number>(0);
  const lastCheckpointPtsRef = useRef<number>(0);
  const liveGpsActiveRef = useRef(false);
  const activeTripIdRef = useRef('');
  const trailPointsRef = useRef<GpsTrailPoint[]>([]);
  const snappedTrailRef = useRef<GpsTrailPoint[]>([]);
  const noiseFilterRef = useRef<GpsNoiseFilter>(new GpsNoiseFilter());
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const wantWakeLockRef = useRef(false);
  const processIncomingGpsRef = useRef<
    ((position: GeolocationPosition, tripId: string) => void) | null
  >(null);

  // Attendance filter
  const [studentSearch, setStudentSearch] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState<
    'all' | AttendanceStatus
  >('all');

  // Incident form state
  const [incType, setIncType] = useState<IncidentType>('traffic_jam');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('medium');
  const [incTitle, setIncTitle] = useState(QUICK_INCIDENTS[0].defaultTitle);
  const [incLocation, setIncLocation] = useState('');
  const [incDescription, setIncDescription] = useState('');
  const [incErrors, setIncErrors] = useState<Record<string, string>>({});
  const [sendingInc, setSendingInc] = useState(false);

  const bus =
    snapshot.buses.find((b) => b.id === assignedBusId) ?? snapshot.buses[0];

  const busCode = bus ? toLiveBusCode(bus.id) : 'BUS-01';
  const liveTransport = getLiveTransportMode();

  const route = snapshot.routes.find((r) => r.id === bus?.routeId);
  const routeStops = useMemo(() => {
    if (!bus?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === bus.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, bus?.routeId]);

  const routeStudents = useMemo(() => {
    if (!bus?.routeId) return [];
    return snapshot.students.filter((s) => s.routeId === bus.routeId);
  }, [snapshot.students, bus?.routeId]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return routeStudents.filter((s) => {
      if (attendanceFilter !== 'all' && s.attendanceStatus !== attendanceFilter) {
        return false;
      }
      if (!q) return true;
      const stop = routeStops.find((st) => st.id === s.stopId);
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.grade.toLowerCase().includes(q) ||
        (stop?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [routeStudents, attendanceFilter, studentSearch, routeStops]);

  const busIncidents = useMemo(
    () => snapshot.incidents.filter((i) => i.busId === bus?.id),
    [snapshot.incidents, bus?.id]
  );

  const openDriverMessagesCount = useMemo(
    () =>
      supportTickets.filter(
        (t) => t.busId === bus?.id && t.target === 'driver' && t.status !== 'resolved'
      ).length,
    [supportTickets, bus?.id]
  );

  // Kiểm tra HTTPS và Wake Lock API trên trình duyệt
  useEffect(() => {
    setIsInsecureHttp(isInsecureMobileContext());
    if (typeof navigator !== 'undefined') {
      setWakeLockSupported('wakeLock' in navigator);
    }
  }, []);

  // Lắng nghe vệt đường đi hiện tại của xe đang chọn
  useEffect(() => {
    if (!bus) return;
    const unsubLive = liveGpsService.subscribeLive(busCode, (payload) => {
      if (payload) {
        setLastLivePayload(payload);
        if (!activeTripId) {
          setActiveTripId(payload.tripId);
        }
      }
    });
    return () => unsubLive();
  }, [bus, busCode, activeTripId]);

  useEffect(() => {
    if (!bus || !activeTripId) return;
    const unsubTrail = liveGpsService.subscribeHistory(
      busCode,
      activeTripId,
      (pts) => {
        trailPointsRef.current = pts;
        setTrailPoints(pts);
      }
    );
    return () => unsubTrail();
  }, [bus, busCode, activeTripId]);

  // Đi tới đâu ghi & khớp đường bám sát mặt đường thật OpenStreetMap (OSRM) tới đó — không nối xuyên nhà!
  const { roadTrail: snappedTrailPoints, isRoadSnapped } =
    useIncrementalRoadTrail(trailPoints, true);

  useEffect(() => {
    snappedTrailRef.current = snappedTrailPoints;
  }, [snappedTrailPoints]);

  // Wake Lock Helpers (Giữ sáng màn hình trên điện thoại ngoài đường)
  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      setWakeLockSupported(false);
      return false;
    }
    try {
      const navWithWake = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!navWithWake.wakeLock) return false;
      const sentinel = await navWithWake.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      wantWakeLockRef.current = true;
      setWakeLockEnabled(true);
      sentinel.addEventListener?.('release', () => {
        setWakeLockEnabled(false);
      });
      return true;
    } catch {
      setWakeLockEnabled(false);
      return false;
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    wantWakeLockRef.current = false;
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // Bỏ qua
      }
      wakeLockRef.current = null;
    }
    setWakeLockEnabled(false);
  }, []);

  // Đồng bộ ref + đồng hồ đếm từng giây để cập nhật ETA & thời gian chạy
  useEffect(() => {
    liveGpsActiveRef.current = liveGpsActive;
  }, [liveGpsActive]);

  useEffect(() => {
    activeTripIdRef.current = activeTripId;
  }, [activeTripId]);

  useEffect(() => {
    const t = setInterval(() => {
      setNowMs(Date.now());
      setOfflineQueuedCount(liveGpsService.getOfflineQueueCount());
    }, 2000);
    return () => clearInterval(t);
  }, []);

  // Kiểm tra phiên ghi GPS thật bị gián đoạn (do reload hoặc tắt màn hình lâu) để khôi phục + kéo đủ điểm từ Firebase
  useEffect(() => {
    if (typeof window === 'undefined' || !bus) return;
    try {
      const raw = window.localStorage.getItem(ACTIVE_DRIVER_GPS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedActiveGpsSession;
      if (
        saved &&
        saved.busId === bus.id &&
        saved.tripId &&
        Date.now() - saved.startedAt < 12 * 60 * 60 * 1000
      ) {
        setRecoverableSession(saved);
        setActiveTripId((prev) => prev || saved.tripId);
        void liveGpsService
          .fetchRemoteHistory(saved.busCode, saved.tripId)
          .then((merged) => {
            if (merged.length > 0) {
              trailPointsRef.current = merged;
              setTrailPoints(merged);
            }
          });
      }
    } catch {
      // ignore
    }
  }, [bus]);

  // Tự kích hoạt lại Wake Lock + bắt ngay tọa độ mới & đồng bộ bù hàng đợi offline khi mở lại màn hình / có lại 4G
  useEffect(() => {
    const syncOnWakeOrOnline = () => {
      if (wantWakeLockRef.current && document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void liveGpsService.flushOfflineQueue().then((flushed) => {
          setOfflineQueuedCount(liveGpsService.getOfflineQueueCount());
          if (flushed > 0) {
            pushToast({
              type: 'success',
              title: `Đã đồng bộ bù ${flushed} điểm GPS lên máy chủ`,
              description: 'Dữ liệu hành trình lưu tạm lúc mất sóng đã được đẩy đầy đủ.',
            });
          }
        });
      }
      // Khi vừa mở sáng màn hình lại trong lúc đang phát GPS thật: chụp ngay 1 điểm mới
      // và ĐẨY QUA GpsNoiseFilter (`processIncomingGpsRef`) để chặn điểm nhiễu trạm BTS ±200m!
      if (
        liveGpsActiveRef.current &&
        document.visibilityState === 'visible' &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation &&
        bus
      ) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const tripId = activeTripIdRef.current || generateTripId(busCode);
            processIncomingGpsRef.current?.(pos, tripId);
          },
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 }
        );
      }
    };

    document.addEventListener('visibilitychange', syncOnWakeOrOnline);
    window.addEventListener('online', syncOnWakeOrOnline);
    window.addEventListener('pageshow', syncOnWakeOrOnline);
    return () => {
      document.removeEventListener('visibilitychange', syncOnWakeOrOnline);
      window.removeEventListener('online', syncOnWakeOrOnline);
      window.removeEventListener('pageshow', syncOnWakeOrOnline);
    };
  }, [acquireWakeLock, bus, busCode, lastLivePayload?.heading, lastLivePayload?.speedKmh, pushToast, updateBusGps]);

  /**
   * Tự động lưu checkpoint hành trình vào Lịch sử (/history -> tripRecords/{tripId})
   * định kỳ mỗi 20 giây hoặc mỗi 5 điểm mới.
   * QUAN TRỌNG: CHỈ lưu chuỗi GPS GỐC đã lọc nhiễu (`rawPts`), TUYỆT ĐỐI không trộn `snappedTrailRef`
   * để tránh đan xen timestamp nội suy gây zig-zag & sai quãng đường!
   */
  const persistAutoCheckpoint = useCallback(
    (tripId: string, force = false) => {
      if (!bus || !tripId) return;
      const rawPts =
        trailPointsRef.current.length > 0
          ? trailPointsRef.current
          : liveGpsService.getLocalTrail(busCode, tripId);
      if (rawPts.length < 2) return;

      // Bỏ qua các phiên bấm nhầm quá ngắn (< 12s & < 30m) để không tạo chuyến rác trong /history
      const spanSec =
        rawPts.length >= 2
          ? (rawPts[rawPts.length - 1].updatedAt - rawPts[0].updatedAt) / 1000
          : 0;
      const approxMeters = getPolylineLengthKm(rawPts) * 1000;
      if (!force && spanSec < 12 && approxMeters < 30) return;
      if (force && rawPts.length < 3 && approxMeters < 25) return;

      const now = Date.now();
      const timeOk = now - lastCheckpointMsRef.current >= 20_000;
      const ptsOk = rawPts.length - lastCheckpointPtsRef.current >= 5;
      if (!force && !timeOk && !ptsOk) return;

      lastCheckpointMsRef.current = now;
      lastCheckpointPtsRef.current = rawPts.length;

      const latestSnap = trackingStore.getSnapshot();
      const latestBus = latestSnap.buses.find((b) => b.id === bus.id) ?? bus;
      const latestRoute =
        latestSnap.routes.find((r) => r.id === latestBus.routeId) ?? route ?? null;
      const latestStops = latestSnap.stops.filter(
        (s) => s.routeId === latestBus.routeId
      );

      const record = buildCompletedTripRecord({
        bus: latestBus,
        route: latestRoute,
        stops: latestStops,
        students: latestSnap.students,
        trailPoints: rawPts,
        source: 'real_gps',
        tripId,
        endedAt: now,
      });

      void tripHistoryService.saveTrip(record).then(() => {
        setLastCheckpointAt(now);
      });
    },
    [bus, busCode, route]
  );

  // Dừng phát GPS thật an toàn (kèm lưu checkpoint cuối trước khi tắt Watchdog)
  const stopRealGpsBroadcast = useCallback(
    async (markCompleted = false) => {
      if (watchdogTimerRef.current !== null) {
        clearInterval(watchdogTimerRef.current);
        watchdogTimerRef.current = null;
      }
      if (
        watchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      const closingTripId = activeTripIdRef.current || activeTripId;
      if (closingTripId) {
        persistAutoCheckpoint(closingTripId, true);
      }
      setLiveGpsActive(false);
      setBatterySaverHud(false);
      setRecoverableSession(null);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(ACTIVE_DRIVER_GPS_KEY);
        } catch {
          // ignore
        }
      }
      await releaseWakeLock();

      if (bus) {
        const finalLat = lastLivePayload?.lat ?? bus.currentLat;
        const finalLng = lastLivePayload?.lng ?? bus.currentLng;
        await liveGpsService.publishLiveGps(
          {
            busId: busCode,
            tripId:
              closingTripId ||
              lastLivePayload?.tripId ||
              generateTripId(busCode),
            lat: finalLat,
            lng: finalLng,
            speedKmh: 0,
            heading: lastLivePayload?.heading ?? bus.heading,
            accuracy: lastLivePayload?.accuracy ?? 10,
            status: markCompleted ? 'completed' : 'stopped',
            updatedAt: Date.now(),
          },
          false
        );
      }
    },
    [bus, busCode, activeTripId, lastLivePayload, persistAutoCheckpoint, releaseWakeLock]
  );

  // Cleanup khi unmount hoặc đổi xe
  useEffect(() => {
    return () => {
      if (watchdogTimerRef.current !== null) {
        clearInterval(watchdogTimerRef.current);
        watchdogTimerRef.current = null;
      }
      if (
        watchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
      }
    };
  }, []);

  // Xử lý thống nhất 1 gói GPS nhận từ watchPosition hoặc Watchdog getCurrentPosition
  const processIncomingGpsPosition = useCallback(
    (position: GeolocationPosition, tripId: string) => {
      if (!bus) return;
      lastGpsFixMsRef.current = Date.now();
      setGpsError(null);

      const result = noiseFilterRef.current.process({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy ?? 20,
        speedMs: position.coords.speed,
        heading: position.coords.heading,
        timestamp: position.timestamp || Date.now(),
      });

      setFilterStats(result.stats);

      if (!result.accepted) {
        return;
      }

      const payload: LiveGpsPayload = {
        busId: busCode,
        tripId,
        lat: result.lat,
        lng: result.lng,
        speedKmh: result.speedKmh,
        heading: result.heading,
        accuracy: result.accuracy,
        status: result.speedKmh < 1.2 ? 'stopped' : 'running',
        updatedAt: Date.now(),
      };

      setLastLivePayload(payload);
      updateBusGps(bus.id, payload.lat, payload.lng, Math.round(payload.speedKmh));

      // Tự động nhận diện khi xe thực tế đi qua từng trạm (< 140m) để nhảy sang trạm kế tiếp
      if (routeStops.length > 0) {
        const curBus = trackingStore
          .getSnapshot()
          .buses.find((b) => b.id === bus.id);
        const curIdx = curBus?.currentStopIndex ?? 0;
        for (let i = curIdx; i < routeStops.length; i++) {
          const st = routeStops[i];
          const distM =
            haversineDistanceKm(
              { lat: payload.lat, lng: payload.lng },
              { lat: st.lat, lng: st.lng }
            ) * 1000;
          if (distM <= 140) {
            const nextIdx = Math.min(routeStops.length - 1, i + 1);
            if (nextIdx > curIdx) {
              trackingStore.updateBusTelemetry(bus.id, {
                currentStopIndex: nextIdx,
                routeProgress: Number(
                  Math.min(1, nextIdx / Math.max(1, routeStops.length - 1)).toFixed(3)
                ),
              });
            }
            break;
          }
        }
      }

      // Chỉ append điểm mới vào vệt đường khi xe thực sự di chuyển (không phải heartbeat tại chỗ)
      const shouldAppend = !result.isHeartbeat;
      void liveGpsService.publishLiveGps(payload, shouldAppend);

      if (shouldAppend) {
        const nextPoint: GpsTrailPoint = {
          lat: payload.lat,
          lng: payload.lng,
          speedKmh: payload.speedKmh,
          heading: payload.heading,
          accuracy: payload.accuracy,
          updatedAt: payload.updatedAt,
        };
        trailPointsRef.current = mergeTrailPoints(trailPointsRef.current, [
          nextPoint,
        ]);
        persistAutoCheckpoint(tripId, false);
      }

      // Đồng thời đẩy gói tin (vị trí + thời gian) về Server (/api/gps/telemetry) để đánh giá lệch tuyến
      void postTelemetryToServer({
        busId: bus.id,
        busCode,
        plateNumber: bus.plateNumber,
        tripId,
        lat: payload.lat,
        lng: payload.lng,
        speedKmh: payload.speedKmh,
        heading: payload.heading,
        accuracy: payload.accuracy,
        status: payload.status,
        timestamp: payload.updatedAt,
        routeWaypoints: route?.waypoints,
        alternativePaths: route?.alternativePaths?.map((a) => ({
          id: a.id,
          waypoints: a.waypoints,
        })),
      });
    },
    [bus, busCode, persistAutoCheckpoint, route, routeStops, updateBusGps]
  );

  useEffect(() => {
    processIncomingGpsRef.current = processIncomingGpsPosition;
  }, [processIncomingGpsPosition]);

  // Đăng ký (hoặc tự khởi động lại) watchPosition khi bị Android/iOS treo sau TIMEOUT
  const registerGeoWatch = useCallback(
    (tripId: string) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      const id = navigator.geolocation.watchPosition(
        (position) => {
          processIncomingGpsPosition(position, tripId);
        },
        (err) => {
          let msg = 'Không thể lấy tín hiệu GPS.';
          if (err.code === err.PERMISSION_DENIED) {
            msg =
              'Bạn chưa cấp quyền Vị trí (Location). Hãy mở Cài đặt trình duyệt để cho phép truy cập GPS.';
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            msg =
              'Tín hiệu vệ tinh tạm yếu — hệ thống đang tự dò lại vị trí...';
          } else if (err.code === err.TIMEOUT) {
            msg = 'Hết thời gian chờ vệ tinh, đang tự động khởi động lại bộ thu GPS...';
            // Khởi động lại watchPosition thực sự sau 2s thay vì để treo im lặng
            setTimeout(() => {
              if (liveGpsActiveRef.current && activeTripIdRef.current === tripId) {
                registerGeoWatch(tripId);
              }
            }, 2000);
          }
          setGpsError(msg);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 2000,
          timeout: 15000,
        }
      );

      watchIdRef.current = id;
    },
    [processIncomingGpsPosition]
  );

  // Bắt đầu phát GPS thật ngoài đường (watchPosition + Watchdog chống treo + tự động nối tiếp phiên bị ngắt <= 15p + Wake Lock)
  const startRealGpsBroadcast = async (
    resumeTripId?: string,
    forceNewTrip = false
  ) => {
    if (!bus) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Trình duyệt trên thiết bị này không hỗ trợ Geolocation GPS.');
      pushToast({
        type: 'error',
        title: 'Thiết bị không hỗ trợ GPS',
        description: 'Vui lòng dùng nút Giả lập chạy thử để kiểm tra.',
      });
      return;
    }

    if (isInsecureHttp) {
      pushToast({
        type: 'warning',
        title: 'Cần truy cập qua HTTPS trên điện thoại',
        description:
          'Trình duyệt di động thường chặn GPS trên HTTP. Hãy mở ứng dụng qua đường dẫn HTTPS (Cloudflare Workers) để phát GPS ngoài đường.',
      });
    }

    // Dừng mô phỏng nếu đang bật để tránh đè tọa độ thật
    if (simRunning) {
      stopSimulation();
    }

    setGpsError(null);
    noiseFilterRef.current.reset();
    setFilterStats(INITIAL_FILTER_STATS);

    // Tự động nối tiếp phiên chuyến nếu xe vừa bị gián đoạn GPS / tắt bật lại trong vòng 15 phút
    let autoResumedFromRecent = false;
    let resolvedTripId = resumeTripId;
    let recentSeedTrail: GpsTrailPoint[] = [];

    if (!resolvedTripId && !forceNewTrip) {
      const recentTrip = tripHistoryService.findRecentResumableTrip(busCode, 15);
      if (recentTrip) {
        resolvedTripId = recentTrip.id;
        recentSeedTrail = recentTrip.path.filter((p) => !p.interpolated);
        autoResumedFromRecent = true;
      } else if (
        recoverableSession &&
        recoverableSession.busId === bus.id &&
        Date.now() - recoverableSession.startedAt <= 60 * 60 * 1000
      ) {
        resolvedTripId = recoverableSession.tripId;
        autoResumedFromRecent = true;
      }
    }

    const tripId = resolvedTripId || generateTripId(busCode);
    setActiveTripId(tripId);
    activeTripIdRef.current = tripId;
    setLiveGpsActive(true);
    liveGpsActiveRef.current = true;
    setRecoverableSession(null);
    lastGpsFixMsRef.current = Date.now();
    lastCheckpointMsRef.current = 0;
    lastCheckpointPtsRef.current = 0;

    if (resolvedTripId) {
      const remoteMerged = await liveGpsService.fetchRemoteHistory(busCode, tripId);
      const combinedPrior = mergeTrailPoints(remoteMerged, recentSeedTrail);
      if (combinedPrior.length > 0) {
        trailPointsRef.current = combinedPrior;
        setTrailPoints(combinedPrior);
      }
    } else {
      trailPointsRef.current = [];
      setTrailPoints([]);
    }

    if (typeof window !== 'undefined') {
      try {
        const sessionObj: SavedActiveGpsSession = {
          busId: bus.id,
          busCode,
          tripId,
          startedAt: Date.now(),
        };
        window.localStorage.setItem(
          ACTIVE_DRIVER_GPS_KEY,
          JSON.stringify(sessionObj)
        );
      } catch {
        // ignore
      }
    }

    if (bus.tripStatus !== 'in_progress') {
      await startTrip(bus.id);
    }

    const locked = await acquireWakeLock();
    pushToast({
      type: 'success',
      title: autoResumedFromRecent
        ? `Đã tự động nối tiếp chuyến đang chạy (${tripId})`
        : resumeTripId
          ? `Đang tiếp tục ghi GPS chuyến ${tripId}`
          : `Đang phát GPS thật cho ${busCode}`,
      description: autoResumedFromRecent
        ? 'Đoạn mất sóng GPS sẽ được tự động nối liền bằng đường phố thật OSRM (nét đứt tím) khi có tín hiệu mới.'
        : locked
          ? 'Đã bật Watchdog chống treo GPS & tự động lưu lịch sử mỗi 20s. Dùng "Màn hình tối OLED" hoặc App .apk để khóa màn hình!'
          : 'Đã bật Watchdog chống treo GPS & tự động lưu /history mỗi 20s. Hãy giữ màn hình bật hoặc tải App Android (.apk) nếu cần khóa máy bỏ túi.',
    });

    registerGeoWatch(tripId);

    // Watchdog 6 giây: tự kéo getCurrentPosition nếu watchPosition im lặng > 10s, và tự reset watch nếu > 22s
    if (watchdogTimerRef.current !== null) {
      clearInterval(watchdogTimerRef.current);
    }
    watchdogTimerRef.current = setInterval(() => {
      if (!liveGpsActiveRef.current) return;
      const silentMs = Date.now() - lastGpsFixMsRef.current;
      if (silentMs >= 10_000 && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (liveGpsActiveRef.current) {
              processIncomingGpsPosition(pos, tripId);
            }
          },
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 3000, timeout: 9000 }
        );
      }
      if (silentMs >= 22_000) {
        registerGeoWatch(tripId);
      }
      // Đảm bảo vẫn tự lưu checkpoint định kỳ kể cả khi tín hiệu thưa
      persistAutoCheckpoint(tripId, false);
    }, 6000);
  };

  const handleCopyTrackUrl = async () => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/track?bus=${encodeURIComponent(busCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTrackLink(true);
      pushToast({
        type: 'success',
        title: 'Đã sao chép đường dẫn theo dõi',
        description: `Mở link ${url} trên máy thứ 2 để xem xe chạy trực tiếp.`,
      });
      setTimeout(() => setCopiedTrackLink(false), 2500);
    } catch {
      pushToast({
        type: 'info',
        title: 'Link theo dõi trực tiếp',
        description: url,
      });
    }
  };

  // Lưu vệt GPS đang chạy thật ngoài đường thành Dữ liệu mẫu thật (Lịch sử luôn lưu GPS gốc sạch; Lộ trình tuyến dùng đường bám phố OSRM)
  const handleSaveRealGpsSample = async (syncAsRoutePath: boolean) => {
    if (!bus) return;
    const rawLatestTrail =
      trailPointsRef.current.length > 0 ? trailPointsRef.current : trailPoints;
    const roadDisplayTrail =
      snappedTrailRef.current.length >= 2
        ? snappedTrailRef.current
        : rawLatestTrail;
    setSavingFieldSample(true);
    try {
      const saved = await saveTripSnapshot({
        busId: bus.id,
        tripId: activeTripId || lastLivePayload?.tripId || undefined,
        trailPoints: rawLatestTrail,
        source:
          isThisBusSimulating && !liveGpsActive && filterStats.acceptedCount === 0
            ? 'simulated'
            : 'real_gps',
      });
      if (syncAsRoutePath && bus.routeId && roadDisplayTrail.length >= 2) {
        await updateRouteWaypoints(
          bus.routeId,
          roadDisplayTrail.map((p) => ({ lat: p.lat, lng: p.lng }))
        );
      } else if (syncAsRoutePath && bus.routeId && saved && saved.path.length >= 2) {
        await updateRouteWaypoints(
          bus.routeId,
          saved.path.map((p) => ({ lat: p.lat, lng: p.lng }))
        );
      }
    } finally {
      setSavingFieldSample(false);
    }
  };

  // Chấm vị trí GPS thực tế đang đứng ngoài đường làm Trạm dừng mới cho tuyến
  const handlePinCurrentPositionAsStop = async () => {
    if (!bus || !bus.routeId) {
      pushToast({
        type: 'error',
        title: 'Xe chưa được gắn tuyến đường',
        description: 'Vui lòng nhờ Admin gắn tuyến cho xe trước khi ghi trạm.',
      });
      return;
    }

    const resolveCoord = async (): Promise<{ lat: number; lng: number } | null> => {
      if (lastLivePayload) {
        return { lat: lastLivePayload.lat, lng: lastLivePayload.lng };
      }
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        return new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                lat: Number(pos.coords.latitude.toFixed(6)),
                lng: Number(pos.coords.longitude.toFixed(6)),
              }),
            () => resolve({ lat: bus.currentLat, lng: bus.currentLng }),
            { enableHighAccuracy: true, timeout: 8000 }
          );
        });
      }
      return { lat: bus.currentLat, lng: bus.currentLng };
    };

    setPinningCurrentStop(true);
    try {
      const pt = await resolveCoord();
      if (!pt) return;
      const geo = await reverseGeocodePoint(pt.lat, pt.lng);
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}`;
      const pickupCount = routeStops.filter((s) => !s.isSchool).length;

      await createStop({
        routeId: bus.routeId,
        name: geo?.name ?? `Trạm thực tế #${pickupCount + 1}`,
        address:
          geo?.address ??
          `Tọa độ GPS thực tế (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})`,
        lat: pt.lat,
        lng: pt.lng,
        orderIndex: pickupCount + 1,
        scheduledTime: hhmm,
        isSchool: false,
      });
    } finally {
      setPinningCurrentStop(false);
    }
  };

  const currentStop = routeStops[bus?.currentStopIndex ?? 0];
  const isThisBusSimulating =
    simRunning && (simTargetBusId === null || simTargetBusId === bus?.id);

  const driverRouteDeviation = useMemo(() => {
    if (!bus) return null;
    return evaluateRouteDeviation(
      {
        lat: lastLivePayload?.lat ?? bus.currentLat,
        lng: lastLivePayload?.lng ?? bus.currentLng,
      },
      route,
      routeStops
    );
  }, [bus, lastLivePayload?.lat, lastLivePayload?.lng, route, routeStops]);

  // Theo dõi tốc độ giới hạn thật trên đoạn đường Tài xế đang chạy (OSM / TT38) + nhắc giọng nói rảnh tay khi vượt tốc
  const driverRoadSpeed = useLiveRoadSpeed({
    lat: lastLivePayload?.lat ?? bus?.currentLat,
    lng: lastLivePayload?.lng ?? bus?.currentLng,
    speedKmh: lastLivePayload?.speedKmh ?? bus?.speedKmh ?? 0,
    isBusRunning: Boolean(
      bus && (liveGpsActive || isThisBusSimulating || bus.tripStatus === 'in_progress')
    ),
    routeStops,
    enabled: Boolean(bus),
  });

  const lastOverspeedVoiceAtRef = useRef<number>(0);
  useEffect(() => {
    if (!bus) return;
    const isSim = isThisBusSimulating && !liveGpsActive;
    const src: 'real_gps' | 'simulated' = isSim ? 'simulated' : 'real_gps';
    if (driverRoadSpeed.compliance.state === 'overspeed') {
      void safetyService.recordSafetyEvent({
        type: 'overspeed',
        busId: bus.id,
        busCode,
        busPlate: bus.plateNumber,
        driverName: bus.driverName,
        routeName: route?.name ?? 'Chưa phân tuyến',
        lat: lastLivePayload?.lat ?? bus.currentLat,
        lng: lastLivePayload?.lng ?? bus.currentLng,
        roadName: driverRoadSpeed.roadInfo?.roadName ?? 'Chưa xác định',
        address: driverRoadSpeed.roadInfo?.address ?? '',
        speedKmh: driverRoadSpeed.compliance.speedKmh,
        speedLimitKmh: driverRoadSpeed.compliance.limitKmh,
        excessKmh: Math.max(0, driverRoadSpeed.compliance.deltaKmh),
        zoneName: driverRoadSpeed.roadInfo?.customZoneName,
        source: src,
      });

      const now = Date.now();
      if (now - lastOverspeedVoiceAtRef.current < 15_000) return;
      lastOverspeedVoiceAtRef.current = now;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utter = new SpeechSynthesisUtterance(
            `Chú ý, xe đang vượt quá tốc độ cho phép ${driverRoadSpeed.compliance.limitKmh} kilômét trên giờ`
          );
          utter.lang = 'vi-VN';
          utter.rate = 1.05;
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(utter);
        } catch {
          // ignore speech errors
        }
      }
    } else if (driverRoadSpeed.compliance.state === 'unexpected_stop') {
      void safetyService.recordSafetyEvent({
        type: 'unexpected_stop',
        busId: bus.id,
        busCode,
        busPlate: bus.plateNumber,
        driverName: bus.driverName,
        routeName: route?.name ?? 'Chưa phân tuyến',
        lat: lastLivePayload?.lat ?? bus.currentLat,
        lng: lastLivePayload?.lng ?? bus.currentLng,
        roadName: driverRoadSpeed.roadInfo?.roadName ?? 'Chưa xác định',
        address: driverRoadSpeed.roadInfo?.address ?? '',
        speedKmh: 0,
        speedLimitKmh: driverRoadSpeed.compliance.limitKmh,
        excessKmh: 0,
        dwellDurationSec: driverRoadSpeed.stoppedDurationSec,
        zoneName: driverRoadSpeed.roadInfo?.customZoneName,
        source: src,
      });
    }
  }, [
    bus,
    busCode,
    route?.name,
    isThisBusSimulating,
    liveGpsActive,
    lastLivePayload?.lat,
    lastLivePayload?.lng,
    driverRoadSpeed.compliance.state,
    driverRoadSpeed.compliance.speedKmh,
    driverRoadSpeed.compliance.limitKmh,
    driverRoadSpeed.compliance.deltaKmh,
    driverRoadSpeed.stoppedDurationSec,
    driverRoadSpeed.roadInfo?.roadName,
    driverRoadSpeed.roadInfo?.address,
    driverRoadSpeed.roadInfo?.customZoneName,
  ]);

  // Các yêu cầu xác nhận nhanh từ Phụ huynh / Quản trị gửi tới xe này chưa trả lời
  const pendingDriverReasonTickets = useMemo(() => {
    if (!bus) return [];
    return supportTickets.filter(
      (t) =>
        t.target === 'driver' &&
        t.busId === bus.id &&
        t.status !== 'resolved' &&
        t.senderRole !== 'driver'
    );
  }, [supportTickets, bus]);

  const handleQuickDriverReasonReply = async (
    ticketId: string,
    reasonText: string,
    alsoReportCritical = false
  ) => {
    if (!bus || replyingTicketId) return;
    setReplyingTicketId(ticketId);
    try {
      const addr = driverRoadSpeed.roadInfo?.address
        ? ` (tại ${driverRoadSpeed.roadInfo.address})`
        : '';
      await replySupportTicket({
        ticketId,
        senderName: `TX. ${bus.driverName}`,
        senderRole: 'driver',
        message: `${reasonText}${addr}.`,
        nextStatus: 'resolved',
      });
      if (alsoReportCritical) {
        await reportIncident({
          busId: bus.id,
          type: 'breakdown',
          severity: 'critical',
          title: `Tài xế báo sự cố khẩn: ${bus.plateNumber}`,
          description: `${reasonText}${addr}. Đề nghị Văn phòng điều hành hỗ trợ ngay.`,
          locationName:
            driverRoadSpeed.roadInfo?.address ??
            `${(lastLivePayload?.lat ?? bus.currentLat).toFixed(5)}, ${(lastLivePayload?.lng ?? bus.currentLng).toFixed(5)}`,
        });
      }
      pushToast({
        type: 'success',
        title: 'Đã gửi xác nhận 1 chạm tới Phụ huynh & Admin!',
        description: reasonText,
      });
    } finally {
      setReplyingTicketId(null);
    }
  };

  const driverDeviationLines = useMemo(() => {
    if (
      !bus ||
      !driverRouteDeviation?.isOffRoute ||
      !driverRouteDeviation.nearestPointOnRoute
    ) {
      return [];
    }
    return [
      {
        busId: bus.id,
        from: {
          lat: lastLivePayload?.lat ?? bus.currentLat,
          lng: lastLivePayload?.lng ?? bus.currentLng,
        },
        to: driverRouteDeviation.nearestPointOnRoute,
        meters: driverRouteDeviation.deviationMeters,
      },
    ];
  }, [
    bus,
    lastLivePayload?.lat,
    lastLivePayload?.lng,
    driverRouteDeviation,
  ]);

  // Tính dự đoán ETA đến trạm tiếp theo & tốc độ đo thực tế (Hiện tại / TB / Max / Quãng đường đã đi)
  const driverEtaBundle = useMemo(() => {
    if (!bus || routeStops.length === 0) return null;
    const pos = {
      lat: lastLivePayload?.lat ?? bus.currentLat,
      lng: lastLivePayload?.lng ?? bus.currentLng,
    };
    const liveSpeed = lastLivePayload?.speedKmh ?? bus.speedKmh;
    return estimateMultiStopEtas({
      busPos: pos,
      liveSpeedKmh: liveSpeed,
      trailPoints,
      stops: routeStops.map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        orderIndex: s.orderIndex,
        scheduledTime: s.scheduledTime,
        isSchool: s.isSchool,
      })),
      currentStopIndex: bus.currentStopIndex,
      busTripStatus: bus.tripStatus,
      manualFallbackSpeedKmh: 28,
      nowMs,
      sequentialChain: true,
    });
  }, [
    bus,
    lastLivePayload?.lat,
    lastLivePayload?.lng,
    lastLivePayload?.speedKmh,
    routeStops,
    trailPoints,
    nowMs,
  ]);

  const driverEtaByStopId = useMemo(
    () =>
      new Map(
        (driverEtaBundle?.estimates ?? []).map((est) => [est.stopId, est])
      ),
    [driverEtaBundle]
  );

  const nextUpcomingStopEta = useMemo(() => {
    if (!driverEtaBundle) return null;
    return (
      driverEtaBundle.estimates.find((e) => e.status !== 'passed') ??
      driverEtaBundle.estimates[driverEtaBundle.estimates.length - 1] ??
      null
    );
  }, [driverEtaBundle]);

  const measuredTripStats = useMemo(() => {
    const distanceKm = getPolylineLengthKm(trailPoints);
    const movingSpeeds = trailPoints
      .map((p) => p.speedKmh)
      .filter((v) => typeof v === 'number' && v >= 2);
    const avgSpeedKmh =
      movingSpeeds.length > 0
        ? Number(
            (
              movingSpeeds.reduce((sum, v) => sum + v, 0) / movingSpeeds.length
            ).toFixed(1)
          )
        : 0;
    const maxSpeedKmh =
      trailPoints.length > 0
        ? Number(Math.max(0, ...trailPoints.map((p) => p.speedKmh)).toFixed(1))
        : 0;
    return { distanceKm, avgSpeedKmh, maxSpeedKmh };
  }, [trailPoints]);

  if (!bus) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 text-center text-sm text-slate-500">
        Hiện chưa có xe buýt nào trong hệ thống. Vui lòng thêm xe tại trang Quản trị viên.
      </div>
    );
  }

  const busStatusMeta = BUS_STATUS_META[bus.status];
  const tripStatusMeta = TRIP_STATUS_META[bus.tripStatus];

  const countWaiting = routeStudents.filter(
    (s) => s.attendanceStatus === 'waiting'
  ).length;
  const countBoarded = routeStudents.filter(
    (s) => s.attendanceStatus === 'boarded'
  ).length;
  const countDropped = routeStudents.filter(
    (s) => s.attendanceStatus === 'dropped_off'
  ).length;
  const countAbsent = routeStudents.filter(
    (s) => s.attendanceStatus === 'absent'
  ).length;

  const rejectedTotal =
    filterStats.rejectedAccuracy +
    filterStats.rejectedJitter +
    filterStats.rejectedSpike;

  const accuracyBadge = lastLivePayload
    ? lastLivePayload.accuracy <= 18
      ? { label: `±${lastLivePayload.accuracy}m • Rất tốt`, cls: 'bg-emerald-500/20 text-emerald-300' }
      : lastLivePayload.accuracy <= 45
        ? { label: `±${lastLivePayload.accuracy}m • Ổn định`, cls: 'bg-amber-500/20 text-amber-300' }
        : { label: `±${lastLivePayload.accuracy}m • Tín hiệu yếu`, cls: 'bg-rose-500/20 text-rose-300' }
    : null;

  const handleIncidentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const locationText =
      incLocation.trim() ||
      (currentStop
        ? `Gần trạm ${currentStop.name}`
        : `${bus.currentLat.toFixed(4)}, ${bus.currentLng.toFixed(4)}`);

    const parsed = incidentFormSchema.safeParse({
      busId: bus.id,
      type: incType,
      severity: incSeverity,
      title: incTitle,
      description: incDescription,
      locationName: locationText,
    });

    if (!parsed.success) {
      setIncErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Chưa thể gửi cảnh báo sự cố',
        description: 'Vui lòng kiểm tra lại tiêu đề và nội dung mô tả.',
      });
      return;
    }

    setSendingInc(true);
    try {
      await reportIncident(parsed.data);
      setIncDescription('');
      setIncErrors({});
    } finally {
      setSendingInc(false);
    }
  };

  const driverTabTitle =
    activeTab === 'trip'
      ? 'Điều khiển chuyến & Phát GPS'
      : activeTab === 'attendance'
        ? 'Điểm danh học sinh'
        : activeTab === 'map'
          ? 'Bản đồ dẫn đường Tài xế'
          : 'Liên hệ Admin & Sự cố';

  return (
    <div
      data-ai-section={`driver-${activeTab}`}
      data-ai-title={driverTabTitle}
      className="mx-auto min-h-[calc(100vh-4.5rem)] max-w-lg px-3 pt-4 pb-24 sm:px-4"
    >
      {/* CẢNH BÁO HTTPS BẮT BUỘC CHO GEOLOCATION TRÊN ĐIỆN THOẠI */}
      {isInsecureHttp && (
        <div className="mb-3 flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-rose-950 shadow-2xs">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div className="text-xs leading-relaxed">
            <p className="font-extrabold text-rose-800">
              Cảnh báo kết nối không an toàn (HTTP)
            </p>
            <p className="mt-0.5">
              Trình duyệt điện thoại yêu cầu giao thức <strong>HTTPS</strong> để
              đọc GPS thật ngoài đường. Vui lòng mở ứng dụng qua đường dẫn{' '}
              <strong>HTTPS</strong> hoặc{' '}
              <code className="font-mono">localhost</code> để kiểm thử.
            </p>
          </div>
        </div>
      )}

      {/* KHÔI PHỤC PHIÊN PHÁT GPS BỊ GIÁN ĐOẠN (DO TẮT MÀN HÌNH / RELOAD) */}
      {recoverableSession && !liveGpsActive && (
        <div className="mb-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 text-emerald-950 shadow-2xs">
          <p className="text-xs font-extrabold text-emerald-900">
            Phát hiện chuyến GPS chưa kết thúc ({recoverableSession.tripId})
          </p>
          <p className="mt-0.5 text-[11.5px] text-emerald-800">
            Đã lưu sẵn {trailPoints.length} điểm ({measuredTripStats.distanceKm.toFixed(2)} km). Bạn có thể bấm tiếp tục ghi tiếp hành trình này hoặc lưu ngay vào Lịch sử.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void startRealGpsBroadcast(recoverableSession.tripId)}
              className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Tiếp tục ghi GPS
            </button>
            <button
              type="button"
              onClick={() => {
                void handleSaveRealGpsSample(false);
                setRecoverableSession(null);
                if (typeof window !== 'undefined') {
                  window.localStorage.removeItem(ACTIVE_DRIVER_GPS_KEY);
                }
              }}
              className="rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
            >
              Lưu vào Lịch sử
            </button>
          </div>
        </div>
      )}

      {/* PHẢN HỒI NHANH 1 CHẠM KHI PHỤ HUYNH / ADMIN YÊU CẦU XÁC NHẬN LÝ DO LỆCH TUYẾN / TRỄ GIỜ */}
      {pendingDriverReasonTickets.length > 0 && (
        <div
          role="region"
          aria-label="Phản hồi nhanh 1 chạm cho Phụ huynh"
          className="mb-3 rounded-2xl border-2 border-violet-400 bg-violet-50 p-4 shadow-sm"
        >
          {(() => {
            const ticket = pendingDriverReasonTickets[0];
            const isBusy = replyingTicketId === ticket.id;
            return (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-600 px-2.5 py-0.5 text-[10.5px] font-extrabold text-white">
                      <Send className="h-3 w-3" />
                      Yêu cầu xác nhận từ{' '}
                      {ticket.senderRole === 'parent' ? 'Phụ huynh' : 'Quản trị'} (
                      {pendingDriverReasonTickets.length})
                    </span>
                    <p className="mt-1.5 text-xs font-extrabold text-violet-950">
                      {ticket.senderName}
                      {ticket.studentName ? ` (bé ${ticket.studentName})` : ''}:{' '}
                      {ticket.subject}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-violet-900/90">
                      {ticket.message}
                    </p>
                  </div>
                </div>

                <p className="mt-2.5 text-[10.5px] font-bold text-violet-800">
                  Chạm 1 nút để phản hồi an toàn khi dừng đèn đỏ (không cần gõ chữ):
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs font-extrabold">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleQuickDriverReasonReply(
                        ticket.id,
                        'Đang đi đường tránh kẹt xe / ùn tắc, các bé trên xe đều an toàn'
                      )
                    }
                    className="flex min-h-12 items-center justify-center rounded-xl border border-amber-300 bg-amber-100 px-2.5 py-2 text-center text-amber-950 transition hover:bg-amber-200 active:scale-[0.98] disabled:opacity-50"
                  >
                    🚦 Tránh kẹt xe
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleQuickDriverReasonReply(
                        ticket.id,
                        'Đoạn đường cũ đang ngập nước / cấm tạm thời, xe phải vòng đường phụ'
                      )
                    }
                    className="flex min-h-12 items-center justify-center rounded-xl border border-sky-300 bg-sky-100 px-2.5 py-2 text-center text-sky-950 transition hover:bg-sky-200 active:scale-[0.98] disabled:opacity-50"
                  >
                    🚧 Đường ngập / cấm
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleQuickDriverReasonReply(
                        ticket.id,
                        'Xe đang quay lại đúng hành lang tuyến, dự kiến về đúng lộ trình sau ít phút'
                      )
                    }
                    className="flex min-h-12 items-center justify-center rounded-xl border border-emerald-300 bg-emerald-100 px-2.5 py-2 text-center text-emerald-950 transition hover:bg-emerald-200 active:scale-[0.98] disabled:opacity-50"
                  >
                    🔄 Đang quay lại tuyến
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleQuickDriverReasonReply(
                        ticket.id,
                        'Xe đang gặp sự cố kỹ thuật / cần Văn phòng điều hành hỗ trợ khẩn',
                        true
                      )
                    }
                    className="flex min-h-12 items-center justify-center rounded-xl border border-rose-300 bg-rose-600 px-2.5 py-2 text-center text-white transition hover:bg-rose-700 active:scale-[0.98] disabled:opacity-50"
                  >
                    🆘 Cần hỗ trợ khẩn
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* CẢNH BÁO TỰ ĐỘNG KHI XE ĐI LỆCH TUYẾN QUY ĐỊNH */}
      {driverRouteDeviation?.isOffRoute && (
        <div
          role="alert"
          data-alert-banner="true"
          className="mb-3 flex items-start justify-between gap-2.5 rounded-2xl border-2 border-orange-400 bg-orange-600 p-3.5 text-white shadow-sm"
        >
          <div className="flex items-start gap-2.5 text-xs leading-relaxed">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 animate-pulse" />
            <div>
              <p className="font-extrabold uppercase">
                Cảnh báo xe đang lệch tuyến (+{driverRouteDeviation.deviationMeters}m)!
              </p>
              <p className="mt-0.5 text-orange-50">
                Vị trí hiện tại cách hành lang tuyến {route?.code ?? ''} vượt ngưỡng{' '}
                {driverRouteDeviation.thresholdMeters}m. Hãy quay lại đúng lộ trình đón học sinh.
              </p>
            </div>
          </div>
          {busSimModes[bus.id] === 'off_route' && (
            <button
              type="button"
              onClick={() => setBusSimMode(bus.id, 'normal')}
              className="shrink-0 rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-orange-700"
            >
              Về tuyến
            </button>
          )}
        </div>
      )}

      {/* Header chọn tài xế / xe buýt */}
      <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-400">
              {busCode}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                liveTransport === 'firebase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-sky-200 bg-sky-50 text-sky-700'
              )}
            >
              <Wifi className="h-3 w-3" />
              {liveTransport === 'firebase' ? 'Firebase RTDB' : 'Demo Realtime'}
            </span>
          </div>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
              busStatusMeta.bg,
              busStatusMeta.text,
              busStatusMeta.border
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', busStatusMeta.dot)} />
            {busStatusMeta.label}
          </span>
        </div>

        <div className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
          <p className="text-[11px] font-semibold text-slate-500">
            Xe buýt phân công cho tài xế
          </p>
          <p className="mt-0.5 text-sm font-extrabold text-slate-900">
            [{busCode}] {bus.plateNumber} — TX. {bus.driverName}
          </p>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
          <span className="truncate font-medium">
            {route?.name ?? 'Chưa phân tuyến'}
          </span>
          <span className="shrink-0 font-mono font-bold text-slate-800">
            {route?.startTime} – {route?.endTime}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
          <Link
            href="/history"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-amber-50 hover:border-amber-300"
          >
            <History className="h-3.5 w-3.5 text-amber-600" />
            <span>Lịch sử chuyến</span>
          </Link>
          <QuickCallButton
            target={{
              name: 'Văn phòng Điều hành (Admin)',
              phone: SCHOOL_INFO.hotline,
              roleLabel: 'Hotline điều phối nhà trường',
              calleeRole: 'admin',
              busId: bus.id,
              smsBody: `TX. ${bus.driverName} (${bus.plateNumber}) liên hệ Văn phòng điều hành.`,
            }}
            label="Gọi Admin"
            showPhone={false}
            variant="subtle"
            className="py-2"
          />
          <Link
            href="/install"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
            <span>Tải App</span>
          </Link>
        </div>
      </div>

      {/* TAB 1: PHÁT GPS & ĐIỀU KHIỂN CHUYẾN ĐI */}
      {activeTab === 'trip' && (
        <div className="space-y-4">
          {/* Bảng điều khiển Phát GPS Trực Tiếp Ngoài Đường */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-md">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                      liveGpsActive
                        ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300'
                        : tripStatusMeta.bg +
                            ' ' +
                            tripStatusMeta.text +
                            ' ' +
                            tripStatusMeta.border
                    )}
                  >
                    <Radio
                      className={cn(
                        'h-3 w-3',
                        (liveGpsActive || isThisBusSimulating) && 'animate-pulse'
                      )}
                    />
                    {liveGpsActive
                      ? 'ĐANG PHÁT GPS THẬT'
                      : isThisBusSimulating
                        ? 'ĐANG GIẢ LẬP GPS'
                        : tripStatusMeta.label}
                  </span>
                  {accuracyBadge && (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold',
                        accuracyBadge.cls
                      )}
                    >
                      {accuracyBadge.label}
                    </span>
                  )}
                </div>
                <h1 className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-white">
                  {bus.plateNumber}
                </h1>
                <p className="text-xs text-slate-400">
                  Mã phát sóng: <strong className="font-mono text-slate-200">{busCode}</strong>
                  {activeTripId && (
                    <>
                      {' '}• Chuyến:{' '}
                      <span className="font-mono text-slate-300">
                        {activeTripId}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <div className="rounded-xl bg-slate-800 px-3 py-2 text-right">
                <p className="text-[10px] font-semibold uppercase text-slate-400">
                  Tốc độ
                </p>
                <p
                  className={cn(
                    'font-mono text-xl font-extrabold',
                    driverRoadSpeed.compliance.severity === 'danger'
                      ? 'text-rose-400'
                      : driverRoadSpeed.compliance.severity === 'warning'
                        ? 'text-amber-300'
                        : 'text-amber-400'
                  )}
                >
                  {lastLivePayload?.speedKmh ?? bus.speedKmh}
                  <span className="ml-0.5 text-[11px] font-normal text-slate-400">
                    km/h
                  </span>
                </p>
              </div>
            </div>

            {/* Biển giới hạn tốc độ đoạn đường thật kiểu Google Maps cho Tài xế */}
            <div className="mt-3">
              <SpeedLimitWidget
                roadInfo={driverRoadSpeed.roadInfo}
                loadingRoad={driverRoadSpeed.loadingRoad}
                compliance={driverRoadSpeed.compliance}
                busPlate={bus.plateNumber}
                theme="dark"
                compact
              />
            </div>

            {/* Chỉ số Telemetry trực tiếp */}
            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-800/85 p-3 text-center">
              <div>
                <p className="text-[10.5px] text-slate-400">Hướng đi</p>
                <p className="mt-0.5 flex items-center justify-center gap-1 text-xs font-bold text-white">
                  <Compass className="h-3.5 w-3.5 text-amber-400" />
                  {formatCompassDirection(lastLivePayload?.heading ?? bus.heading)}{' '}
                  ({lastLivePayload?.heading ?? bus.heading}°)
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Điểm vệt GPS</p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-emerald-400">
                  {trailPoints.length}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] text-slate-400">Trên xe</p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-amber-400">
                  {countBoarded}/{routeStudents.length} HS
                </p>
              </div>
            </div>

            {/* Hiển thị lỗi GPS nếu có */}
            {gpsError && (
              <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/70 p-3 text-xs text-rose-200">
                {gpsError}
              </div>
            )}

            {/* Nút hành động chính: Bắt đầu / Kết thúc chuyến & Phát GPS thật ngoài đường */}
            <div className="mt-4 grid grid-cols-1 gap-2.5">
              {bus.tripStatus !== 'in_progress' && (
                <button
                  type="button"
                  onClick={() => void startTrip(bus.id)}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-extrabold text-slate-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.99]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>
                    {bus.tripStatus === 'completed'
                      ? 'Khởi động chuyến xe mới'
                      : 'Bắt đầu chuyến xe'}
                  </span>
                </button>
              )}

              {!liveGpsActive ? (
                <button
                  type="button"
                  onClick={() => void startRealGpsBroadcast()}
                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3.5 text-base font-extrabold text-slate-950 shadow-sm transition hover:bg-emerald-400 active:scale-[0.99]"
                >
                  <Radio className="h-5 w-5" />
                  <span>Bắt đầu phát GPS thật ngoài đường</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void stopRealGpsBroadcast(false)}
                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3.5 text-base font-extrabold text-white shadow-sm transition hover:bg-rose-500 active:scale-[0.99]"
                >
                  <Square className="h-5 w-5 fill-current" />
                  <span>Tạm dừng phát GPS thật</span>
                </button>
              )}

              {/* Hàng nút phụ: Giả lập chạy thử + Giữ sáng màn hình */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (liveGpsActive) {
                      void stopRealGpsBroadcast(false);
                    }
                    toggleSimulation(bus.id);
                  }}
                  className={cn(
                    'flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition sm:text-sm',
                    isThisBusSimulating
                      ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                      : 'bg-slate-800 text-amber-300 ring-1 ring-amber-400/40 hover:bg-slate-700'
                  )}
                >
                  {isThisBusSimulating ? (
                    <>
                      <Pause className="h-4 w-4" />
                      <span>Dừng giả lập</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" />
                      <span>Giả lập chạy thử</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (wakeLockEnabled) {
                      void releaseWakeLock();
                    } else {
                      void acquireWakeLock().then((ok) => {
                        if (!ok) {
                          pushToast({
                            type: 'info',
                            title: 'Trình duyệt chưa hỗ trợ Wake Lock',
                            description:
                              'Hãy chỉnh thời gian tự tắt màn hình lâu hơn khi test ngoài đường.',
                          });
                        }
                      });
                    }
                  }}
                  className={cn(
                    'flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition sm:text-sm',
                    wakeLockEnabled
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  )}
                >
                  <Sun className="h-4 w-4" />
                  <span>
                    {wakeLockEnabled
                      ? 'Sáng màn hình: BẬT'
                      : wakeLockSupported
                        ? 'Giữ sáng màn hình'
                        : 'Không hỗ trợ'}
                  </span>
                </button>
              </div>

              {/* Nút Màn hình tối tiết kiệm pin (giữ GPS chạy ổn định khi đi ngoài đường) */}
              <button
                type="button"
                onClick={() => {
                  if (!wakeLockEnabled) {
                    void acquireWakeLock();
                  }
                  setBatterySaverHud(true);
                }}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3.5 py-2 text-xs font-bold text-indigo-200 transition hover:bg-indigo-500/25"
              >
                <Moon className="h-4 w-4 text-indigo-300" />
                <span>Màn hình tối tiết kiệm pin (Giữ GPS không bị OS ngắt)</span>
              </button>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-[11px] leading-relaxed text-slate-300">
                <p>
                  <strong className="text-amber-300">Lưu ý chạy ngoài đường:</strong>{' '}
                  Trình duyệt web sẽ tạm ngủ GPS nếu khóa tắt hẳn màn hình lâu. Hãy dùng{' '}
                  <strong>Giữ sáng</strong>, <strong>Màn hình tối tiết kiệm pin</strong>, hoặc cài{' '}
                  <strong className="text-emerald-300">App Android gốc (.apk)</strong> để khóa màn hình vẫn ghi GPS liên tục 100% ({offlineQueuedCount} gói chờ đồng bộ).
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <a
                    href="/downloads/school-bus-driver.apk"
                    download="school-bus-driver.apk"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 transition hover:bg-emerald-400"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Tải App Android (.apk) chạy GPS khi tắt màn hình</span>
                  </a>
                  <Link
                    href="/install#android-apk"
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-800"
                  >
                    <span>Hướng dẫn cài</span>
                    <ExternalLink className="h-3 w-3 text-emerald-400" />
                  </Link>
                </div>
              </div>

              {/* Thanh chọn tốc độ & kịch bản kiểm thử thiết bị khi đang giả lập */}
              {isThisBusSimulating && (
                <div className="space-y-2 rounded-xl bg-slate-800/90 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">Tốc độ giả lập GPS:</span>
                    <div className="flex gap-1">
                      {([1, 2, 5] as SimulationSpeed[]).map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => setSimSpeed(spd)}
                          className={cn(
                            'rounded-lg px-2.5 py-1 font-bold',
                            simSpeed === spd
                              ? 'bg-amber-500 text-slate-950'
                              : 'text-slate-300 hover:bg-slate-700'
                          )}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 border-t border-slate-700/80 pt-2 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setBusSimMode(bus.id, 'normal')}
                      className={cn(
                        'rounded-lg py-1.5 transition',
                        (busSimModes[bus.id] ?? 'normal') === 'normal'
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-700'
                      )}
                    >
                      Đúng tuyến
                    </button>
                    <button
                      type="button"
                      onClick={() => setBusSimMode(bus.id, 'off_route')}
                      className={cn(
                        'rounded-lg py-1.5 transition',
                        busSimModes[bus.id] === 'off_route'
                          ? 'bg-orange-500 text-white'
                          : 'bg-orange-500/20 text-orange-200 hover:bg-orange-500/30'
                      )}
                    >
                      Thử lệch tuyến
                    </button>
                    <button
                      type="button"
                      onClick={() => setBusSimMode(bus.id, 'disconnected')}
                      className={cn(
                        'rounded-lg py-1.5 transition',
                        busSimModes[bus.id] === 'disconnected'
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                      )}
                    >
                      Thử mất GPS
                    </button>
                  </div>
                </div>
              )}

              {/* Kết thúc chuyến tại trường */}
              {bus.tripStatus === 'in_progress' && (
                <button
                  type="button"
                  onClick={() => setConfirmEndTrip(true)}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-2.5 text-xs font-bold text-slate-200 transition hover:bg-slate-800"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>Kết thúc chuyến &amp; lưu hành trình vào lịch sử</span>
                </button>
              )}

              {/* Công cụ thu thập dữ liệu mẫu thực tế ngoài đường */}
              <div className="mt-1 rounded-xl border border-slate-700/80 bg-slate-800/60 p-3">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-amber-300">
                    Ghi dữ liệu mẫu thực tế ngoài đường
                  </span>
                  <span className="font-mono text-slate-300">
                    {getPolylineLengthKm(trailPoints).toFixed(2)} km •{' '}
                    {trailPoints.length} điểm
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={pinningCurrentStop}
                    onClick={() => void handlePinCurrentPositionAsStop()}
                    className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-2 text-[11.5px] font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {pinningCurrentStop
                        ? 'Đang ghim trạm...'
                        : 'Ghim vị trí này làm Trạm'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={savingFieldSample}
                    onClick={() => void handleSaveRealGpsSample(true)}
                    className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-2 text-[11.5px] font-bold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    <BookmarkCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {savingFieldSample
                        ? 'Đang lưu...'
                        : 'Lưu vệt GPS làm mẫu tuyến'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Bộ lọc nhiễu GPS (hiển thị khi đã nhận tín hiệu thật) */}
            {(liveGpsActive || filterStats.totalReceived > 0) && (
              <div className="mt-4 rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 text-[11.5px]">
                <div className="flex items-center justify-between text-slate-300">
                  <span className="flex items-center gap-1.5 font-bold text-emerald-400">
                    <Filter className="h-3.5 w-3.5" />
                    Bộ lọc nhiễu GPS đang hoạt động
                  </span>
                  <span className="font-mono text-slate-400">
                    Nhận: {filterStats.totalReceived} • Phát:{' '}
                    <strong className="text-white">
                      {filterStats.acceptedCount}
                    </strong>{' '}
                    • Lọc: <strong className="text-amber-400">{rejectedTotal}</strong>
                  </span>
                </div>
                {filterStats.lastRejectReason && (
                  <p className="mt-1 text-[11px] text-amber-300/90">
                    Gần nhất: {filterStats.lastRejectReason}
                  </p>
                )}
                <p className="mt-1 flex items-center justify-between text-[11px] text-emerald-300/90">
                  <span>Watchdog chống treo GPS + Tự động lưu /history mỗi 20s</span>
                  {lastCheckpointAt && (
                    <span className="font-mono text-emerald-200">
                      Đã lưu lúc {formatTime(new Date(lastCheckpointAt).toISOString())}
                    </span>
                  )}
                </p>
              </div>
            )}
          </div>

          {/* CARD DỰ ĐOÁN ETA ĐẾN TRẠM TIẾP THEO & TỐC ĐỘ ĐO THỰC TẾ */}
          {driverEtaBundle && nextUpcomingStopEta && (
            <div className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50 via-white to-amber-50/50 p-4 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase text-white">
                    <Navigation className="h-3 w-3" />
                    Trạm tiếp theo (#{nextUpcomingStopEta.orderIndex})
                  </span>
                  <h2 className="mt-1.5 truncate text-base font-extrabold text-slate-900">
                    {nextUpcomingStopEta.stopName}
                  </h2>
                  <p className="text-[11px] font-medium text-slate-500">
                    {driverEtaBundle.speedInfo.sourceLabel} ({driverEtaBundle.speedInfo.speedKmh} km/h)
                  </p>
                </div>
                <div className="shrink-0 rounded-xl bg-slate-900 px-3 py-2 text-right text-white">
                  <p className="text-[10px] font-bold uppercase text-amber-300">
                    Dự đoán đến
                  </p>
                  <p className="font-mono text-lg font-extrabold text-white">
                    {nextUpcomingStopEta.etaMinutes === 0
                      ? 'Sắp tới'
                      : `~${nextUpcomingStopEta.etaMinutes} phút`}
                  </p>
                  <p className="font-mono text-[10.5px] text-slate-300">
                    {nextUpcomingStopEta.distanceMeters < 1000
                      ? `${nextUpcomingStopEta.distanceMeters} m`
                      : `${nextUpcomingStopEta.distanceKm.toFixed(2)} km`}{' '}
                    • {nextUpcomingStopEta.estimatedArrivalTime}
                  </p>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2">
                  <p className="text-[10px] font-semibold text-slate-500">Hiện tại</p>
                  <p className="mt-0.5 font-mono text-sm font-extrabold text-amber-600">
                    {lastLivePayload?.speedKmh ?? bus.speedKmh}
                    <span className="ml-0.5 text-[9.5px] font-normal text-slate-400">km/h</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2">
                  <p className="text-[10px] font-semibold text-slate-500">Tốc độ TB</p>
                  <p className="mt-0.5 font-mono text-sm font-extrabold text-blue-700">
                    {measuredTripStats.avgSpeedKmh}
                    <span className="ml-0.5 text-[9.5px] font-normal text-slate-400">km/h</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2">
                  <p className="text-[10px] font-semibold text-slate-500">Tối đa</p>
                  <p className="mt-0.5 font-mono text-sm font-extrabold text-emerald-700">
                    {measuredTripStats.maxSpeedKmh}
                    <span className="ml-0.5 text-[9.5px] font-normal text-slate-400">km/h</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white px-2 py-2">
                  <p className="text-[10px] font-semibold text-slate-500">Đã đi</p>
                  <p className="mt-0.5 font-mono text-sm font-extrabold text-slate-900">
                    {measuredTripStats.distanceKm.toFixed(2)}
                    <span className="ml-0.5 text-[9.5px] font-normal text-slate-400">km</span>
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Thẻ chia sẻ nhanh link /track cho thiết bị thứ 2 */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-amber-950">
                  Theo dõi xe này trên thiết bị thứ 2
                </p>
                <p className="mt-0.5 font-mono text-xs text-amber-800">
                  /track?bus={busCode}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyTrackUrl()}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 transition hover:bg-amber-100"
                >
                  {copiedTrackLink ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedTrackLink ? 'Đã copy' : 'Copy link'}</span>
                </button>
                <Link
                  href={`/track?bus=${encodeURIComponent(busCode)}`}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
                >
                  <span>Mở /track</span>
                  <ExternalLink className="h-3.5 w-3.5 text-amber-400" />
                </Link>
              </div>
            </div>
          </div>

          {/* Danh sách trạm trên hành trình */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Lộ trình các trạm dừng ({routeStops.length})
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('attendance')}
                className="text-xs font-bold text-amber-700 hover:underline"
              >
                Mở điểm danh →
              </button>
            </div>

            <div className="space-y-3">
              {routeStops.map((stop, idx) => {
                const isPassed = idx < bus.currentStopIndex;
                const isCurrent =
                  idx === bus.currentStopIndex &&
                  bus.tripStatus === 'in_progress';
                const stopStudents = routeStudents.filter(
                  (s) => s.stopId === stop.id
                );

                return (
                  <div
                    key={stop.id}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border p-3 transition',
                      isCurrent
                        ? 'border-amber-400 bg-amber-50/70'
                        : isPassed
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-100 bg-slate-50/50'
                    )}
                  >
                    <div
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                        stop.isSchool
                          ? 'bg-slate-900 text-amber-400'
                          : isPassed
                            ? 'bg-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-200 text-slate-700'
                      )}
                    >
                      {stop.isSchool ? (
                        <School className="h-4 w-4" />
                      ) : isPassed ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        stop.orderIndex
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {stop.name}
                        </p>
                        <span className="shrink-0 font-mono text-xs font-semibold text-slate-500">
                          {stop.scheduledTime}
                        </span>
                      </div>
                      <p className="truncate text-xs text-slate-500">
                        {stop.address}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {stop.isOrigin && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                            Xuất bến
                          </span>
                        )}
                        {stop.isSchool && (
                          <span className="rounded-full bg-slate-900 px-2 py-0.5 font-bold text-amber-400">
                            Đích đến
                          </span>
                        )}
                        {isCurrent && (
                          <span className="rounded-full bg-amber-200 px-2 py-0.5 font-bold text-amber-900">
                            Trạm kế tiếp
                          </span>
                        )}
                        {isPassed && (
                          <span className="font-semibold text-emerald-700">
                            Đã đi qua
                          </span>
                        )}
                        {!isPassed &&
                          (() => {
                            const est = driverEtaByStopId.get(stop.id);
                            if (!est || est.status === 'passed') return null;
                            return (
                              <span className="rounded-full bg-blue-50 px-2 py-0.5 font-mono text-[10.5px] font-bold text-blue-800 ring-1 ring-blue-200">
                                {est.etaMinutes === 0
                                  ? 'Đang tới'
                                  : `~${est.etaMinutes}p • ${
                                      est.distanceMeters < 1000
                                        ? `${est.distanceMeters}m`
                                        : `${est.distanceKm.toFixed(1)} km`
                                    } (${est.estimatedArrivalTime})`}
                              </span>
                            );
                          })()}
                        {!stop.isSchool && stopStudents.length > 0 && (
                          <span className="font-semibold text-slate-600">
                            {stopStudents.length} HS
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ĐIỂM DANH HỌC SINH LÊN / XUỐNG XE */}
      {activeTab === 'attendance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-2">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-amber-800">
                {countWaiting}
              </p>
              <p className="text-[11px] font-semibold text-amber-900">
                Chờ đón
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-emerald-700">
                {countBoarded}
              </p>
              <p className="text-[11px] font-semibold text-emerald-800">
                Lên xe
              </p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-blue-700">
                {countDropped}
              </p>
              <p className="text-[11px] font-semibold text-blue-800">
                Xuống xe
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-100 p-2.5 text-center">
              <p className="text-lg font-extrabold text-slate-700">
                {countAbsent}
              </p>
              <p className="text-[11px] font-semibold text-slate-600">Vắng</p>
            </div>
          </div>

          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Tìm tên học sinh, lớp hoặc trạm đón..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-9 text-sm outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'waiting', label: 'Chờ đón' },
                  { id: 'boarded', label: 'Trên xe' },
                  { id: 'dropped_off', label: 'Đã xuống' },
                  { id: 'absent', label: 'Vắng' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAttendanceFilter(tab.id)}
                  className={cn(
                    'shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition',
                    attendanceFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {filteredStudents.map((stu) => {
              const stop = routeStops.find((s) => s.id === stu.stopId);
              const meta = ATTENDANCE_STATUS_META[stu.attendanceStatus];

              return (
                <div
                  key={stu.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">
                          {stu.fullName}
                        </h3>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {stu.grade}
                        </span>
                      </div>
                      <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          Trạm: <strong>{stop?.name ?? 'Chưa gắn trạm'}</strong>
                        </span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>PH: {stu.parentName}</span>
                        <QuickCallButton
                          target={{
                            name: `PH. ${stu.parentName}`,
                            phone: stu.parentPhone,
                            roleLabel: `Phụ huynh bé ${stu.fullName}`,
                            calleeRole: 'parent',
                            busId: bus.id,
                            smsBody: `Chào anh/chị ${stu.parentName}, tài xế xe ${bus.plateNumber} liên hệ về chuyến đưa đón bé ${stu.fullName}.`,
                          }}
                          variant="inline"
                        />
                      </div>
                      {stu.notes && (
                        <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
                          Lưu ý: {stu.notes}
                        </p>
                      )}
                    </div>

                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold',
                        meta.bg,
                        meta.text,
                        meta.border
                      )}
                    >
                      {meta.shortLabel}
                    </span>
                  </div>

                  <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
                    {(() => {
                      const canBoard = canTransitionAttendance(
                        stu.attendanceStatus,
                        'boarded'
                      );
                      const canDrop = canTransitionAttendance(
                        stu.attendanceStatus,
                        'dropped_off'
                      );
                      const canAbsent = canTransitionAttendance(
                        stu.attendanceStatus,
                        'absent'
                      );
                      const isBoarded = stu.attendanceStatus === 'boarded';
                      const isDropped = stu.attendanceStatus === 'dropped_off';
                      const isAbsent = stu.attendanceStatus === 'absent';

                      return (
                        <>
                          <button
                            type="button"
                            disabled={!canBoard}
                            title={
                              canBoard
                                ? 'Đánh dấu học sinh đã lên xe'
                                : getInvalidAttendanceTransitionReason(
                                    stu.attendanceStatus,
                                    'boarded'
                                  )
                            }
                            onClick={() =>
                              void markAttendance({
                                studentId: stu.id,
                                busId: bus.id,
                                status: 'boarded',
                                recordedBy: bus.driverName,
                                note: 'Tài xế xác nhận đã lên xe',
                              })
                            }
                            className={cn(
                              'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition',
                              isBoarded
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : canBoard
                                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 active:scale-95'
                                  : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400 opacity-60'
                            )}
                          >
                            <UserCheck className="h-4 w-4" />
                            <span>Lên xe</span>
                          </button>

                          <button
                            type="button"
                            disabled={!canDrop}
                            title={
                              canDrop
                                ? 'Đánh dấu học sinh đã xuống xe an toàn'
                                : getInvalidAttendanceTransitionReason(
                                    stu.attendanceStatus,
                                    'dropped_off'
                                  )
                            }
                            onClick={() =>
                              void markAttendance({
                                studentId: stu.id,
                                busId: bus.id,
                                status: 'dropped_off',
                                recordedBy: bus.driverName,
                                note: 'Tài xế xác nhận đã xuống xe an toàn',
                              })
                            }
                            className={cn(
                              'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition',
                              isDropped
                                ? 'bg-blue-600 text-white shadow-xs'
                                : canDrop
                                  ? 'border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 active:scale-95'
                                  : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400 opacity-60'
                            )}
                          >
                            <UserMinus className="h-4 w-4" />
                            <span>Xuống xe</span>
                          </button>

                          <button
                            type="button"
                            disabled={!canAbsent}
                            title={
                              canAbsent
                                ? 'Đánh dấu học sinh vắng mặt'
                                : getInvalidAttendanceTransitionReason(
                                    stu.attendanceStatus,
                                    'absent'
                                  )
                            }
                            onClick={() =>
                              void markAttendance({
                                studentId: stu.id,
                                busId: bus.id,
                                status: 'absent',
                                recordedBy: bus.driverName,
                                note: 'Học sinh không có mặt tại trạm đón',
                              })
                            }
                            className={cn(
                              'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition',
                              isAbsent
                                ? 'bg-slate-700 text-white shadow-xs'
                                : canAbsent
                                  ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200 active:scale-95'
                                  : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400 opacity-60'
                            )}
                          >
                            <UserX className="h-4 w-4" />
                            <span>Vắng</span>
                          </button>
                        </>
                      );
                    })()}
                  </div>

                  {(stu.boardedAt || stu.droppedOffAt) && (
                    <p className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {stu.boardedAt && (
                        <span>Lên xe lúc {formatTime(stu.boardedAt)}</span>
                      )}
                      {stu.droppedOffAt && (
                        <span>• Xuống xe lúc {formatTime(stu.droppedOffAt)}</span>
                      )}
                    </p>
                  )}
                </div>
              );
            })}

            {filteredStudents.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                Không có học sinh nào khớp với bộ lọc.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: BẢN ĐỒ DẪN ĐƯỜNG + VỆT GPS */}
      {activeTab === 'map' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <Gauge className="h-4 w-4 text-amber-600" />
              <span>
                <strong className="font-mono">
                  {lastLivePayload?.speedKmh ?? bus.speedKmh} km/h
                </strong>
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-mono text-slate-600">
                {bus.currentLat.toFixed(4)}, {bus.currentLng.toFixed(4)}
              </span>
              {isRoadSnapped && snappedTrailPoints.length >= 2 && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                  Đã bám đường thật (OSRM)
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  liveGpsActive
                    ? void stopRealGpsBroadcast(false)
                    : void startRealGpsBroadcast()
                }
                className={cn(
                  'rounded-xl px-3 py-1.5 text-xs font-bold transition',
                  liveGpsActive
                    ? 'bg-rose-600 text-white'
                    : 'bg-emerald-600 text-white'
                )}
              >
                {liveGpsActive ? 'Dừng GPS thật' : 'Phát GPS thật'}
              </button>
              <button
                type="button"
                onClick={() => toggleSimulation(bus.id)}
                className={cn(
                  'rounded-xl px-3 py-1.5 text-xs font-bold transition',
                  isThisBusSimulating
                    ? 'bg-amber-500 text-slate-950'
                    : 'border border-slate-200 bg-slate-50 text-slate-700'
                )}
              >
                {isThisBusSimulating ? 'Dừng giả lập' : 'Giả lập'}
              </button>
            </div>
          </div>

          <BusMap
            buses={[bus]}
            routes={route ? [route] : []}
            stops={routeStops}
            students={routeStudents}
            offRouteBusIds={driverRouteDeviation?.isOffRoute ? [bus.id] : []}
            offlineBusIds={busSimModes[bus.id] === 'disconnected' ? [bus.id] : []}
            deviationLines={driverDeviationLines}
            incidents={busIncidents}
            trailPoints={snappedTrailPoints}
            accuracyCircle={
              lastLivePayload
                ? {
                    lat: lastLivePayload.lat,
                    lng: lastLivePayload.lng,
                    radiusMeters: lastLivePayload.accuracy,
                  }
                : null
            }
            selectedBusId={bus.id}
            followSelectedBus
            heightClassName="h-[460px]"
          />
        </div>
      )}

      {/* TAB 4: SỰ CỐ KHẨN CẤP & LIÊN HỆ ADMIN / PHỤ HUYNH */}
      {activeTab === 'incident' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setSupportSubTab('contact')}
              className={cn(
                'rounded-xl py-2.5 transition',
                supportSubTab === 'contact'
                  ? 'bg-slate-900 text-amber-400 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              Liên hệ Admin &amp; PH{' '}
              {openDriverMessagesCount > 0 ? `(${openDriverMessagesCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setSupportSubTab('incident')}
              className={cn(
                'rounded-xl py-2.5 transition',
                supportSubTab === 'incident'
                  ? 'bg-rose-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              Báo cáo sự cố khẩn
            </button>
          </div>

          {supportSubTab === 'contact' ? (
            <ContactSupportPanel mode="driver" bus={bus} />
          ) : (
            <>
              <form
                onSubmit={(e) => void handleIncidentSubmit(e)}
                className="space-y-4 rounded-2xl border border-rose-200 bg-white p-5 shadow-2xs"
              >
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Báo cáo sự cố khẩn cấp
                </h2>
                <p className="text-xs text-slate-500">
                  Thông báo sẽ gửi ngay đến Quản trị viên & Phụ huynh tuyến{' '}
                  {route?.code}.
                </p>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-bold text-slate-700">
                Loại sự cố
              </label>
              <div className="flex flex-wrap gap-2">
                {QUICK_INCIDENTS.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setIncType(item.type);
                      setIncTitle(item.defaultTitle);
                      setIncSeverity(item.defaultSeverity);
                      setIncErrors((p) => ({ ...p, title: '' }));
                    }}
                    className={cn(
                      'rounded-xl border px-3 py-2 text-xs font-bold transition',
                      incType === item.type
                        ? 'border-rose-500 bg-rose-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-bold text-slate-700">
                Mức độ khẩn cấp
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'low', label: 'Thấp' },
                    { id: 'medium', label: 'Cần lưu ý' },
                    { id: 'critical', label: 'Khẩn cấp' },
                  ] as const
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setIncSeverity(lvl.id)}
                    className={cn(
                      'min-h-10 rounded-xl border text-xs font-bold transition',
                      incSeverity === lvl.id
                        ? lvl.id === 'critical'
                          ? 'border-rose-600 bg-rose-600 text-white'
                          : lvl.id === 'medium'
                            ? 'border-amber-500 bg-amber-500 text-slate-950'
                            : 'border-sky-600 bg-sky-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    )}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tiêu đề cảnh báo <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={incTitle}
                onChange={(e) => {
                  setIncTitle(e.target.value);
                  setIncErrors((p) => ({ ...p, title: '' }));
                }}
                placeholder="VD: Kẹt xe tại Ngã tư Hàng Xanh"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
              {incErrors.title && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {incErrors.title}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Vị trí xảy ra sự cố
              </label>
              <input
                type="text"
                value={incLocation}
                onChange={(e) => setIncLocation(e.target.value)}
                placeholder={
                  currentStop
                    ? `Mặc định: Gần trạm ${currentStop.name}`
                    : 'Nhập tên đường hoặc giao lộ...'
                }
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Mô tả chi tiết tình huống <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={incDescription}
                onChange={(e) => {
                  setIncDescription(e.target.value);
                  setIncErrors((p) => ({ ...p, description: '' }));
                }}
                placeholder="Mô tả nguyên nhân, thời gian dự kiến trễ và tình trạng an toàn của học sinh..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
              {incErrors.description && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {incErrors.description}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={sendingInc}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>
                {sendingInc ? 'Đang gửi cảnh báo...' : 'Gửi cảnh báo sự cố ngay'}
              </span>
            </button>
          </form>

          {busIncidents.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                Lịch sử cảnh báo của xe {bus.plateNumber}
              </h3>
              <div className="space-y-2.5">
                {busIncidents.map((inc) => {
                  const sev = INCIDENT_SEVERITY_META[inc.severity];
                  return (
                    <div
                      key={inc.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                            sev.bg,
                            sev.text,
                            sev.border
                          )}
                        >
                          {INCIDENT_TYPE_META[inc.type].label}
                        </span>
                        <span className="text-slate-400">
                          {formatRelativeMinutes(inc.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 font-bold text-slate-900">
                        {inc.title}
                      </p>
                      <p className="mt-0.5 text-slate-600">{inc.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* Thanh điều hướng dưới cùng kiểu Mobile App */}
      <nav
        aria-label="Điều hướng ứng dụng tài xế"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1 px-2 py-1.5">
          {[
            { id: 'trip', label: 'Chuyến đi', icon: Navigation },
            {
              id: 'attendance',
              label: 'Điểm danh',
              icon: ClipboardCheck,
              badge: countWaiting,
            },
            { id: 'map', label: 'Bản đồ', icon: MapIcon },
            {
              id: 'incident',
              label: 'Hỗ trợ / Sự cố',
              icon: AlertTriangle,
              badge: openDriverMessagesCount,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id as DriverTab)}
                className={cn(
                  'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold transition',
                  active
                    ? 'bg-slate-900 text-amber-400'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                )}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="absolute top-1 right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-slate-950">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* MÀN HÌNH TỐI TIẾT KIỆM PIN (OLED HUD — GIỮ WAKE LOCK & GPS CHẠY LIÊN TỤC NGOÀI ĐƯỜNG) */}
      {batterySaverHud && (
        <div
          role="dialog"
          aria-label="Màn hình tối tiết kiệm pin giữ GPS"
          className="fixed inset-0 z-[1180] flex flex-col items-center justify-between bg-black px-6 py-10 text-slate-200 select-none"
        >
          <div className="flex flex-col items-center gap-2 text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-950/70 px-3.5 py-1 text-xs font-bold text-emerald-400">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              {liveGpsActive
                ? `ĐANG PHÁT GPS THẬT • ${busCode}`
                : isThisBusSimulating
                  ? `ĐANG GIẢ LẬP GPS • ${busCode}`
                  : `CHẾ ĐỘ GIỮ SÁNG • ${busCode}`}
            </span>
            <p className="text-xs text-slate-500">
              {route?.name ?? bus.plateNumber} • Wake Lock:{' '}
              {wakeLockEnabled ? 'BẬT' : 'Đang giữ sáng'}
            </p>
          </div>

          <div className="flex flex-col items-center text-center">
            <p className="font-mono text-7xl font-extrabold tracking-tight text-amber-400">
              {lastLivePayload?.speedKmh ?? bus.speedKmh}
            </p>
            <p className="mt-1 text-sm font-bold uppercase tracking-widest text-slate-500">
              km/h
            </p>

            {nextUpcomingStopEta && (
              <div className="mt-6 w-full max-w-xs rounded-2xl border border-slate-800 bg-slate-950/90 px-5 py-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Trạm kế tiếp (#{nextUpcomingStopEta.orderIndex})
                </p>
                <p className="mt-1 text-base font-extrabold text-white">
                  {nextUpcomingStopEta.stopName}
                </p>
                <p className="mt-1 font-mono text-xl font-extrabold text-emerald-400">
                  {nextUpcomingStopEta.etaMinutes === 0
                    ? 'Đang tới trạm'
                    : `~${nextUpcomingStopEta.etaMinutes} phút`}
                  <span className="ml-2 text-xs font-semibold text-slate-400">
                    (
                    {nextUpcomingStopEta.distanceMeters < 1000
                      ? `${nextUpcomingStopEta.distanceMeters}m`
                      : `${nextUpcomingStopEta.distanceKm.toFixed(2)} km`}
                    )
                  </span>
                </p>
              </div>
            )}

            <div className="mt-4 flex items-center gap-5 font-mono text-xs text-slate-400">
              <span>Đã đi: {measuredTripStats.distanceKm.toFixed(2)} km</span>
              <span>•</span>
              <span>TB: {measuredTripStats.avgSpeedKmh} km/h</span>
              <span>•</span>
              <span>{trailPoints.length} điểm</span>
            </div>
          </div>

          <div className="w-full max-w-xs space-y-2 text-center">
            <button
              type="button"
              onClick={() => setBatterySaverHud(false)}
              className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-extrabold text-white active:scale-[0.98]"
            >
              <Sun className="h-4 w-4 text-amber-400" />
              <span>Chạm để mở lại giao diện điều khiển</span>
            </button>
            <p className="text-[10.5px] text-slate-600">
              Không bấm nút nguồn khóa màn hình để hệ điều hành không ngắt GPS.
            </p>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmEndTrip}
        onClose={() => setConfirmEndTrip(false)}
        onConfirm={() => {
          const tripSource =
            isThisBusSimulating && !liveGpsActive && filterStats.acceptedCount === 0
              ? 'simulated'
              : 'real_gps';
          const capturedTripId =
            activeTripId || lastLivePayload?.tripId || undefined;
          // CHỈ truyền vệt GPS gốc sạch (tuyệt đối không truyền snappedTrailRef gây trộn timestamp!)
          const baseTrail =
            trailPointsRef.current.length > 0
              ? [...trailPointsRef.current]
              : [...trailPoints];

          void (async () => {
            let finalTrail = baseTrail;
            // Chụp nhanh 1 tọa độ điểm đích cuối cùng (tối đa 2.5s) để chắc chắn lưu tới nơi đến
            if (
              tripSource === 'real_gps' &&
              typeof navigator !== 'undefined' &&
              navigator.geolocation
            ) {
              const finalFix = await new Promise<GpsTrailPoint | null>((resolve) => {
                const timer = setTimeout(() => resolve(null), 2500);
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    clearTimeout(timer);
                    resolve({
                      lat: Number(pos.coords.latitude.toFixed(6)),
                      lng: Number(pos.coords.longitude.toFixed(6)),
                      speedKmh:
                        pos.coords.speed !== null && pos.coords.speed >= 0
                          ? Number((pos.coords.speed * 3.6).toFixed(1))
                          : 0,
                      heading:
                        pos.coords.heading !== null && !Number.isNaN(pos.coords.heading)
                          ? Math.round(pos.coords.heading)
                          : lastLivePayload?.heading ?? bus.heading,
                      accuracy: Math.round(pos.coords.accuracy ?? 15),
                      updatedAt: Date.now(),
                    });
                  },
                  () => {
                    clearTimeout(timer);
                    resolve(null);
                  },
                  { enableHighAccuracy: true, maximumAge: 5000, timeout: 2400 }
                );
              });
              if (finalFix) {
                finalTrail = mergeTrailPoints(finalTrail, [finalFix]);
                if (capturedTripId) {
                  await liveGpsService.publishLiveGps(
                    {
                      busId: busCode,
                      tripId: capturedTripId,
                      lat: finalFix.lat,
                      lng: finalFix.lng,
                      speedKmh: 0,
                      heading: finalFix.heading,
                      accuracy: finalFix.accuracy,
                      status: 'completed',
                      updatedAt: finalFix.updatedAt,
                    },
                    true
                  );
                }
              }
            }

            await stopRealGpsBroadcast(true);
            await endTrip(bus.id, {
              tripId: capturedTripId,
              trailPoints: finalTrail,
              source: tripSource,
            });
          })();
        }}
        title="Kết thúc chuyến xe tại trường?"
        description={`Hệ thống sẽ dừng phát GPS và tự động xác nhận ${countBoarded} học sinh trên xe ${bus.plateNumber} đã xuống xe an toàn.`}
        confirmLabel="Xác nhận kết thúc chuyến"
        variant="primary"
      />
    </div>
  );
}
