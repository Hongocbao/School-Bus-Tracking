import {
  Bus,
  BusRoute,
  EtaInfo,
  EtaSpeedSource,
  GeoPoint,
  GpsTrailPoint,
  Stop,
  StopEtaEstimate,
} from '@/types';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Khoảng cách Haversine giữa 2 tọa độ GPS (km) */
export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return EARTH_RADIUS_KM * c;
}

/** Tính góc hướng di chuyển (0-360 độ) từ điểm A đến điểm B */
export function calculateBearing(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Tính tổng chiều dài của một polyline (km) */
export function getPolylineLengthKm(points: GeoPoint[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += haversineDistanceKm(points[i], points[i + 1]);
  }
  return total;
}

/** Lấy tọa độ nội suy và hướng di chuyển dọc theo polyline ở tỷ lệ progress (0..1) */
export function interpolateAlongPolyline(
  points: GeoPoint[],
  progress: number
): { point: GeoPoint; heading: number } {
  if (points.length === 0) {
    return { point: { lat: 10.7881, lng: 106.7026 }, heading: 0 };
  }
  if (points.length === 1) {
    return { point: points[0], heading: 0 };
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const totalLen = getPolylineLengthKm(points);
  if (totalLen === 0) {
    return { point: points[0], heading: 0 };
  }

  const targetDist = clamped * totalLen;
  let covered = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    const segLen = haversineDistanceKm(start, end);
    if (covered + segLen >= targetDist || i === points.length - 2) {
      const ratio = segLen > 0 ? Math.max(0, Math.min(1, (targetDist - covered) / segLen)) : 0;
      const lat = start.lat + (end.lat - start.lat) * ratio;
      const lng = start.lng + (end.lng - start.lng) * ratio;
      return {
        point: { lat, lng },
        heading: calculateBearing(start, end),
      };
    }
    covered += segLen;
  }

  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return { point: last, heading: calculateBearing(prev, last) };
}

/** Tính tỷ lệ tiến độ gần đúng của một trạm dừng trên polyline */
export function findStopProgressOnPolyline(
  points: GeoPoint[],
  stop: GeoPoint
): number {
  if (points.length < 2) return 0;
  const totalLen = getPolylineLengthKm(points);
  if (totalLen === 0) return 0;

  let bestDist = Infinity;
  let bestCovered = 0;
  let covered = 0;

  for (let i = 0; i < points.length; i++) {
    if (i > 0) {
      covered += haversineDistanceKm(points[i - 1], points[i]);
    }
    const d = haversineDistanceKm(points[i], stop);
    if (d < bestDist) {
      bestDist = d;
      bestCovered = covered;
    }
  }

  return Math.max(0, Math.min(1, bestCovered / totalLen));
}

/** Tìm chỉ số trạm dừng gần nhất hoặc sắp đến theo tiến độ tuyến */
export function computeCurrentStopIndex(
  routePoints: GeoPoint[],
  stops: Stop[],
  routeProgress: number
): number {
  if (stops.length === 0) return 0;
  const ordered = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const stopProgresses = ordered.map((s) =>
    findStopProgressOnPolyline(routePoints, { lat: s.lat, lng: s.lng })
  );

  for (let i = 0; i < stopProgresses.length; i++) {
    if (routeProgress <= stopProgresses[i] + 0.03) {
      return i;
    }
  }
  return ordered.length - 1;
}

/** Tính ETA và khoảng cách từ xe buýt đến một trạm mục tiêu */
export function calculateEtaToStop(
  bus: Bus | undefined,
  route: BusRoute | undefined,
  stops: Stop[],
  targetStop: Stop | undefined
): EtaInfo {
  if (!bus || !targetStop) {
    return {
      distanceKm: 0,
      etaMinutes: 0,
      statusLabel: 'Chưa có dữ liệu tuyến xe',
      arrived: false,
      passed: false,
    };
  }

  const orderedStops = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const targetIdx = orderedStops.findIndex((s) => s.id === targetStop.id);

  if (bus.tripStatus === 'completed') {
    return {
      distanceKm: 0,
      etaMinutes: 0,
      statusLabel: 'Chuyến xe đã hoàn thành tại trường',
      arrived: true,
      passed: true,
    };
  }

  const directDist = haversineDistanceKm(
    { lat: bus.currentLat, lng: bus.currentLng },
    { lat: targetStop.lat, lng: targetStop.lng }
  );

  const waypoints =
    route && route.waypoints.length >= 2
      ? route.waypoints
      : orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }));

  const totalLen = getPolylineLengthKm(waypoints);
  const stopProgress = findStopProgressOnPolyline(waypoints, {
    lat: targetStop.lat,
    lng: targetStop.lng,
  });

  if (directDist <= 0.14) {
    return {
      distanceKm: Number(directDist.toFixed(2)),
      etaMinutes: 0,
      statusLabel: 'Xe đang có mặt tại trạm',
      arrived: true,
      passed: false,
    };
  }

  const passed =
    bus.tripStatus === 'in_progress' &&
    ((targetIdx >= 0 && bus.currentStopIndex > targetIdx) ||
      bus.routeProgress > stopProgress + 0.04);

  if (passed) {
    return {
      distanceKm: Number(directDist.toFixed(2)),
      etaMinutes: 0,
      statusLabel: 'Xe đã đi qua trạm này',
      arrived: false,
      passed: true,
    };
  }

  // Khoảng cách dọc theo tuyến (thực tế hơn đường chim bay)
  const routeDistKm =
    totalLen > 0 && stopProgress > bus.routeProgress
      ? (stopProgress - bus.routeProgress) * totalLen
      : directDist * 1.25;

  const effectiveSpeed = bus.speedKmh >= 12 ? bus.speedKmh : 26;
  const rawMinutes = (routeDistKm / effectiveSpeed) * 60;
  const etaMinutes = Math.max(1, Math.round(rawMinutes));

  if (bus.tripStatus === 'not_started') {
    return {
      distanceKm: Number(routeDistKm.toFixed(2)),
      etaMinutes,
      statusLabel: `Chưa khởi hành • Dự kiến ${targetStop.scheduledTime}`,
      arrived: false,
      passed: false,
    };
  }

  return {
    distanceKm: Number(routeDistKm.toFixed(2)),
    etaMinutes,
    statusLabel: `Còn khoảng ${etaMinutes} phút (${routeDistKm.toFixed(1)} km)`,
    arrived: false,
    passed: false,
  };
}

