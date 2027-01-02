'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  BellRing,
  BookmarkCheck,
  Bus as BusIcon,
  Check,
  Clock,
  Compass,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  Gauge,
  History,
  LocateFixed,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  Radio,
  Route as RouteIcon,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { useIncrementalRoadTrail } from '@/hooks/useIncrementalRoadTrail';
import { useLiveRoadSpeed } from '@/hooks/useLiveRoadSpeed';
import { BusMap } from '@/components/map/BusMap';
import { SpeedLimitWidget } from '@/components/map/SpeedLimitWidget';
import { SCHOOL_INFO } from '@/data/mock';
import { firebaseProjectId, isFirebaseConfigured } from '@/lib/firebase';
import {
  estimateMultiStopEtas,
  evaluateRouteDeviation,
  formatCompassDirection,
  getLiveTransportMode,
  getPolylineLengthKm,
  haversineDistanceKm,
  liveGpsService,
  safetyService,
  toLiveBusCode,
  toStoreBusId,
  trackingStore,
} from '@/services';
import {
  Bus,
  CustomMapStop,
  CustomSpeedZone,
  GeoPoint,
  GpsTrailPoint,
  LiveGpsPayload,
} from '@/types';
import { cn, formatTime } from '@/lib/utils';

type TargetMode = 'stop' | 'map_pick' | 'viewer_gps';

const CUSTOM_STOPS_STORAGE_PREFIX = 'school_bus_custom_stops_v1_';
const SELECTED_STOP_STORAGE_PREFIX = 'school_bus_selected_stop_v1_';

const STALE_WARNING_SEC = 15;
const SIGNAL_LOST_SEC = 30;

