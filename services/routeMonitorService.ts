import {
  BusRoute,
  ConnectionHealthResult,
  GeoPoint,
  LiveGpsStatus,
  RouteDeviationResult,
  Stop,
} from '@/types';
import { haversineDistanceKm } from './geoService';

/** Ngưỡng lệch tuyến mặc định (mét): GPS đô thị có sai số 5–40m, lệch > 160m là ra khỏi hành lang tuyến */
export const DEFAULT_OFF_ROUTE_THRESHOLD_METERS = 160;
/** Ngưỡng cảnh báo tín hiệu chậm (giây) */
export const CONNECTION_WEAK_SECONDS = 15;
/** Ngưỡng cảnh báo mất kết nối GPS (giây) */
export const CONNECTION_LOST_SECONDS = 30;

/**
 * Tìm điểm gần nhất trên một đoạn thẳng AB theo phép chiếu phẳng có hiệu chỉnh cos(vĩ độ),
 * đảm bảo khoảng cách vuông góc chính xác cao tại vĩ độ Việt Nam (~10.8°N).
 */
function nearestPointOnSegment(
  p: GeoPoint,
  a: GeoPoint,
  b: GeoPoint
): { point: GeoPoint; distanceKm: number } {
  const cosLat = Math.cos((((a.lat + b.lat) * 0.5) * Math.PI) / 180);
  const ax = a.lng * cosLat;
  const ay = a.lat;
  const bx = b.lng * cosLat;
  const by = b.lat;
  const px = p.lng * cosLat;
  const py = p.lat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq <= 1e-16) {
    return {
      point: { lat: a.lat, lng: a.lng },
      distanceKm: haversineDistanceKm(p, a),
    };
  }

  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)
  );
  const proj: GeoPoint = {
    lat: Number((a.lat + t * (b.lat - a.lat)).toFixed(6)),
    lng: Number((a.lng + t * (b.lng - a.lng)).toFixed(6)),
  };

  return {
    point: proj,
    distanceKm: haversineDistanceKm(p, proj),
  };
}

/** Tìm điểm gần nhất và khoảng cách (km / m) từ vị trí xe đến một polyline */
export function findNearestPointOnPolyline(
  point: GeoPoint,
  polyline: GeoPoint[]
): { point: GeoPoint | null; distanceKm: number; distanceMeters: number } {
  if (!polyline || polyline.length === 0) {
    return { point: null, distanceKm: Infinity, distanceMeters: Infinity };
  }
  if (polyline.length === 1) {
    const dKm = haversineDistanceKm(point, polyline[0]);
    return {
      point: polyline[0],
      distanceKm: dKm,
      distanceMeters: Math.round(dKm * 1000),
    };
  }

  let bestPoint: GeoPoint = polyline[0];
  let bestKm = Infinity;

  for (let i = 0; i < polyline.length - 1; i++) {
    const candidate = nearestPointOnSegment(point, polyline[i], polyline[i + 1]);
    if (candidate.distanceKm < bestKm) {
      bestKm = candidate.distanceKm;
      bestPoint = candidate.point;
    }
  }

  return {
    point: bestPoint,
    distanceKm: bestKm,
    distanceMeters: Math.round(bestKm * 1000),
  };
}

/**
 * Đánh giá xe có đang bám tuyến hay bị LỆCH TUYẾN (Off-Route).
 * Tự động kiểm tra cả Tuyến chính (waypoints) lẫn các Tuyến phụ dự phòng (alternativePaths)
 * để tránh cảnh báo giả khi xe rẽ sang lộ trình dự phòng hợp lệ.
 */
export function evaluateRouteDeviation(
  point: GeoPoint,
  route: Pick<BusRoute, 'waypoints' | 'alternativePaths'> | null | undefined,
  stops: Pick<Stop, 'lat' | 'lng' | 'orderIndex'>[] = [],
  thresholdMeters = DEFAULT_OFF_ROUTE_THRESHOLD_METERS
): RouteDeviationResult {
  const primaryPolyline: GeoPoint[] =
    route && route.waypoints && route.waypoints.length >= 2
      ? route.waypoints
      : stops
          .slice()
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((s) => ({ lat: s.lat, lng: s.lng }));

  if (primaryPolyline.length < 2) {
    return {
      isOffRoute: false,
      deviationMeters: 0,
      thresholdMeters,
      nearestPointOnRoute: null,
      matchedCorridor: 'none',
    };
  }

  const primaryHit = findNearestPointOnPolyline(point, primaryPolyline);
  let bestMeters = primaryHit.distanceMeters;
  let bestPoint = primaryHit.point;
  let matchedCorridor: 'primary' | 'alternative' | 'none' =
    primaryHit.distanceMeters <= thresholdMeters ? 'primary' : 'none';

  for (const alt of route?.alternativePaths ?? []) {
    if (!alt?.waypoints || alt.waypoints.length < 2) continue;
    const altHit = findNearestPointOnPolyline(point, alt.waypoints);
    if (altHit.distanceMeters < bestMeters) {
      bestMeters = altHit.distanceMeters;
      bestPoint = altHit.point;
      matchedCorridor =
        altHit.distanceMeters <= thresholdMeters ? 'alternative' : 'none';
    }
  }

  const deviationMeters = Number.isFinite(bestMeters) ? bestMeters : 0;

  return {
    isOffRoute: deviationMeters > thresholdMeters,
    deviationMeters,
    thresholdMeters,
    nearestPointOnRoute: bestPoint,
    matchedCorridor,
  };
}

