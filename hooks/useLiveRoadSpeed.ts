'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  evaluateSpeedCompliance,
  fetchRoadSegmentInfo,
  findNearestRouteStop,
  getCachedRoadInfo,
  haversineDistanceKm,
  matchCustomSpeedZone,
  safetyService,
} from '@/services';
import {
  CustomSpeedZone,
  RoadSegmentInfo,
  SpeedComplianceResult,
  Stop,
} from '@/types';

interface UseLiveRoadSpeedParams {
  lat: number | null | undefined;
  lng: number | null | undefined;
  speedKmh: number;
  isBusRunning: boolean;
  routeStops: Stop[];
  /** Cho phép bật nhanh trạng thái dừng bất chợt (khi chạy kịch bản mô phỏng) */
  forceUnexpectedStop?: boolean;
  enabled?: boolean;
}

export interface LiveRoadSpeedState {
  roadInfo: RoadSegmentInfo | null;
  loadingRoad: boolean;
  stoppedDurationSec: number;
  nearScheduledStop: { name: string; distanceMeters: number } | null;
  compliance: SpeedComplianceResult;
}

/**
 * Hook theo dõi đoạn đường thật & biển giới hạn tốc độ (km/h) kiểu Google Maps (OSM Overpass + Nominatim)
 * kết hợp đếm thời gian xe dừng bất chợt giữa đường ngoài trạm quy định.
 */
export function useLiveRoadSpeed({
  lat,
  lng,
  speedKmh,
  isBusRunning,
  routeStops,
  forceUnexpectedStop = false,
  enabled = true,
}: UseLiveRoadSpeedParams): LiveRoadSpeedState {
  const [roadInfo, setRoadInfo] = useState<RoadSegmentInfo | null>(() =>
    lat != null && lng != null ? getCachedRoadInfo(lat, lng) : null
  );
  const [customZones, setCustomZones] = useState<CustomSpeedZone[]>(
    () => safetyService.getSnapshot().speedZones
  );
  const [loadingRoad, setLoadingRoad] = useState(false);

  // Lắng nghe danh sách Vùng giới hạn tốc độ riêng của Admin (đồng bộ từ Firebase /api/safety)
  useEffect(() => {
    const unsub = safetyService.subscribe((st) => {
      setCustomZones(st.speedZones);
    });
    return () => unsub();
  }, []);
  const [stoppedSinceMs, setStoppedSinceMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const lastQueriedPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastQueryAtRef = useRef<number>(0);

  // Tự động tra tên đường & giới hạn tốc độ khi xe di chuyển > 45m (hoặc mới mở trang)
  useEffect(() => {
    if (!enabled || lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return;
    }

    const cached = getCachedRoadInfo(lat, lng);
    if (cached) {
      setRoadInfo(cached);
      lastQueriedPosRef.current = { lat, lng };
      return;
    }

    const lastPos = lastQueriedPosRef.current;
    const movedMeters = lastPos
      ? haversineDistanceKm(lastPos, { lat, lng }) * 1000
      : Infinity;
    const elapsedMs = Date.now() - lastQueryAtRef.current;

    // Chỉ gọi API mới khi chưa có dữ liệu, hoặc di chuyển >= 45m và cách lần gọi trước >= 3.5 giây
    if (lastPos && movedMeters < 45 && elapsedMs < 15_000) {
      return;
    }

    let cancelled = false;
    lastQueriedPosRef.current = { lat, lng };
    lastQueryAtRef.current = Date.now();
    setLoadingRoad(true);

    void fetchRoadSegmentInfo(lat, lng)
      .then((info) => {
        if (!cancelled && info) {
          setRoadInfo(info);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRoad(false);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, lat, lng]);

  // Theo dõi khoảng thời gian xe đứng yên (<= 2 km/h) trong khi đang trong chuyến chạy
  useEffect(() => {
    if (!isBusRunning || speedKmh > 2) {
      setStoppedSinceMs(null);
      return;
    }
    setStoppedSinceMs((prev) => prev ?? Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isBusRunning, speedKmh]);

  const nearScheduledStop = useMemo(() => {
    if (lat == null || lng == null || routeStops.length === 0) return null;
    const nearest = findNearestRouteStop({ lat, lng }, routeStops);
    if (!nearest) return null;
    return {
      name: nearest.stop.name,
      distanceMeters: nearest.distanceMeters,
    };
  }, [lat, lng, routeStops]);

  const stoppedDurationSec = useMemo(() => {
    if (forceUnexpectedStop && isBusRunning && speedKmh <= 2) {
      const liveSec = stoppedSinceMs
        ? Math.max(0, Math.floor((nowMs - stoppedSinceMs) / 1000))
        : 0;
      return Math.max(65, liveSec + 60);
    }
    if (!stoppedSinceMs) return 0;
    return Math.max(0, Math.floor((nowMs - stoppedSinceMs) / 1000));
  }, [forceUnexpectedStop, isBusRunning, speedKmh, stoppedSinceMs, nowMs]);

  // Nếu tọa độ xe nằm trong Vùng giới hạn tốc độ riêng do Admin cấu hình -> ưu tiên ghi đè giới hạn tốc độ (nhưng vẫn giữ tên đường thật)
  const effectiveRoadInfo: RoadSegmentInfo | null = useMemo(() => {
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return roadInfo;
    }
    const zoneHit = matchCustomSpeedZone({ lat, lng }, customZones);
    if (!zoneHit) return roadInfo;
    const z = zoneHit.zone;
    return {
      roadName: roadInfo?.roadName || z.name,
      address: roadInfo?.address || z.name,
      highwayType: roadInfo?.highwayType || 'school_zone',
      highwayLabel: `Vùng tốc độ Admin (${z.radiusMeters}m)`,
      speedLimitKmh: z.speedLimitKmh,
      minSpeedKmh: null,
      slowTrafficKmh: Math.min(8, Math.round(z.speedLimitKmh * 0.25)),
      speedLimitSource: 'admin_zone',
      sourceLabel: `Vùng Admin: ${z.name}`,
      customZoneName: z.name,
      lat,
      lng,
    };
  }, [lat, lng, roadInfo, customZones]);

  const compliance = useMemo(
    () =>
      evaluateSpeedCompliance({
        speedKmh,
        roadInfo: effectiveRoadInfo,
        isBusRunning,
        nearScheduledStop,
        stoppedDurationSec,
      }),
    [speedKmh, effectiveRoadInfo, isBusRunning, nearScheduledStop, stoppedDurationSec]
  );

  return {
    roadInfo: effectiveRoadInfo,
    loadingRoad,
    stoppedDurationSec,
    nearScheduledStop,
    compliance,
  };
}