export function LiveTrackViewer() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { session, authReady } = useAuth();
  const {
    snapshot,
    simRunning,
    simTargetBusId,
    busSimModes,
    toggleSimulation,
    setBusSimMode,
    saveTripSnapshot,
    updateStudent,
    pushToast,
  } = useTracking();

  // Xác định danh sách xe được phép xem theo đúng phân quyền RBAC
  const allowedBuses = useMemo(() => {
    if (!session) return snapshot.buses;
    if (session.role === 'admin') return snapshot.buses;
    if (session.role === 'driver') {
      const assigned = snapshot.buses.filter((b) => b.id === session.busId);
      return assigned.length > 0 ? assigned : snapshot.buses.slice(0, 1);
    }
    // Phụ huynh chỉ được xem đúng xe chở con của mình
    const phoneDigits = session.parentPhone?.replace(/\D/g, '') ?? '';
    const myChildRouteIds = new Set(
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
      (b) => b.routeId && myChildRouteIds.has(b.routeId)
    );
    return assigned.length > 0 ? assigned : snapshot.buses.slice(0, 1);
  }, [session, snapshot.buses, snapshot.students]);

  const allowedBusCodes = useMemo(
    () => allowedBuses.map((b) => toLiveBusCode(b.id)),
    [allowedBuses]
  );

  const initialBusParam = searchParams.get('bus') || allowedBusCodes[0] || 'BUS-01';
  const [busCode, setBusCode] = useState<string>(() =>
    toLiveBusCode(initialBusParam)
  );
  const [livePayload, setLivePayload] = useState<LiveGpsPayload | null>(null);
  const [trailPoints, setTrailPoints] = useState<GpsTrailPoint[]>([]);
  const [showTrail, setShowTrail] = useState(true);
  const [followBus, setFollowBus] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copiedLink, setCopiedLink] = useState(false);

  // Thiết lập trạm đích & chuỗi trạm tự ghim trên bản đồ + tốc độ ước lượng
  const [targetMode, setTargetMode] = useState<TargetMode>('stop');
  const [selectedStopId, setSelectedStopId] = useState<string>('');
  const [userManuallyPickedStop, setUserManuallyPickedStop] = useState(false);
  const [customTargetPoint, setCustomTargetPoint] = useState<GeoPoint | null>(
    null
  );
  const [customStops, setCustomStops] = useState<CustomMapStop[]>([]);
  const [newStopLabel, setNewStopLabel] = useState('');
  const [fallbackSpeedKmh, setFallbackSpeedKmh] = useState<number>(28);
  const [pickingTargetOnMap, setPickingTargetOnMap] = useState(false);
  const [locatingViewer, setLocatingViewer] = useState(false);
  const [savingTrip, setSavingTrip] = useState(false);
  const [savingChildStop, setSavingChildStop] = useState(false);
  const [speedZones, setSpeedZones] = useState<CustomSpeedZone[]>(
    () => safetyService.getSnapshot().speedZones
  );

  useEffect(() => {
    const unsub = safetyService.subscribe((st) => setSpeedZones(st.speedZones));
    return () => unsub();
  }, []);

  // Tải danh sách trạm tự ghim của xe hiện tại từ localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(
        `${CUSTOM_STOPS_STORAGE_PREFIX}${busCode}`
      );
      if (raw) {
        const parsed = JSON.parse(raw) as CustomMapStop[];
        if (Array.isArray(parsed)) {
          setCustomStops(parsed);
          return;
        }
      }
    } catch {
      // ignore
    }
    setCustomStops([]);
  }, [busCode]);

  const persistCustomStops = (next: CustomMapStop[]) => {
    setCustomStops(next);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        `${CUSTOM_STOPS_STORAGE_PREFIX}${busCode}`,
        JSON.stringify(next)
      );
    } catch {
      // ignore
    }
  };

  // Đồng bộ & kiểm soát quyền xem đúng xe khi URL ?bus=... thay đổi
  useEffect(() => {
    if (!authReady) return;
    const rawParam = searchParams.get('bus');
    const requestedCode = rawParam
      ? toLiveBusCode(rawParam)
      : allowedBusCodes[0] ?? 'BUS-01';

    if (
      session &&
      (session.role === 'parent' || session.role === 'driver') &&
      allowedBusCodes.length > 0 &&
      !allowedBusCodes.includes(requestedCode)
    ) {
      const fallbackCode = allowedBusCodes[0];
      setBusCode(fallbackCode);
      pushToast({
        type: 'warning',
        title: 'Giới hạn quyền theo dõi xe buýt',
        description:
          session.role === 'parent'
            ? `Phụ huynh chỉ có quyền theo dõi xe đưa đón con của mình (${fallbackCode}).`
            : `Tài xế chỉ theo dõi xe được phân công (${fallbackCode}).`,
      });
      router.replace(`/track?bus=${encodeURIComponent(fallbackCode)}`);
      return;
    }

    setBusCode(requestedCode);
  }, [authReady, searchParams, session, allowedBusCodes, pushToast, router]);

  // Đồng hồ đếm từng giây để cảnh báo mất tín hiệu GPS
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Lắng nghe buses/{busId}/live
  useEffect(() => {
    setLivePayload(null);
    setTrailPoints([]);
    const unsub = liveGpsService.subscribeLive(busCode, (payload) => {
      setLivePayload(payload);
    });
    return () => unsub();
  }, [busCode]);

  // Lắng nghe vệt đường đi buses/{busId}/history/{tripId}
  useEffect(() => {
    if (!livePayload?.tripId) {
      setTrailPoints([]);
      return;
    }
    const unsub = liveGpsService.subscribeHistory(
      busCode,
      livePayload.tripId,
      (points) => {
        setTrailPoints(points);
      }
    );
    return () => unsub();
  }, [busCode, livePayload?.tripId]);

  // Đi tới đâu vẽ đường bám sát mặt đường thật OpenStreetMap (OSRM) tới đó — không bao giờ nối xuyên nhà!
  const {
    roadTrail: renderedTrailPoints,
    isSnapping: isSnappingTrail,
    isRoadSnapped,
  } = useIncrementalRoadTrail(trailPoints, showTrail);

  // Ghép thông tin xe & tuyến từ store (nếu trùng bus-01/bus-02/bus-03)
  const storeBus = useMemo(() => {
    const storeId = toStoreBusId(busCode);
    return (
      snapshot.buses.find(
        (b) => b.id === storeId || toLiveBusCode(b.id) === busCode
      ) ?? null
    );
  }, [snapshot.buses, busCode]);

  const route = useMemo(
    () => snapshot.routes.find((r) => r.id === storeBus?.routeId) ?? null,
    [snapshot.routes, storeBus?.routeId]
  );

  const routeStops = useMemo(() => {
    if (!route) return [];
    return snapshot.stops
      .filter((s) => s.routeId === route.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, route]);

  // Nếu người xem là Phụ huynh, tìm đúng hồ sơ con đi tuyến/xe hiện tại
  const parentChild = useMemo(() => {
    if (!session || session.role !== 'parent') return null;
    const phoneDigits = session.parentPhone?.replace(/\D/g, '') ?? '';
    const myKids = snapshot.students.filter(
      (s) =>
        Boolean(session.studentIds?.includes(s.id)) ||
        (Boolean(phoneDigits) &&
          s.parentPhone.replace(/\D/g, '') === phoneDigits)
    );
    return (
      myKids.find((s) => route && s.routeId === route.id) ?? myKids[0] ?? null
    );
  }, [session, snapshot.students, route]);

  const handleSelectRouteStop = (stopId: string) => {
    setUserManuallyPickedStop(true);
    setSelectedStopId(stopId);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          `${SELECTED_STOP_STORAGE_PREFIX}${busCode}`,
          stopId
        );
      } catch {
        // ignore
      }
    }
  };

  // Khi đổi xe khác, đặt lại cờ chọn tay để tự bám đúng trạm mặc định của xe mới
  useEffect(() => {
    setUserManuallyPickedStop(false);
  }, [busCode]);

  // Chọn mặc định trạm: với Phụ huynh luôn đồng bộ đúng trạm đón đã lưu của bé; vai trò khác giữ trạm vừa xem
  useEffect(() => {
    if (routeStops.length === 0) return;

    if (
      !userManuallyPickedStop &&
      parentChild?.stopId &&
      routeStops.some((s) => s.id === parentChild.stopId)
    ) {
      if (selectedStopId !== parentChild.stopId) {
        setSelectedStopId(parentChild.stopId);
      }
      return;
    }

    if (routeStops.some((s) => s.id === selectedStopId)) return;

    let savedId = '';
    if (typeof window !== 'undefined') {
      try {
        savedId =
          window.localStorage.getItem(
            `${SELECTED_STOP_STORAGE_PREFIX}${busCode}`
          ) ?? '';
      } catch {
        // ignore
      }
    }

    if (savedId && routeStops.some((s) => s.id === savedId)) {
      setSelectedStopId(savedId);
      return;
    }

    const school =
      routeStops.find((s) => s.isSchool) ?? routeStops[routeStops.length - 1];
    setSelectedStopId(school.id);
  }, [
    routeStops,
    selectedStopId,
    busCode,
    parentChild?.stopId,
    userManuallyPickedStop,
  ]);

  const handleSaveSelectedStopForChild = async () => {
    if (!parentChild || !route) return;
    const chosen = routeStops.find((s) => s.id === selectedStopId);
    if (!chosen || chosen.isSchool) return;
    setSavingChildStop(true);
    try {
      await updateStudent(parentChild.id, {
        studentCode: parentChild.studentCode,
        fullName: parentChild.fullName,
        grade: parentChild.grade,
        parentName: parentChild.parentName,
        parentPhone: parentChild.parentPhone,
        routeId: route.id,
        stopId: chosen.id,
        attendanceStatus: parentChild.attendanceStatus,
        notes: parentChild.notes,
      });
      await trackingStore.flushSnapshotToServer();
      handleSelectRouteStop(chosen.id);
      pushToast({
        type: 'success',
        title: `Đã lưu trạm đón mới cho bé ${parentChild.fullName}`,
        description: `Trạm ${chosen.orderIndex}: ${chosen.name} (${chosen.scheduledTime}) đã đồng bộ sang trang Phụ huynh, Tài xế và Quản trị.`,
      });
    } finally {
      setSavingChildStop(false);
    }
  };

  // Hợp nhất dữ liệu live (ưu tiên livePayload từ Firebase RTDB/Broadcaster)
  const effectiveBus: Bus = useMemo(() => {
    if (livePayload) {
      return {
        id: storeBus?.id ?? toStoreBusId(busCode),
        plateNumber: storeBus?.plateNumber ?? busCode,
        name: storeBus?.name ?? `Xe buýt ${busCode}`,
        capacity: storeBus?.capacity ?? 16,
        driverName: storeBus?.driverName ?? 'Tài xế trực tuyến',
        driverPhone: storeBus?.driverPhone ?? SCHOOL_INFO.hotline,
        routeId: storeBus?.routeId ?? null,
        status:
          livePayload.status === 'running'
            ? 'running'
            : livePayload.status === 'offline'
              ? 'delayed'
              : 'idle',
        tripStatus:
          livePayload.status === 'completed' ? 'completed' : 'in_progress',
        currentLat: livePayload.lat,
        currentLng: livePayload.lng,
        speedKmh: livePayload.speedKmh,
        heading: livePayload.heading,
        currentStopIndex: storeBus?.currentStopIndex ?? 0,
        routeProgress: storeBus?.routeProgress ?? 0,
        tripStartedAt: storeBus?.tripStartedAt ?? null,
        lastUpdatedAt: new Date(livePayload.updatedAt).toISOString(),
      };
    }

    if (storeBus) return storeBus;

    return {
      id: toStoreBusId(busCode),
      plateNumber: busCode,
      name: `Xe buýt ${busCode}`,
      capacity: 16,
      driverName: 'Chưa kết nối tài xế',
      driverPhone: SCHOOL_INFO.hotline,
      routeId: null,
      status: 'idle',
      tripStatus: 'not_started',
      currentLat: SCHOOL_INFO.lat,
      currentLng: SCHOOL_INFO.lng,
      speedKmh: 0,
      heading: 0,
      currentStopIndex: 0,
      routeProgress: 0,
      tripStartedAt: null,
      lastUpdatedAt: new Date(0).toISOString(),
    };
  }, [livePayload, storeBus, busCode]);

  // Tính tình trạng tín hiệu GPS (Mất tín hiệu sau 30 giây không có gói mới)
  const secondsSinceUpdate = useMemo(() => {
    if (!livePayload) return null;
    return Math.max(0, Math.floor((nowMs - livePayload.updatedAt) / 1000));
  }, [livePayload, nowMs]);

  const signalState: 'waiting' | 'online' | 'weak' | 'lost' | 'completed' = useMemo(() => {
    if (!livePayload) return 'waiting';
    if (livePayload.status === 'completed') return 'completed';
    if (livePayload.status === 'offline') return 'lost';
    if (secondsSinceUpdate === null) return 'waiting';
    if (secondsSinceUpdate > SIGNAL_LOST_SEC) return 'lost';
    if (secondsSinceUpdate > STALE_WARNING_SEC) return 'weak';
    return 'online';
  }, [livePayload, secondsSinceUpdate]);

  // Kiểm tra xe có đang lệch khỏi hành lang tuyến quy định (ngưỡng 160m)
  const routeDeviation = useMemo(
    () =>
      evaluateRouteDeviation(
        { lat: effectiveBus.currentLat, lng: effectiveBus.currentLng },
        route,
        routeStops
      ),
    [effectiveBus.currentLat, effectiveBus.currentLng, route, routeStops]
  );

  // Theo dõi tên đường thật, biển tốc độ tối đa (OSM/TT38) & phát hiện vượt tốc / dừng bất chợt
  const roadSpeed = useLiveRoadSpeed({
    lat: effectiveBus.currentLat,
    lng: effectiveBus.currentLng,
    speedKmh: effectiveBus.speedKmh,
    isBusRunning:
      signalState !== 'completed' &&
      signalState !== 'lost' &&
      (effectiveBus.tripStatus === 'in_progress' ||
        effectiveBus.status === 'running' ||
        (Boolean(storeBus) &&
          (busSimModes[storeBus!.id] === 'overspeed' ||
            busSimModes[storeBus!.id] === 'unexpected_stop'))),
    routeStops,
    forceUnexpectedStop: Boolean(
      storeBus && busSimModes[storeBus.id] === 'unexpected_stop'
    ),
  });

  // Tự động ghi nhật ký an toàn lên Firebase (/api/safety) khi vượt tốc độ, dừng bất chợt hoặc lệch tuyến (chống trùng 60s)
  useEffect(() => {
    const simMode = storeBus ? busSimModes[storeBus.id] ?? 'normal' : 'normal';
    const isSim = simRunning || simMode !== 'normal';
    const src: 'real_gps' | 'simulated' = isSim ? 'simulated' : 'real_gps';

    if (roadSpeed.compliance.state === 'overspeed') {
      void safetyService.recordSafetyEvent({
        type: 'overspeed',
        busId: effectiveBus.id,
        busCode,
        busPlate: effectiveBus.plateNumber,
        driverName: effectiveBus.driverName,
        routeName: route?.name ?? 'Chưa phân tuyến',
        lat: effectiveBus.currentLat,
        lng: effectiveBus.currentLng,
        roadName: roadSpeed.roadInfo?.roadName ?? 'Chưa xác định',
        address: roadSpeed.roadInfo?.address ?? '',
        speedKmh: roadSpeed.compliance.speedKmh,
        speedLimitKmh: roadSpeed.compliance.limitKmh,
        excessKmh: Math.max(0, roadSpeed.compliance.deltaKmh),
        zoneName: roadSpeed.roadInfo?.customZoneName,
        source: src,
      });
    } else if (roadSpeed.compliance.state === 'unexpected_stop') {
      void safetyService.recordSafetyEvent({
        type: 'unexpected_stop',
        busId: effectiveBus.id,
        busCode,
        busPlate: effectiveBus.plateNumber,
        driverName: effectiveBus.driverName,
        routeName: route?.name ?? 'Chưa phân tuyến',
        lat: effectiveBus.currentLat,
        lng: effectiveBus.currentLng,
        roadName: roadSpeed.roadInfo?.roadName ?? 'Chưa xác định',
        address: roadSpeed.roadInfo?.address ?? '',
        speedKmh: 0,
        speedLimitKmh: roadSpeed.compliance.limitKmh,
        excessKmh: 0,
        dwellDurationSec: roadSpeed.stoppedDurationSec,
        zoneName: roadSpeed.roadInfo?.customZoneName,
        source: src,
      });
    } else if (
      routeDeviation.isOffRoute &&
      signalState !== 'completed' &&
      signalState !== 'lost' &&
      (effectiveBus.tripStatus === 'in_progress' || simMode === 'off_route')
    ) {
      void safetyService.recordSafetyEvent({
        type: 'off_route',
        busId: effectiveBus.id,
        busCode,
        busPlate: effectiveBus.plateNumber,
        driverName: effectiveBus.driverName,
        routeName: route?.name ?? 'Chưa phân tuyến',
        lat: effectiveBus.currentLat,
        lng: effectiveBus.currentLng,
        roadName: roadSpeed.roadInfo?.roadName ?? 'Ngoài hành lang tuyến',
        address: roadSpeed.roadInfo?.address ?? '',
        speedKmh: effectiveBus.speedKmh,
        speedLimitKmh: roadSpeed.compliance.limitKmh,
        excessKmh: 0,
        deviationMeters: routeDeviation.deviationMeters,
        source: src,
      });
    }
  }, [
    roadSpeed.compliance.state,
    roadSpeed.compliance.speedKmh,
    roadSpeed.compliance.limitKmh,
    roadSpeed.compliance.deltaKmh,
    roadSpeed.stoppedDurationSec,
    roadSpeed.roadInfo?.roadName,
    roadSpeed.roadInfo?.address,
    roadSpeed.roadInfo?.customZoneName,
    routeDeviation.isOffRoute,
    routeDeviation.deviationMeters,
    signalState,
    effectiveBus.id,
    effectiveBus.plateNumber,
    effectiveBus.driverName,
    effectiveBus.currentLat,
    effectiveBus.currentLng,
    effectiveBus.speedKmh,
    effectiveBus.tripStatus,
    busCode,
    route?.name,
    storeBus,
    busSimModes,
    simRunning,
  ]);

  const trackDeviationLines = useMemo(() => {
    if (!routeDeviation.isOffRoute || !routeDeviation.nearestPointOnRoute) {
      return [];
    }
    return [
      {
        busId: effectiveBus.id,
        from: { lat: effectiveBus.currentLat, lng: effectiveBus.currentLng },
        to: routeDeviation.nearestPointOnRoute,
        meters: routeDeviation.deviationMeters,
      },
    ];
  }, [
    effectiveBus.id,
    effectiveBus.currentLat,
    effectiveBus.currentLng,
    routeDeviation,
  ]);

  // Tính ETA theo tốc độ đo thực tế cho toàn bộ trạm tuyến & trạm tự ghim trên bản đồ
  const multiStopEta = useMemo(() => {
    const busPos = {
      lat: effectiveBus.currentLat,
      lng: effectiveBus.currentLng,
    };

    const stopsToEstimate =
      targetMode === 'map_pick'
        ? customStops.map((s) => ({
            id: s.id,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            orderIndex: s.orderIndex,
            isCustom: true,
          }))
        : routeStops.map((s) => ({
            id: s.id,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            orderIndex: s.orderIndex,
            scheduledTime: s.scheduledTime,
            isSchool: s.isSchool,
          }));

    return estimateMultiStopEtas({
      busPos,
      liveSpeedKmh: effectiveBus.speedKmh,
      trailPoints,
      stops: stopsToEstimate,
      currentStopIndex: effectiveBus.currentStopIndex,
      busTripStatus: effectiveBus.tripStatus,
      manualFallbackSpeedKmh: fallbackSpeedKmh,
      nowMs,
      sequentialChain: true,
    });
  }, [
    effectiveBus.currentLat,
    effectiveBus.currentLng,
    effectiveBus.speedKmh,
    effectiveBus.currentStopIndex,
    effectiveBus.tripStatus,
    targetMode,
    customStops,
    routeStops,
    trailPoints,
    fallbackSpeedKmh,
    nowMs,
  ]);

  // Tính trạm đích hiện hành & khoảng cách / ETA chính
  const activeTarget = useMemo(() => {
    if (targetMode === 'stop') {
      const stop = routeStops.find((s) => s.id === selectedStopId);
      if (stop) {
        return { lat: stop.lat, lng: stop.lng, name: stop.name };
      }
    }
    if (targetMode === 'map_pick' && customStops.length > 0) {
      const nextStop =
        customStops[customStops.length - 1];
      return { lat: nextStop.lat, lng: nextStop.lng, name: nextStop.name };
    }
    if (customTargetPoint) {
      return {
        lat: customTargetPoint.lat,
        lng: customTargetPoint.lng,
        name:
          targetMode === 'viewer_gps'
            ? 'Vị trí hiện tại của bạn'
            : 'Điểm đích đã chọn',
      };
    }
    return {
      lat: SCHOOL_INFO.lat,
      lng: SCHOOL_INFO.lng,
      name: SCHOOL_INFO.shortName,
    };
  }, [targetMode, routeStops, selectedStopId, customStops, customTargetPoint]);

  const etaMetrics = useMemo(() => {
    const distKm = haversineDistanceKm(
      { lat: effectiveBus.currentLat, lng: effectiveBus.currentLng },
      { lat: activeTarget.lat, lng: activeTarget.lng }
    );
    const roadDistKm = distKm * 1.22;
    const distMeters = Math.round(distKm * 1000);
    const arrived = distMeters <= 90;
    const speedForEta = multiStopEta.speedInfo.speedKmh;
    const etaMinutes = arrived
      ? 0
      : Math.max(1, Math.round((roadDistKm / speedForEta) * 60));

    const arrivalDate = new Date(nowMs + etaMinutes * 60 * 1000);
    const arrivalClock = `${String(arrivalDate.getHours()).padStart(2, '0')}:${String(
      arrivalDate.getMinutes()
    ).padStart(2, '0')}`;

    return {
      distKm: roadDistKm,
      distMeters,
      arrived,
      etaMinutes,
      arrivalClock,
      speedUsedKmh: speedForEta,
      distanceText:
        distMeters < 1000
          ? `${distMeters} m`
          : `${roadDistKm.toFixed(2)} km`,
    };
  }, [
    effectiveBus.currentLat,
    effectiveBus.currentLng,
    activeTarget,
    multiStopEta.speedInfo.speedKmh,
    nowMs,
  ]);

  const arrivingSoonStop = useMemo(
    () =>
      multiStopEta.estimates.find(
        (e) =>
          e.status === 'arriving' ||
          (e.status === 'upcoming' && e.etaMinutes <= 2 && e.distanceMeters <= 450)
      ) ?? null,
    [multiStopEta.estimates]
  );

  const mapCustomStopPins = useMemo(() => {
    const etaById = new Map(
      multiStopEta.estimates.map((e) => [e.stopId, e])
    );
    return customStops.map((s) => {
      const est = etaById.get(s.id);
      return {
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        orderIndex: s.orderIndex,
        etaLabel: est
          ? est.etaMinutes === 0
            ? 'Đã tới'
            : `~${est.etaMinutes}p (${est.estimatedArrivalTime})`
          : undefined,
        distanceLabel: est
          ? est.distanceMeters < 1000
            ? `${est.distanceMeters}m`
            : `${est.distanceKm.toFixed(2)} km`
          : undefined,
      };
    });
  }, [customStops, multiStopEta.estimates]);

  const handleSaveCurrentTrip = async () => {
    if (!storeBus) return;
    setSavingTrip(true);
    try {
      await saveTripSnapshot({
        busId: storeBus.id,
        tripId: livePayload?.tripId,
        trailPoints,
        source: isThisBusSimulating ? 'simulated' : 'real_gps',
      });
    } finally {
      setSavingTrip(false);
    }
  };

  const trailDistanceKm = useMemo(
    () => getPolylineLengthKm(trailPoints),
    [trailPoints]
  );

  const transportMode = getLiveTransportMode();
  const isThisBusSimulating =
    simRunning &&
    (simTargetBusId === null ||
      (storeBus !== null && simTargetBusId === storeBus.id));

  const handleSwitchBus = (nextCode: string) => {
    const normalized = toLiveBusCode(nextCode);
    setBusCode(normalized);
    router.replace(`/track?bus=${encodeURIComponent(normalized)}`);
  };

  const handleUseViewerLocationAsTarget = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      pushToast({
        type: 'error',
        title: 'Trình duyệt không hỗ trợ định vị',
        description: 'Bạn có thể chọn chế độ nhấp trực tiếp lên bản đồ để đặt trạm đích.',
      });
      return;
    }
    setLocatingViewer(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingViewer(false);
        setTargetMode('viewer_gps');
        setPickingTargetOnMap(false);
        setCustomTargetPoint({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        pushToast({
          type: 'success',
          title: 'Đã đặt vị trí của bạn làm trạm đích',
          description: 'Hệ thống đang tính khoảng cách & ETA từ xe buýt đến bạn.',
        });
      },
      () => {
        setLocatingViewer(false);
        pushToast({
          type: 'error',
          title: 'Không thể lấy vị trí máy này',
          description: 'Hãy cấp quyền vị trí hoặc chọn điểm đích trực tiếp trên bản đồ.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleCopyShareLink = async () => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/track?bus=${encodeURIComponent(busCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      pushToast({
        type: 'success',
        title: 'Đã sao chép link theo dõi trực tiếp',
        description: url,
      });
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto max-w-[1520px] space-y-4 px-4 py-5 sm:px-6">
      {/* Thanh tiêu đề + chọn xe + trạng thái kết nối */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs lg:flex-row lg:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-amber-400">
            <Radio
              className={cn(
                'h-5 w-5',
                signalState === 'online' && 'animate-pulse text-emerald-400',
                signalState === 'lost' && 'text-rose-400'
              )}
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-extrabold text-slate-900">
                Theo dõi GPS Trực Tiếp
              </h1>
              <span className="rounded-lg bg-slate-900 px-2.5 py-0.5 font-mono text-xs font-extrabold text-amber-400">
                {busCode}
              </span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                  transportMode === 'firebase'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-sky-200 bg-sky-50 text-sky-700'
                )}
              >
                <Wifi className="h-3 w-3" />
                {transportMode === 'firebase'
                  ? `Firebase RTDB (${firebaseProjectId})`
                  : 'Chế độ Demo cục bộ (Chưa dán Firebase .env.local)'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Lắng nghe dữ liệu sống tại{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                buses/{busCode}/live
              </code>{' '}
              & vệt hành trình{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                buses/{busCode}/history/{livePayload?.tripId || '...'}
              </code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowedBuses.length > 1 ? (
            <select
              value={busCode}
              onChange={(e) => handleSwitchBus(e.target.value)}
              aria-label="Chọn mã xe cần theo dõi"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
            >
              {allowedBuses.map((b) => {
                const code = toLiveBusCode(b.id);
                return (
                  <option key={b.id} value={code}>
                    {code} — {b.plateNumber} ({b.driverName})
                  </option>
                );
              })}
            </select>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
              {busCode} — {effectiveBus.plateNumber}
            </div>
          )}

          {storeBus && (
            <button
              type="button"
              onClick={() => toggleSimulation(storeBus.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition',
                isThisBusSimulating
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              )}
            >
              {isThisBusSimulating ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>Dừng giả lập</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Giả lập xe chạy</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copiedLink ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copiedLink ? 'Đã copy' : 'Chia sẻ link'}</span>
          </button>

          {storeBus && (
            <button
              type="button"
              disabled={savingTrip}
              onClick={() => void handleSaveCurrentTrip()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
            >
              <BookmarkCheck className="h-3.5 w-3.5" />
              <span>{savingTrip ? 'Đang lưu...' : 'Lưu chuyến'}</span>
            </button>
          )}

          {session && (
            <Link
              href="/history"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <History className="h-3.5 w-3.5 text-blue-600" />
              <span>Lịch sử chuyến</span>
            </Link>
          )}

          {session?.role === 'admin' ? (
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <BusIcon className="h-3.5 w-3.5 text-amber-400" />
              <span>Về Quản trị</span>
            </Link>
          ) : session?.role === 'parent' ? (
            <Link
              href="/parent"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <BusIcon className="h-3.5 w-3.5 text-emerald-400" />
              <span>Về trang Phụ huynh</span>
            </Link>
          ) : session?.role === 'driver' ? (
            <Link
              href="/driver"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Smartphone className="h-3.5 w-3.5 text-amber-400" />
              <span>Về máy Tài xế</span>
            </Link>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Smartphone className="h-3.5 w-3.5 text-amber-400" />
              <span>Đăng nhập</span>
            </Link>
          )}
        </div>
      </div>

      {/* BANNER CẢNH BÁO VƯỢT QUÁ TỐC ĐỘ CHO PHÉP */}
      {roadSpeed.compliance.state === 'overspeed' && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-rose-400 bg-rose-700 px-5 py-3.5 text-white shadow-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3.5px] border-rose-200 bg-white font-mono text-sm font-black text-slate-950 shadow-sm">
              {roadSpeed.compliance.limitKmh}
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Cảnh báo xe {busCode} vượt quá tốc độ cho phép ({roadSpeed.compliance.speedKmh}/{roadSpeed.compliance.limitKmh} km/h)!
              </p>
              <p className="text-xs text-rose-100">
                Đoạn đường: <strong>{roadSpeed.roadInfo?.address ?? roadSpeed.roadInfo?.roadName ?? 'đang tra cứu'}</strong> ({roadSpeed.roadInfo?.sourceLabel ?? 'Chuẩn VN'}). Vượt ngưỡng +{Math.round(roadSpeed.compliance.deltaKmh)} km/h — khuyến nghị giảm tốc ngay.
              </p>
            </div>
          </div>
          {storeBus && session?.role !== 'parent' && busSimModes[storeBus.id] === 'overspeed' && (
            <button
              type="button"
              onClick={() => setBusSimMode(storeBus.id, 'normal')}
              className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-rose-700 hover:bg-rose-50"
            >
              Giảm về tốc độ an toàn
            </button>
          )}
        </div>
      )}

      {/* BANNER CẢNH BÁO XE DỪNG BẤT CHỢT GIỮA ĐƯỜNG */}
      {roadSpeed.compliance.state === 'unexpected_stop' && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-600 px-5 py-3.5 text-white shadow-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
              <AlertTriangle className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Phát hiện xe {busCode}: {roadSpeed.compliance.label}
              </p>
              <p className="text-xs text-amber-50">
                Địa điểm hiện tại:{' '}
                <strong>
                  {roadSpeed.roadInfo?.address ??
                    `${effectiveBus.currentLat.toFixed(5)}, ${effectiveBus.currentLng.toFixed(5)}`}
                </strong>
                . Xe đang đứng yên ngoài trạm đón quy định.
              </p>
            </div>
          </div>
          {storeBus && session?.role !== 'parent' && busSimModes[storeBus.id] === 'unexpected_stop' && (
            <button
              type="button"
              onClick={() => setBusSimMode(storeBus.id, 'normal')}
              className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-amber-800 hover:bg-amber-50"
            >
              Cho xe tiếp tục chạy
            </button>
          )}
        </div>
      )}

      {/* BANNER CẢNH BÁO XE LỆCH TUYẾN QUY ĐỊNH */}
      {routeDeviation.isOffRoute && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-orange-400 bg-gradient-to-r from-orange-600 to-rose-600 px-5 py-3.5 text-white shadow-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
              <RouteIcon className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Cảnh báo xe {busCode} đang đi lệch tuyến quy định!
              </p>
              <p className="text-xs text-orange-50">
                Xe đang cách hành lang{' '}
                <strong>{route?.name ?? 'tuyến đã thiết lập'}</strong>{' '}
                <strong className="font-mono text-white">
                  +{routeDeviation.deviationMeters}m
                </strong>{' '}
                (vượt ngưỡng cho phép {routeDeviation.thresholdMeters}m). Đường
                nét đứt đỏ trên bản đồ chỉ vị trí quay lại tuyến gần nhất.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-black/30 px-3 py-1 font-mono text-xs font-extrabold text-amber-200">
              LỆCH +{routeDeviation.deviationMeters}m
            </span>
            {storeBus &&
              session?.role !== 'parent' &&
              busSimModes[storeBus.id] === 'off_route' && (
                <button
                  type="button"
                  onClick={() => setBusSimMode(storeBus.id, 'normal')}
                  className="rounded-xl bg-white px-3 py-1 text-xs font-extrabold text-rose-700 hover:bg-rose-50"
                >
                  Đưa về đúng tuyến
                </button>
              )}
          </div>
        </div>
      )}

      {/* BANNER CẢNH BÁO MẤT TÍN HIỆU / TÍN HIỆU YẾU */}
      {signalState === 'lost' && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-rose-400 bg-rose-600 px-5 py-3.5 text-white shadow-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
              <WifiOff className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Cảnh báo mất tín hiệu GPS từ xe {busCode}!
              </p>
              <p className="text-xs text-rose-100">
                Chưa nhận được gói tọa độ mới trong{' '}
                <strong className="font-mono text-white">
                  {secondsSinceUpdate} giây
                </strong>
                . Vị trí cuối cùng ghi nhận lúc{' '}
                {livePayload ? formatTime(new Date(livePayload.updatedAt).toISOString()) : '--'}.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-rose-950/60 px-3 py-1 font-mono text-xs font-bold">
              OFFLINE • {secondsSinceUpdate}s
            </span>
            {storeBus &&
              session?.role !== 'parent' &&
              busSimModes[storeBus.id] === 'disconnected' && (
                <button
                  type="button"
                  onClick={() => setBusSimMode(storeBus.id, 'normal')}
                  className="rounded-xl bg-emerald-400 px-3 py-1 text-xs font-extrabold text-slate-950 hover:bg-emerald-300"
                >
                  Khôi phục GPS
                </button>
              )}
          </div>
        </div>
      )}

      {signalState === 'weak' && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Tín hiệu GPS phản hồi chậm:</strong> Lần cập nhật gần nhất
              cách đây{' '}
              <strong className="font-mono">{secondsSinceUpdate} giây</strong>{' '}
              (cảnh báo mất tín hiệu sau {SIGNAL_LOST_SEC}s).
            </span>
          </div>
        </div>
      )}

      {arrivingSoonStop && signalState !== 'lost' && signalState !== 'completed' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-950"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm">
            <BellRing className="h-4 w-4 shrink-0 animate-bounce text-emerald-600" />
            <span>
              <strong>Xe sắp đến trạm {arrivingSoonStop.stopName}!</strong> Còn{' '}
              <strong className="font-mono">
                {arrivingSoonStop.distanceMeters < 1000
                  ? `${arrivingSoonStop.distanceMeters} m`
                  : `${arrivingSoonStop.distanceKm.toFixed(2)} km`}
              </strong>{' '}
              (dự kiến{' '}
              <strong>
                {arrivingSoonStop.etaMinutes === 0
                  ? 'đang tới ngay'
                  : `~${arrivingSoonStop.etaMinutes} phút`}
              </strong>{' '}
              ở tốc độ {arrivingSoonStop.speedUsedKmh} km/h).
            </span>
          </div>
          <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
            ETA {arrivingSoonStop.estimatedArrivalTime}
          </span>
        </div>
      )}

      {/* BỐ CỤC CHÍNH: BẢN ĐỒ TRÁI + BẢNG TELEMETRY & ETA PHẢI */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Cột Bản đồ Leaflet */}
        <div className="space-y-3 xl:col-span-8">
          <BusMap
            buses={[effectiveBus]}
            routes={route ? [route] : []}
            stops={routeStops}
            selectedBusId={effectiveBus.id}
            followSelectedBus={followBus}
            trailPoints={showTrail ? renderedTrailPoints : []}
            accuracyCircle={
              livePayload
                ? {
                    lat: livePayload.lat,
                    lng: livePayload.lng,
                    radiusMeters: livePayload.accuracy,
                  }
                : null
            }
            customTarget={targetMode === 'map_pick' && customStops.length > 0 ? null : activeTarget}
            customStops={mapCustomStopPins}
            isSignalLost={signalState === 'lost'}
            offRouteBusIds={routeDeviation.isOffRoute ? [effectiveBus.id] : []}
            deviationLines={trackDeviationLines}
            speedZones={speedZones}
            pickMode={pickingTargetOnMap}
            pickHintText="Nhấp lên bản đồ để ghim trạm mới và tính ngay thời gian xe đến theo tốc độ đo"
            pickedPoint={pickingTargetOnMap ? customTargetPoint : null}
            onPickCoordinate={(pt) => {
              setTargetMode('map_pick');
              setCustomTargetPoint(pt);
              const nextOrder = customStops.length + 1;
              const label =
                newStopLabel.trim() || `Trạm thiết lập #${nextOrder}`;
              const created: CustomMapStop = {
                id: `custom-stop-${Date.now()}-${nextOrder}`,
                name: label,
                lat: pt.lat,
                lng: pt.lng,
                orderIndex: nextOrder,
                createdAt: Date.now(),
              };
              persistCustomStops([...customStops, created]);
              setNewStopLabel('');
              pushToast({
                type: 'success',
                title: `Đã ghim "${label}" trên bản đồ`,
                description: `Đang tự động ước lượng ETA theo tốc độ ${multiStopEta.speedInfo.speedKmh} km/h.`,
              });
            }}
            heightClassName="h-[440px] sm:h-[540px] lg:h-[600px]"
          />

          {/* Thanh điều khiển vệt đường đi & bản đồ */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                <span className="h-2.5 w-6 rounded-full bg-amber-500" />
                Vệt GPS thực tế ({trailPoints.length} điểm •{' '}
                {trailDistanceKm.toFixed(2)} km)
              </span>
              {trailPoints.length >= 2 && (isRoadSnapped || isSnappingTrail) && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                  {isRoadSnapped
                    ? 'Đã bám đường thật (OSRM)'
                    : 'Đang bám đường phố thật...'}
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
                Trạm đích ETA
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFollowBus((v) => !v)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-bold transition',
                  followBus
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-600'
                )}
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>{followBus ? 'Đang bám xe' : 'Tự do bản đồ'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowTrail((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                {showTrail ? (
                  <Eye className="h-3.5 w-3.5 text-amber-600" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{showTrail ? 'Hiện vệt đi' : 'Đã ẩn vệt'}</span>
              </button>

              {livePayload?.tripId && trailPoints.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void liveGpsService.clearTrail(busCode, livePayload.tripId);
                    pushToast({
                      type: 'info',
                      title: 'Đã xóa vệt đường đi hiện tại',
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa vệt</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Cột phải: Tốc độ, ETA đến trạm đích, Tín hiệu & Hướng dẫn Firebase */}
        <div className="space-y-4 xl:col-span-4">
          {/* Card Tốc độ & Trạng thái Tín hiệu */}
          <div className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Thông số Telemetry Live
              </span>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                  signalState === 'online'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : signalState === 'completed'
                      ? 'bg-sky-500/20 text-sky-300'
                      : signalState === 'weak'
                        ? 'bg-amber-500/20 text-amber-300'
                        : signalState === 'lost'
                          ? 'bg-rose-500/25 text-rose-300'
                          : 'bg-slate-700 text-slate-300'
                )}
              >
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    signalState === 'online'
                      ? 'bg-emerald-400 animate-pulse'
                      : signalState === 'completed'
                        ? 'bg-sky-400'
                        : signalState === 'weak'
                          ? 'bg-amber-400'
                          : signalState === 'lost'
                            ? 'bg-rose-500'
                            : 'bg-slate-400'
                  )}
                />
                {signalState === 'online'
                  ? `Trực tuyến (${secondsSinceUpdate ?? 0}s)`
                  : signalState === 'completed'
                    ? `Đã hoàn thành (${livePayload ? formatTime(new Date(livePayload.updatedAt).toISOString()) : '--'})`
                    : signalState === 'weak'
                      ? `Chậm (${secondsSinceUpdate}s)`
                      : signalState === 'lost'
                        ? `Mất tín hiệu (${secondsSinceUpdate}s)`
                        : 'Chờ tín hiệu từ /driver'}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-800/90 p-3.5">
                <p className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Gauge className="h-3.5 w-3.5 text-amber-400" />
                  Tốc độ hiện tại
                </p>
                <p className="mt-1 font-mono text-3xl font-extrabold text-amber-400">
                  {effectiveBus.speedKmh}
                  <span className="ml-1 text-xs font-semibold text-slate-400">
                    km/h
                  </span>
                </p>
              </div>

              <div className="rounded-xl bg-slate-800/90 p-3.5">
                <p className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Compass className="h-3.5 w-3.5 text-sky-400" />
                  Hướng & Sai số
                </p>
                <p className="mt-1 text-sm font-extrabold text-white">
                  {formatCompassDirection(effectiveBus.heading)} (
                  {effectiveBus.heading}°)
                </p>
                <p className="mt-0.5 font-mono text-xs text-emerald-400">
                  Độ chính xác: ±{livePayload?.accuracy ?? 10}m
                </p>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 border-t border-slate-800 pt-3 text-xs text-slate-300">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Biển số / Tài xế</span>
                <span className="font-bold text-white">
                  {effectiveBus.plateNumber} • {effectiveBus.driverName}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Tọa độ GPS</span>
                <span className="font-mono text-[11px] text-slate-200">
                  {effectiveBus.currentLat.toFixed(5)},{' '}
                  {effectiveBus.currentLng.toFixed(5)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Quãng đường vệt đi</span>
                <span className="font-mono font-bold text-amber-300">
                  {trailDistanceKm.toFixed(2)} km ({trailPoints.length} điểm)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Bám tuyến quy định</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                    routeDeviation.isOffRoute
                      ? 'bg-orange-500/25 text-orange-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  )}
                >
                  {routeDeviation.isOffRoute
                    ? `LỆCH +${routeDeviation.deviationMeters}m`
                    : `Đúng tuyến (±${routeDeviation.deviationMeters}m)`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Cập nhật gần nhất</span>
                <span className="flex items-center gap-1 font-mono text-[11px]">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {livePayload
                    ? formatTime(new Date(livePayload.updatedAt).toISOString())
                    : 'Chưa có tín hiệu'}
                </span>
              </div>
            </div>

            {/* Biển giới hạn tốc độ đoạn đường thật (OSM / TT38) & tên địa điểm hiện tại */}
            <div className="mt-3">
              <SpeedLimitWidget
                roadInfo={roadSpeed.roadInfo}
                loadingRoad={roadSpeed.loadingRoad}
                compliance={roadSpeed.compliance}
                busPlate={effectiveBus.plateNumber}
                theme="dark"
              />
            </div>

            {storeBus && session?.role !== 'parent' && (
              <div className="mt-3.5 border-t border-slate-800 pt-3">
                <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                  Mô phỏng cảnh báo thiết bị GPS ({busCode})
                </p>
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setBusSimMode(storeBus.id, 'normal')}
                    className={cn(
                      'rounded-lg px-2 py-1.5 transition',
                      (busSimModes[storeBus.id] ?? 'normal') === 'normal'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    )}
                  >
                    Đúng tuyến
                  </button>
                  <button
                    type="button"
                    onClick={() => setBusSimMode(storeBus.id, 'off_route')}
                    className={cn(
                      'rounded-lg px-2 py-1.5 transition',
                      busSimModes[storeBus.id] === 'off_route'
                        ? 'bg-orange-500 text-white'
                        : 'bg-orange-500/20 text-orange-200 hover:bg-orange-500/30'
                    )}
                  >
                    Lệch tuyến
                  </button>
                  <button
                    type="button"
                    onClick={() => setBusSimMode(storeBus.id, 'disconnected')}
                    className={cn(
                      'rounded-lg px-2 py-1.5 transition',
                      busSimModes[storeBus.id] === 'disconnected'
                        ? 'bg-rose-600 text-white'
                        : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                    )}
                  >
                    Mất GPS
                  </button>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() =>
                      setBusSimMode(storeBus.id, 'overspeed', {
                        autoStartIfIdle: true,
                      })
                    }
                    className={cn(
                      'rounded-lg px-2 py-1.5 transition',
                      busSimModes[storeBus.id] === 'overspeed'
                        ? 'bg-rose-600 text-white ring-2 ring-rose-300/60'
                        : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                    )}
                  >
                    Vượt tốc (75 km/h)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBusSimMode(storeBus.id, 'unexpected_stop', {
                        autoStartIfIdle: true,
                      })
                    }
                    className={cn(
                      'rounded-lg px-2 py-1.5 transition',
                      busSimModes[storeBus.id] === 'unexpected_stop'
                        ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-200/70'
                        : 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                    )}
                  >
                    Dừng bất chợt
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Card Thiết lập Trạm trên bản đồ & Ước lượng ETA theo tốc độ đo */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Flag className="h-4 w-4 text-rose-600" />
                <span>Thiết lập trạm & ETA theo tốc độ đo</span>
              </h2>
            </div>

            {/* Thanh nguồn tốc độ đang dùng tính ETA */}
            <div className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-700">
                  {multiStopEta.speedInfo.sourceLabel}
                </span>
                <span className="rounded-full bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-400">
                  {multiStopEta.speedInfo.speedKmh} km/h
                </span>
              </div>
              {multiStopEta.speedInfo.source === 'manual_estimate' && (
                <div className="mt-2 flex items-center gap-2">
                  <label
                    htmlFor="fallback-speed-range"
                    className="shrink-0 text-[10.5px] font-semibold text-slate-500"
                  >
                    Tốc độ dự tính:
                  </label>
                  <input
                    id="fallback-speed-range"
                    type="range"
                    min={15}
                    max={55}
                    step={1}
                    value={fallbackSpeedKmh}
                    onChange={(e) => setFallbackSpeedKmh(Number(e.target.value))}
                    className="h-1.5 flex-1 cursor-pointer accent-amber-500"
                  />
                  <span className="w-12 text-right font-mono text-[11px] font-bold text-slate-800">
                    {fallbackSpeedKmh} km/h
                  </span>
                </div>
              )}
            </div>

            {/* Chọn nguồn trạm */}
            <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => {
                  setTargetMode('stop');
                  setPickingTargetOnMap(false);
                }}
                className={cn(
                  'rounded-lg py-1.5 transition',
                  targetMode === 'stop'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600'
                )}
              >
                Trạm tuyến
              </button>
              <button
                type="button"
                onClick={() => {
                  setTargetMode('map_pick');
                  setPickingTargetOnMap(true);
                  setFollowBus(false);
                }}
                className={cn(
                  'rounded-lg py-1.5 transition',
                  targetMode === 'map_pick'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600'
                )}
              >
                Ghim bản đồ ({customStops.length})
              </button>
              <button
                type="button"
                onClick={handleUseViewerLocationAsTarget}
                disabled={locatingViewer}
                className={cn(
                  'rounded-lg py-1.5 transition',
                  targetMode === 'viewer_gps'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600'
                )}
              >
                {locatingViewer ? 'Đang định vị...' : 'Vị trí tôi'}
              </button>
            </div>

            {targetMode === 'stop' && routeStops.length > 0 && (() => {
              const selectedRouteStop = routeStops.find((s) => s.id === selectedStopId) ?? null;
              const childCurrentStop = parentChild
                ? routeStops.find((s) => s.id === parentChild.stopId) ?? null
                : null;
              const isChildRegisteredStop = Boolean(
                parentChild && selectedRouteStop && selectedRouteStop.id === parentChild.stopId
              );
              const canSaveAsChildPickup = Boolean(
                parentChild &&
                  selectedRouteStop &&
                  !selectedRouteStop.isSchool &&
                  selectedRouteStop.id !== parentChild.stopId
              );

              return (
                <div className="mt-3 space-y-2.5">
                  <select
                    value={selectedStopId}
                    onChange={(e) => handleSelectRouteStop(e.target.value)}
                    aria-label="Chọn trạm trên tuyến để xem chi tiết ETA"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                  >
                    {routeStops.map((stop) => {
                      const isMine = parentChild?.stopId === stop.id;
                      return (
                        <option key={stop.id} value={stop.id}>
                          {stop.isSchool
                            ? `🏫 ${stop.name}`
                            : isMine
                              ? `★ Trạm ${stop.orderIndex}: ${stop.name} (Trạm của bé)`
                              : `Trạm ${stop.orderIndex}: ${stop.name}`}
                        </option>
                      );
                    })}
                  </select>

                  {parentChild && isChildRegisteredStop && selectedRouteStop && (
                    <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800">
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>
                        Đang hiển thị đúng trạm đón đã lưu của bé{' '}
                        <strong>{parentChild.fullName}</strong> (giờ lịch{' '}
                        {selectedRouteStop.scheduledTime}).
                      </span>
                    </div>
                  )}

                  {canSaveAsChildPickup && selectedRouteStop && parentChild && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-[11.5px] text-amber-950">
                      <p className="leading-relaxed">
                        Bạn đang chọn xem{' '}
                        <strong>
                          Trạm {selectedRouteStop.orderIndex}: {selectedRouteStop.name}
                        </strong>{' '}
                        (giờ lịch {selectedRouteStop.scheduledTime}). Lưu lại để cập nhật trạm đón hiển thị trên màn hình Phụ huynh &amp; Tài xế?
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={savingChildStop}
                          onClick={() => void handleSaveSelectedStopForChild()}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-amber-400 transition hover:bg-slate-800 disabled:opacity-60"
                        >
                          <BookmarkCheck className="h-3.5 w-3.5" />
                          <span>
                            {savingChildStop
                              ? 'Đang lưu...'
                              : `Lưu làm trạm đón của bé ${parentChild.fullName}`}
                          </span>
                        </button>
                        {childCurrentStop && (
                          <button
                            type="button"
                            onClick={() => handleSelectRouteStop(childCurrentStop.id)}
                            className="inline-flex items-center justify-center rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                          >
                            Về trạm cũ
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {parentChild && selectedRouteStop?.isSchool && childCurrentStop && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      <span>Đang xem ETA đến điểm đích trường học.</span>
                      <button
                        type="button"
                        onClick={() => handleSelectRouteStop(childCurrentStop.id)}
                        className="shrink-0 font-bold text-amber-700 hover:underline"
                      >
                        Về trạm của bé
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {targetMode === 'map_pick' && (
              <div className="mt-3 space-y-2.5">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newStopLabel}
                    onChange={(e) => setNewStopLabel(e.target.value)}
                    placeholder="Tên trạm sắp ghim (VD: Cổng HUTECH)..."
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-violet-500"
                  />
                  <button
                    type="button"
                    onClick={() => setPickingTargetOnMap((v) => !v)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-xl border px-3 py-2 text-xs font-bold transition',
                      pickingTargetOnMap
                        ? 'border-violet-500 bg-violet-600 text-white'
                        : 'border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100'
                    )}
                  >
                    {pickingTargetOnMap ? (
                      <>
                        <Crosshair className="h-3.5 w-3.5 animate-pulse" />
                        <span>Đang ghim...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        <span>Ghim trạm</span>
                      </>
                    )}
                  </button>
                </div>

                {customStops.length > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      Đã ghim <strong>{customStops.length}</strong> trạm (nhấp bản
                      đồ để thêm tiếp)
                    </span>
                    <button
                      type="button"
                      onClick={() => persistCustomStops([])}
                      className="font-bold text-rose-600 hover:underline"
                    >
                      Xóa hết
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Kết quả Khoảng cách & ETA đích chính */}
            <div className="mt-3.5 rounded-xl border border-rose-100 bg-rose-50/60 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-rose-800">
                <span className="flex items-center gap-1.5 truncate">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Đích: {activeTarget.name}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] font-bold text-rose-700">
                  ~{etaMetrics.arrivalClock}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-white p-2.5 shadow-2xs">
                  <p className="text-[11px] font-medium text-slate-500">
                    Quãng đường còn lại
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-extrabold text-slate-900">
                    {etaMetrics.distanceText}
                  </p>
                </div>
                <div className="rounded-xl bg-white p-2.5 shadow-2xs">
                  <p className="text-[11px] font-medium text-slate-500">
                    Ước lượng đến (ETA)
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-extrabold text-rose-600">
                    {etaMetrics.arrived
                      ? 'Đã đến nơi'
                      : `~${etaMetrics.etaMinutes} phút`}
                  </p>
                </div>
              </div>
            </div>

            {/* Bảng ETA từng trạm theo tốc độ đo */}
            {multiStopEta.estimates.length > 0 && targetMode !== 'viewer_gps' && (
              <div className="mt-3.5 space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {targetMode === 'map_pick'
                    ? 'Ước lượng đến từng trạm đã ghim'
                    : 'Ước lượng đến từng trạm trên tuyến'}
                </p>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                  {multiStopEta.estimates.map((est) => (
                    <div
                      key={est.stopId}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
                        est.status === 'passed'
                          ? 'border-emerald-200/70 bg-emerald-50/40 text-slate-500'
                          : est.status === 'arriving'
                            ? 'border-amber-300 bg-amber-50/80 text-slate-900'
                            : 'border-slate-100 bg-slate-50/70 text-slate-800'
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold',
                            est.isCustom
                              ? 'bg-violet-600 text-white'
                              : est.status === 'passed'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-900 text-amber-400'
                          )}
                        >
                          {est.orderIndex}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-bold">{est.stopName}</p>
                          <p className="font-mono text-[10px] text-slate-500">
                            {est.status === 'passed'
                              ? 'Xe đã đi qua'
                              : `${
                                  est.distanceMeters < 1000
                                    ? `${est.distanceMeters} m`
                                    : `${est.distanceKm.toFixed(2)} km`
                                } • Dự kiến ${est.estimatedArrivalTime}`}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 font-mono text-[10.5px] font-extrabold',
                            est.status === 'passed'
                              ? 'bg-emerald-100 text-emerald-700'
                              : est.status === 'arriving'
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-white text-slate-900 ring-1 ring-slate-200'
                          )}
                        >
                          {est.status === 'passed'
                            ? 'Đã qua'
                            : est.etaMinutes === 0
                              ? 'Tới nơi'
                              : `~${est.etaMinutes}p`}
                        </span>

                        {est.isCustom && (
                          <button
                            type="button"
                            onClick={() =>
                              persistCustomStops(
                                customStops
                                  .filter((s) => s.id !== est.stopId)
                                  .map((s, idx) => ({
                                    ...s,
                                    orderIndex: idx + 1,
                                  }))
                              )
                            }
                            aria-label={`Xóa trạm ${est.stopName}`}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Hướng dẫn cấu hình nhanh Firebase nếu chưa điền .env.local */}
          {!isFirebaseConfigured && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950">
              <div className="flex items-center gap-2 font-extrabold text-sky-900">
                <LocateFixed className="h-4 w-4 text-sky-600" />
                <span>Để test 2 thiết bị ngoài đường qua 4G/Wi-Fi</span>
              </div>
              <p className="mt-1.5 leading-relaxed text-sky-900/90">
                Hiện app đang chạy <strong>Demo cục bộ</strong> (đồng bộ giữa các
                tab cùng máy). Để điện thoại tài xế truyền GPS thật sang máy khác
                qua Internet, hãy dán cấu hình dự án Firebase{' '}
                <code className="rounded bg-white px-1 py-0.5 font-mono font-bold">
                  {firebaseProjectId}
                </code>{' '}
                vào file <code className="font-mono font-bold">.env.local</code>{' '}
                và Environment Variables của Vercel (xem mẫu trong{' '}
                <code className="font-mono">.env.example</code>).
              </p>
            </div>
          )}

          {/* Ghi chú nhanh về thiết bị phát */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
            <div className="flex items-center gap-2 font-bold text-slate-800">
              <RouteIcon className="h-4 w-4 text-amber-600" />
              <span>Quy trình test 2 thiết bị ngoài đường</span>
            </div>
            <ol className="mt-2 list-decimal space-y-1 pl-4 leading-relaxed">
              <li>
                <strong>Máy 1 (Điện thoại cầm đi):</strong> Mở{' '}
                <code className="font-mono text-slate-800">/driver</code> → chọn{' '}
                <strong>{busCode}</strong> → bấm{' '}
                <strong>Bắt đầu phát GPS thật ngoài đường</strong>.
              </li>
              <li>
                <strong>Máy 2 (Laptop/Điện thoại xem):</strong> Mở{' '}
                <code className="font-mono text-slate-800">
                  /track?bus={busCode}
                </code>{' '}
                → bấm <strong>Vị trí của tôi</strong> để xem khoảng cách & ETA
                đếm ngược trực tiếp!
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