/** Định dạng giờ HH:mm từ Unix timestamp ms */
export function formatClockHHmm(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Cộng thêm số phút vào chuỗi giờ HH:mm */
export function addMinutesToHHmm(hhmm: string, deltaMinutes: number): string {
  const match = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return hhmm;
  const totalMin =
    (Number(match[1]) * 60 + Number(match[2]) + Math.round(deltaMinutes) + 1440) %
    1440;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Xác định tốc độ dùng để ước lượng ETA dựa trên tốc độ đo thực tế (GPS live -> trung bình chuyến -> tốc độ giả định).
 */
export function resolveEffectiveMeasuredSpeed(params: {
  liveSpeedKmh: number;
  trailPoints?: GpsTrailPoint[];
  manualFallbackSpeedKmh?: number;
}): {
  speedKmh: number;
  source: EtaSpeedSource;
  sourceLabel: string;
} {
  const { liveSpeedKmh, trailPoints = [], manualFallbackSpeedKmh = 26 } = params;
  const fallback = Math.max(8, Math.min(80, manualFallbackSpeedKmh));

  const recentMoving = trailPoints
    .slice(-6)
    .map((p) => p.speedKmh)
    .filter((s) => Number.isFinite(s) && s >= 4);

  if (Number.isFinite(liveSpeedKmh) && liveSpeedKmh >= 4) {
    // Làm mượt tốc độ đo thực tế bằng 65% tốc độ tức thời + 35% trung bình 6 điểm gần nhất
    const recentAvg =
      recentMoving.length > 0
        ? recentMoving.reduce((acc, v) => acc + v, 0) / recentMoving.length
        : liveSpeedKmh;
    const smoothed = Number((liveSpeedKmh * 0.65 + recentAvg * 0.35).toFixed(1));
    return {
      speedKmh: Math.max(5, smoothed),
      source: 'live_gps',
      sourceLabel: `Tốc độ đo GPS thực (${smoothed} km/h)`,
    };
  }

  const allMoving = trailPoints
    .map((p) => p.speedKmh)
    .filter((s) => Number.isFinite(s) && s >= 4);
  if (allMoving.length > 0) {
    const tripAvg = Number(
      (allMoving.reduce((acc, v) => acc + v, 0) / allMoving.length).toFixed(1)
    );
    return {
      speedKmh: Math.max(8, tripAvg),
      source: 'trip_avg',
      sourceLabel: `Xe đang dừng • Dự tính theo TB chuyến (${tripAvg} km/h)`,
    };
  }

  return {
    speedKmh: fallback,
    source: 'manual_estimate',
    sourceLabel: `Ước tính theo tốc độ thiết lập (${fallback} km/h)`,
  };
}

/**
 * Tính khoảng cách & ETA từng trạm theo tốc độ đo thực tế cho cả trạm tuyến và trạm tự ghim trên bản đồ.
 */
export function estimateMultiStopEtas(params: {
  busPos: GeoPoint;
  liveSpeedKmh: number;
  trailPoints?: GpsTrailPoint[];
  stops: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    orderIndex: number;
    scheduledTime?: string;
    isCustom?: boolean;
    isSchool?: boolean;
  }>;
  currentStopIndex?: number;
  busTripStatus?: Bus['tripStatus'];
  manualFallbackSpeedKmh?: number;
  nowMs?: number;
  sequentialChain?: boolean;
}): {
  speedInfo: ReturnType<typeof resolveEffectiveMeasuredSpeed>;
  estimates: StopEtaEstimate[];
} {
  const {
    busPos,
    liveSpeedKmh,
    trailPoints = [],
    stops,
    currentStopIndex = 0,
    busTripStatus = 'in_progress',
    manualFallbackSpeedKmh = 26,
    nowMs = Date.now(),
    sequentialChain = true,
  } = params;

  const speedInfo = resolveEffectiveMeasuredSpeed({
    liveSpeedKmh,
    trailPoints,
    manualFallbackSpeedKmh,
  });

  const ordered = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const ROAD_FACTOR = 1.22; // Hệ số đường phố thực tế so với đường chim bay

  let prevAnchor: GeoPoint = busPos;
  let cumulativeKm = 0;

  const estimates: StopEtaEstimate[] = ordered.map((stop, idx) => {
    const directKm = haversineDistanceKm(busPos, {
      lat: stop.lat,
      lng: stop.lng,
    });
    const directMeters = Math.round(directKm * 1000);

    // Kiểm tra xem xe đã đi qua trạm chưa (chỉ áp dụng với trạm cố định trên tuyến)
    const isPassedByIndex =
      !stop.isCustom &&
      busTripStatus === 'in_progress' &&
      idx < currentStopIndex &&
      directMeters > 160;
    const isCompletedTrip = !stop.isCustom && busTripStatus === 'completed';

    if (isPassedByIndex || isCompletedTrip) {
      return {
        stopId: stop.id,
        stopName: stop.name,
        orderIndex: stop.orderIndex,
        lat: stop.lat,
        lng: stop.lng,
        isCustom: stop.isCustom,
        isSchool: stop.isSchool,
        scheduledTime: stop.scheduledTime,
        distanceKm: Number(directKm.toFixed(2)),
        distanceMeters: directMeters,
        etaMinutes: 0,
        estimatedArrivalTime: stop.scheduledTime ?? formatClockHHmm(nowMs),
        speedUsedKmh: speedInfo.speedKmh,
        speedSource: speedInfo.source,
        status: 'passed',
      };
    }

    const segmentKm = sequentialChain
      ? haversineDistanceKm(prevAnchor, { lat: stop.lat, lng: stop.lng }) *
        ROAD_FACTOR
      : directKm * ROAD_FACTOR;

    if (sequentialChain) {
      cumulativeKm += segmentKm;
      prevAnchor = { lat: stop.lat, lng: stop.lng };
    } else {
      cumulativeKm = segmentKm;
    }

    const distKm = directMeters <= 120 ? directKm : cumulativeKm;
    const distMeters = Math.round(distKm * 1000);
    const arriving = directMeters <= 250;
    const etaMinutes =
      directMeters <= 90
        ? 0
        : Math.max(1, Math.round((distKm / speedInfo.speedKmh) * 60));

    return {
      stopId: stop.id,
      stopName: stop.name,
      orderIndex: stop.orderIndex,
      lat: stop.lat,
      lng: stop.lng,
      isCustom: stop.isCustom,
      isSchool: stop.isSchool,
      scheduledTime: stop.scheduledTime,
      distanceKm: Number(distKm.toFixed(2)),
      distanceMeters: distMeters,
      etaMinutes,
      estimatedArrivalTime: formatClockHHmm(nowMs + etaMinutes * 60 * 1000),
      speedUsedKmh: speedInfo.speedKmh,
      speedSource: speedInfo.source,
      status: arriving ? 'arriving' : 'upcoming',
    };
  });

  return { speedInfo, estimates };
}

/**
 * Ước lượng khoảng cách giữa từng cặp trạm & giờ đến dự kiến khi thiết lập trạm trên bản đồ (Admin).
 */
export function estimateRouteStopSchedule(
  stops: Stop[],
  startTimeHHmm: string,
  speedKmh: number,
  dwellMinutesPerStop = 1.5
): {
  totalDistanceKm: number;
  totalMinutes: number;
  items: Array<{
    stopId: string;
    segmentDistanceKm: number;
    segmentMinutes: number;
    cumulativeDistanceKm: number;
    cumulativeMinutes: number;
    suggestedTime: string;
  }>;
} {
  const ordered = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const safeSpeed = Math.max(10, Math.min(70, speedKmh || 26));
  const ROAD_FACTOR = 1.22;

  let cumulativeDistanceKm = 0;
  let cumulativeMinutes = 0;

  const items = ordered.map((stop, idx) => {
    if (idx === 0) {
      return {
        stopId: stop.id,
        segmentDistanceKm: 0,
        segmentMinutes: 0,
        cumulativeDistanceKm: 0,
        cumulativeMinutes: 0,
        suggestedTime: startTimeHHmm,
      };
    }
    const prev = ordered[idx - 1];
    const segKm =
      haversineDistanceKm(
        { lat: prev.lat, lng: prev.lng },
        { lat: stop.lat, lng: stop.lng }
      ) * ROAD_FACTOR;
    const travelMin = (segKm / safeSpeed) * 60;
    const segMinutes = Math.max(1, Math.round(travelMin + (idx > 1 ? dwellMinutesPerStop : 0)));

    cumulativeDistanceKm += segKm;
    cumulativeMinutes += segMinutes;

    return {
      stopId: stop.id,
      segmentDistanceKm: Number(segKm.toFixed(2)),
      segmentMinutes: segMinutes,
      cumulativeDistanceKm: Number(cumulativeDistanceKm.toFixed(2)),
      cumulativeMinutes: Math.round(cumulativeMinutes),
      suggestedTime: addMinutesToHHmm(startTimeHHmm, cumulativeMinutes),
    };
  });

  return {
    totalDistanceKm: Number(cumulativeDistanceKm.toFixed(2)),
    totalMinutes: Math.round(cumulativeMinutes),
    items,
  };
}
