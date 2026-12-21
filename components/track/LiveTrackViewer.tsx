'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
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
  LocateFixed,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  Route as RouteIcon,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import { SCHOOL_INFO } from '@/data/mock';
import { firebaseProjectId, isFirebaseConfigured } from '@/lib/firebase';
import {
  formatCompassDirection,
  getLiveTransportMode,
  getPolylineLengthKm,
  haversineDistanceKm,
  liveGpsService,
  toLiveBusCode,
  toStoreBusId,
} from '@/services';
import { Bus, GeoPoint, GpsTrailPoint, LiveGpsPayload } from '@/types';
import { cn, formatTime } from '@/lib/utils';

type TargetMode = 'stop' | 'viewer_gps' | 'map_pick';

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
    toggleSimulation,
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

  // Thiết lập trạm đích để tính khoảng cách & ETA
  const [targetMode, setTargetMode] = useState<TargetMode>('stop');
  const [selectedStopId, setSelectedStopId] = useState<string>('');
  const [customTargetPoint, setCustomTargetPoint] = useState<GeoPoint | null>(
    null
  );
  const [pickingTargetOnMap, setPickingTargetOnMap] = useState(false);
  const [locatingViewer, setLocatingViewer] = useState(false);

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

  // Chọn mặc định trạm đích là trường học hoặc trạm cuối tuyến
  useEffect(() => {
    if (routeStops.length > 0 && !routeStops.some((s) => s.id === selectedStopId)) {
      const school = routeStops.find((s) => s.isSchool) ?? routeStops[routeStops.length - 1];
      setSelectedStopId(school.id);
    }
  }, [routeStops, selectedStopId]);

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

  const signalState: 'waiting' | 'online' | 'weak' | 'lost' = useMemo(() => {
    if (!livePayload) return 'waiting';
    if (livePayload.status === 'completed') return 'online';
    if (secondsSinceUpdate === null) return 'waiting';
    if (secondsSinceUpdate > SIGNAL_LOST_SEC) return 'lost';
    if (secondsSinceUpdate > STALE_WARNING_SEC) return 'weak';
    return 'online';
  }, [livePayload, secondsSinceUpdate]);

  // Tính trạm đích hiện hành & khoảng cách / ETA
  const activeTarget = useMemo(() => {
    if (targetMode === 'stop') {
      const stop = routeStops.find((s) => s.id === selectedStopId);
      if (stop) {
        return { lat: stop.lat, lng: stop.lng, name: stop.name };
      }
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
  }, [targetMode, routeStops, selectedStopId, customTargetPoint]);

  const etaMetrics = useMemo(() => {
    const distKm = haversineDistanceKm(
      { lat: effectiveBus.currentLat, lng: effectiveBus.currentLng },
      { lat: activeTarget.lat, lng: activeTarget.lng }
    );
    const distMeters = Math.round(distKm * 1000);
    const arrived = distMeters <= 80;
    // Dùng tốc độ thật nếu xe đang chạy (>= 8 km/h), ngược lại dùng tốc độ nội đô trung bình 25 km/h
    const speedForEta =
      effectiveBus.speedKmh >= 8 ? effectiveBus.speedKmh : 25;
    const etaMinutes = arrived
      ? 0
      : Math.max(1, Math.round((distKm / speedForEta) * 60));

    return {
      distKm,
      distMeters,
      arrived,
      etaMinutes,
      distanceText:
        distMeters < 1000
          ? `${distMeters} m`
          : `${distKm.toFixed(2)} km`,
    };
  }, [effectiveBus.currentLat, effectiveBus.currentLng, effectiveBus.speedKmh, activeTarget]);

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

      {/* BANNER CẢNH BÁO MẤT TÍN HIỆU / TÍN HIỆU YẾU */}
      {signalState === 'lost' && (
        <div
          role="alert"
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
          <span className="rounded-full bg-rose-950/60 px-3 py-1 font-mono text-xs font-bold">
            OFFLINE • {secondsSinceUpdate}s
          </span>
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
            trailPoints={showTrail ? trailPoints : []}
            accuracyCircle={
              livePayload
                ? {
                    lat: livePayload.lat,
                    lng: livePayload.lng,
                    radiusMeters: livePayload.accuracy,
                  }
                : null
            }
            customTarget={activeTarget}
            isSignalLost={signalState === 'lost'}
            pickMode={pickingTargetOnMap}
            pickHintText="Nhấp lên bản đồ để đặt trạm đích tính khoảng cách & ETA"
            pickedPoint={pickingTargetOnMap ? customTargetPoint : null}
            onPickCoordinate={(pt) => {
              setTargetMode('map_pick');
              setCustomTargetPoint(pt);
              setPickingTargetOnMap(false);
              pushToast({
                type: 'success',
                title: 'Đã cập nhật điểm đích tính ETA',
                description: `Tọa độ: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`,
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
                      : signalState === 'weak'
                        ? 'bg-amber-400'
                        : signalState === 'lost'
                          ? 'bg-rose-500'
                          : 'bg-slate-400'
                  )}
                />
                {signalState === 'online'
                  ? `Trực tuyến (${secondsSinceUpdate ?? 0}s)`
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
                <span className="text-slate-400">Cập nhật gần nhất</span>
                <span className="flex items-center gap-1 font-mono text-[11px]">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {livePayload
                    ? formatTime(new Date(livePayload.updatedAt).toISOString())
                    : 'Chưa có tín hiệu'}
                </span>
              </div>
            </div>
          </div>

          {/* Card Khoảng cách & ETA đến Trạm Đích */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Flag className="h-4 w-4 text-rose-600" />
                <span>Khoảng cách & ETA đến trạm đích</span>
              </h2>
            </div>

            {/* Chọn nguồn trạm đích (hỗ trợ test ngoài đường ở bất kỳ đâu) */}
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
                onClick={handleUseViewerLocationAsTarget}
                disabled={locatingViewer}
                className={cn(
                  'rounded-lg py-1.5 transition',
                  targetMode === 'viewer_gps'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600'
                )}
              >
                {locatingViewer ? 'Đang định vị...' : 'Vị trí của tôi'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTargetMode('map_pick');
                  setPickingTargetOnMap(true);
                }}
                className={cn(
                  'rounded-lg py-1.5 transition',
                  targetMode === 'map_pick'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600'
                )}
              >
                Chọn bản đồ
              </button>
            </div>

            {targetMode === 'stop' && routeStops.length > 0 && (
              <div className="mt-3">
                <select
                  value={selectedStopId}
                  onChange={(e) => setSelectedStopId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                >
                  {routeStops.map((stop) => (
                    <option key={stop.id} value={stop.id}>
                      {stop.isSchool
                        ? `🏫 ${stop.name}`
                        : `Trạm ${stop.orderIndex}: ${stop.name}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetMode === 'map_pick' && (
              <button
                type="button"
                onClick={() => setPickingTargetOnMap((v) => !v)}
                className={cn(
                  'mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition',
                  pickingTargetOnMap
                    ? 'border-violet-400 bg-violet-50 text-violet-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                )}
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>
                  {pickingTargetOnMap
                    ? 'Đang chờ bạn nhấp lên bản đồ...'
                    : 'Nhấp để chọn lại điểm đích trên bản đồ'}
                </span>
              </button>
            )}

            {/* Kết quả Khoảng cách & ETA */}
            <div className="mt-4 rounded-xl border border-rose-100 bg-rose-50/60 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Đích: {activeTarget.name}</span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-white p-3 shadow-2xs">
                  <p className="text-[11px] font-medium text-slate-500">
                    Khoảng cách còn lại
                  </p>
                  <p className="mt-0.5 font-mono text-xl font-extrabold text-slate-900">
                    {etaMetrics.distanceText}
                  </p>
                </div>
                <div className="rounded-xl bg-white p-3 shadow-2xs">
                  <p className="text-[11px] font-medium text-slate-500">
                    Dự kiến đến (ETA)
                  </p>
                  <p className="mt-0.5 font-mono text-xl font-extrabold text-rose-600">
                    {etaMetrics.arrived
                      ? 'Đã đến nơi'
                      : `~${etaMetrics.etaMinutes} phút`}
                  </p>
                </div>
              </div>
            </div>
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