/**
 * Đánh giá tình trạng kết nối GPS giữa thiết bị trên xe và server.
 */
export function evaluateConnectionHealth(
  updatedAtMs: number | null,
  nowMs: number,
  status?: LiveGpsStatus | string
): ConnectionHealthResult {
  if (status === 'completed') {
    return {
      state: 'online',
      secondsAgo:
        updatedAtMs && updatedAtMs > 0
          ? Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000))
          : 0,
      isLost: false,
      label: 'Đã hoàn thành chuyến',
      lastUpdatedMs: updatedAtMs,
    };
  }

  if (status === 'offline') {
    const sec =
      updatedAtMs && updatedAtMs > 0
        ? Math.max(CONNECTION_LOST_SECONDS + 1, Math.floor((nowMs - updatedAtMs) / 1000))
        : CONNECTION_LOST_SECONDS + 1;
    return {
      state: 'lost',
      secondsAgo: sec,
      isLost: true,
      label: `Mất kết nối (${sec}s)`,
      lastUpdatedMs: updatedAtMs,
    };
  }

  if (!updatedAtMs || updatedAtMs <= 0) {
    return {
      state: 'waiting',
      secondsAgo: null,
      isLost: false,
      label: 'Chưa nhận tín hiệu GPS',
      lastUpdatedMs: null,
    };
  }

  const secondsAgo = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));

  if (secondsAgo > CONNECTION_LOST_SECONDS) {
    return {
      state: 'lost',
      secondsAgo,
      isLost: true,
      label: `Mất kết nối (${secondsAgo}s)`,
      lastUpdatedMs: updatedAtMs,
    };
  }

  if (secondsAgo > CONNECTION_WEAK_SECONDS) {
    return {
      state: 'weak',
      secondsAgo,
      isLost: false,
      label: `Tín hiệu chậm (${secondsAgo}s)`,
      lastUpdatedMs: updatedAtMs,
    };
  }

  return {
    state: 'online',
    secondsAgo,
    isLost: false,
    label: `Trực tuyến (${secondsAgo}s trước)`,
    lastUpdatedMs: updatedAtMs,
  };
}

/**
 * Tạo tọa độ lệch vuông góc sang phải (+90°) một khoảng offsetMeters so với hướng chạy,
 * dùng cho Client mô phỏng thiết bị GPS trên xe khi trình diễn kịch bản "Xe lệch tuyến".
 */
export function computeOffRoutePoint(
  basePoint: GeoPoint,
  headingDeg: number,
  offsetMeters = 380
): GeoPoint {
  const perpRad = (((headingDeg + 90) % 360) * Math.PI) / 180;
  const dLat = (offsetMeters * Math.cos(perpRad)) / 111_320;
  const cosLat = Math.max(0.15, Math.cos((basePoint.lat * Math.PI) / 180));
  const dLng = (offsetMeters * Math.sin(perpRad)) / (111_320 * cosLat);

  return {
    lat: Number((basePoint.lat + dLat).toFixed(6)),
    lng: Number((basePoint.lng + dLng).toFixed(6)),
  };
}

export interface ServerTelemetryResponse {
  ok: boolean;
  serverReceivedAt: number;
  latencyMs: number;
  busCode: string;
  position: GeoPoint;
  timestamp: number;
  evaluation: {
    isOffRoute: boolean;
    deviationMeters: number;
    thresholdMeters: number;
    nearestPointOnRoute: GeoPoint | null;
    matchedCorridor: 'primary' | 'alternative' | 'none';
    connection: ConnectionHealthResult;
  };
}

/**
 * Gửi gói tin GPS (vị trí + thời gian) từ Client thiết bị trên xe lên Server (/api/gps/telemetry)
 * để Server xác thực, tính độ lệch tuyến và cập nhật nhật ký kết nối.
 */
export async function postTelemetryToServer(payload: {
  busId: string;
  busCode?: string;
  plateNumber?: string;
  tripId?: string;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracy: number;
  status: LiveGpsStatus;
  timestamp: number;
  routeWaypoints?: GeoPoint[];
  alternativePaths?: Array<{ id?: string; waypoints: GeoPoint[] }>;
  offRouteThresholdMeters?: number;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  data: ServerTelemetryResponse | null;
}> {
  if (typeof fetch === 'undefined') {
    return { ok: false, httpStatus: 0, latencyMs: 0, data: null };
  }

  const startedAt = Date.now();
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller
    ? setTimeout(() => controller.abort(), 4500)
    : null;

  try {
    const res = await fetch('/api/gps/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, latencyMs, data: null };
    }
    const data = (await res.json()) as ServerTelemetryResponse;
    return { ok: Boolean(data?.ok), httpStatus: res.status, latencyMs, data };
  } catch {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: Math.max(1, Date.now() - startedAt),
      data: null,
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
