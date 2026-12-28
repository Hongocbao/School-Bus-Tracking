import { GeoPoint, GpsTrailPoint, RouteAlternativePath } from '@/types';
import { calculateBearing, getPolylineLengthKm, haversineDistanceKm } from './geoService';

export interface RoadRouteOption extends RouteAlternativePath {
  legDistancesKm: number[];
  isPrimary: boolean;
  source: 'osrm' | 'fallback';
}

interface OsrmStep {
  name?: string;
}

interface OsrmLeg {
  distance: number;
  duration: number;
  steps?: OsrmStep[];
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry?: {
    type?: string;
    coordinates?: [number, number][];
  };
  legs?: OsrmLeg[];
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
const OSRM_MATCH_BASE = 'https://router.project-osrm.org/match/v1/driving';

export interface BridgedGapInfo {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
  midLat: number;
  midLng: number;
  distanceMeters: number;
  durationSec: number;
}

export interface SnappedTrailResult {
  points: GpsTrailPoint[];
  distanceKm: number;
  source: 'osrm_match' | 'osrm_route' | 'raw';
  bridgedSegmentsCount: number;
  bridgedDistanceKm: number;
  gpsCoveragePct: number;
  maxGapSec: number;
  bridgedGaps: BridgedGapInfo[];
}

interface OsrmMatching {
  distance: number;
  duration: number;
  geometry?: {
    type?: string;
    coordinates?: [number, number][];
  };
}

interface OsrmMatchResponse {
  code?: string;
  matchings?: OsrmMatching[];
}

const snappedTrailCache = new Map<string, SnappedTrailResult>();
const segmentRoadCache = new Map<string, [number, number][]>();

/** Giảm mật độ tọa độ mượt mà để lưu Firebase nhanh nhưng vẫn bám sát từng khúc cua */
export function downsampleWaypoints(
  points: GeoPoint[],
  maxPoints = 200
): GeoPoint[] {
  if (points.length <= maxPoints) {
    return points.map((p) => ({
      lat: Number(p.lat.toFixed(6)),
      lng: Number(p.lng.toFixed(6)),
    }));
  }
  const stride = (points.length - 1) / (maxPoints - 1);
  const out: GeoPoint[] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    const p = points[Math.round(i * stride)];
    out.push({
      lat: Number(p.lat.toFixed(6)),
      lng: Number(p.lng.toFixed(6)),
    });
  }
  const last = points[points.length - 1];
  out.push({
    lat: Number(last.lat.toFixed(6)),
    lng: Number(last.lng.toFixed(6)),
  });
  return out;
}

function extractRoadSummary(legs: OsrmLeg[] | undefined): string {
  if (!legs || legs.length === 0) return 'Theo trục đường chính';
  const seen = new Set<string>();
  const names: string[] = [];
  for (const leg of legs) {
    for (const step of leg.steps ?? []) {
      const clean = step.name?.trim();
      if (clean && clean.length >= 2 && !seen.has(clean)) {
        seen.add(clean);
        names.push(clean);
        if (names.length >= 3) break;
      }
    }
    if (names.length >= 3) break;
  }
  if (names.length === 0) return 'Theo trục đường chính';
  return `Qua ${names.join(' → ')}`;
}

async function queryOsrmRaw(
  pts: GeoPoint[],
  alternatives = true
): Promise<OsrmRoute[]> {
  if (pts.length < 2) return [];
  const coordStr = pts
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join(';');
  const url = `${OSRM_BASE}/${coordStr}?overview=full&geometries=geojson&steps=true${
    alternatives ? '&alternatives=3' : '&alternatives=false'
  }`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as OsrmResponse;
    if (data.code !== 'Ok' || !Array.isArray(data.routes)) return [];
    return data.routes;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function convertOsrmToOption(
  route: OsrmRoute,
  idx: number,
  planningSpeedKmh: number,
  expectedLegsCount?: number
): RoadRouteOption | null {
  const coords = route.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;

  const rawPoints: GeoPoint[] = coords.map(([lng, lat]) => ({
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  }));
  const waypoints = downsampleWaypoints(rawPoints, 200);
  const distanceKm = Number((route.distance / 1000).toFixed(2));
  const osrmMin = Math.round(route.duration / 60);
  const busSpeedMin = Math.round(
    (distanceKm / Math.max(12, planningSpeedKmh)) * 60
  );
  const durationMin = Math.max(1, Math.max(osrmMin, busSpeedMin));

  let legDistancesKm = (route.legs ?? []).map((l) =>
    Number((l.distance / 1000).toFixed(2))
  );
  // Nếu có điểm né trung gian tạo thêm 1 leg, gộp về đúng số đoạn trạm gốc
  if (
    expectedLegsCount &&
    legDistancesKm.length === expectedLegsCount + 1 &&
    expectedLegsCount >= 1
  ) {
    legDistancesKm = [
      Number((legDistancesKm[0] + legDistancesKm[1]).toFixed(2)),
      ...legDistancesKm.slice(2),
    ];
  }

  return {
    id: `road-opt-${idx}-${Math.round(route.distance)}`,
    label: idx === 0 ? 'Tuyến đường chính (Đề xuất)' : `Tuyến đường phụ ${idx}`,
    summary: extractRoadSummary(route.legs),
    distanceKm,
    durationMin,
    legDistancesKm,
    waypoints,
    isPrimary: idx === 0,
    source: 'osrm',
  };
}

/** Tạo điểm trung gian lệch vuông góc để OSRM gợi ý thêm tuyến đường phụ bám đường thật */
function buildPerpendicularViaPoint(
  a: GeoPoint,
  b: GeoPoint,
  side: 1 | -1
): GeoPoint {
  const midLat = (a.lat + b.lat) / 2;
  const midLng = (a.lng + b.lng) / 2;
  const segKm = haversineDistanceKm(a, b);
  const offsetKm = Math.max(0.32, Math.min(1.1, segKm * 0.22));
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;
  const norm = Math.hypot(dLat, dLng) || 0.001;
  // Vector vuông góc (-dLng, dLat) quy đổi sang độ (~111 km / độ)
  const perpLat = (-dLng / norm) * (offsetKm / 111) * side;
  const perpLng = (dLat / norm) * (offsetKm / 109) * side;
  return {
    lat: Number((midLat + perpLat).toFixed(6)),
    lng: Number((midLng + perpLng).toFixed(6)),
  };
}

/**
 * Tính các phương án đường đi bám sát đường phố thật (OpenStreetMap OSRM miễn phí)
 * nối qua toàn bộ các điểm theo thứ tự: Xuất bến -> Trạm đón 1, 2... -> Điểm đích đến.
 * Trả về Tuyến chính (nét đậm) + 1–2 Tuyến phụ / dự phòng (nét nhạt kiểu Google Maps).
 */
export async function fetchRoadRouteOptions(
  orderedStops: GeoPoint[],
  planningSpeedKmh = 26
): Promise<RoadRouteOption[]> {
  if (orderedStops.length < 2) return [];

  const expectedLegs = orderedStops.length - 1;
  const primaryRoutes = await queryOsrmRaw(orderedStops, true);

  const collected: RoadRouteOption[] = [];
  for (let i = 0; i < primaryRoutes.length; i++) {
    const opt = convertOsrmToOption(
      primaryRoutes[i],
      collected.length,
      planningSpeedKmh,
      expectedLegs
    );
    if (opt) collected.push(opt);
  }

  // Nếu OSRM chỉ trả về 1 tuyến (ví dụ tuyến có nhiều trạm trung gian hoặc đoạn ngắn),
  // tự sinh thêm tối đa 2 tuyến phụ bám đường thật bằng điểm tránh vuông góc ở đoạn dài nhất
  if (collected.length === 1) {
    let longestIdx = 0;
    let maxDist = 0;
    for (let i = 0; i < orderedStops.length - 1; i++) {
      const d = haversineDistanceKm(orderedStops[i], orderedStops[i + 1]);
      if (d > maxDist) {
        maxDist = d;
        longestIdx = i;
      }
    }

    if (maxDist >= 0.45) {
      const a = orderedStops[longestIdx];
      const b = orderedStops[longestIdx + 1];
      const leftPts = [
        ...orderedStops.slice(0, longestIdx + 1),
        buildPerpendicularViaPoint(a, b, 1),
        ...orderedStops.slice(longestIdx + 1),
      ];
      const rightPts = [
        ...orderedStops.slice(0, longestIdx + 1),
        buildPerpendicularViaPoint(a, b, -1),
        ...orderedStops.slice(longestIdx + 1),
      ];

      const [leftRes, rightRes] = await Promise.all([
        queryOsrmRaw(leftPts, false),
        queryOsrmRaw(rightPts, false),
      ]);

      const primaryDist = collected[0].distanceKm;
      const primarySummary = collected[0].summary;

      for (const candidateRaw of [leftRes[0], rightRes[0]]) {
        if (!candidateRaw) continue;
        const opt = convertOsrmToOption(
          candidateRaw,
          collected.length,
          planningSpeedKmh,
          expectedLegs
        );
        if (!opt) continue;
        // Lọc tuyến trùng hệt hoặc đi vòng quá xa (> 1.85x)
        const tooLong = primaryDist > 0 && opt.distanceKm > primaryDist * 1.85;
        const isDuplicate = collected.some(
          (c) =>
            Math.abs(c.distanceKm - opt.distanceKm) < 0.12 &&
            c.summary === opt.summary
        );
        if (
          !tooLong &&
          !isDuplicate &&
          (opt.summary !== primarySummary ||
            Math.abs(opt.distanceKm - primaryDist) >= 0.18)
        ) {
          collected.push(opt);
        }
      }
    }
  }

  // Fallback an toàn nếu OSRM tạm thời mất kết nối
  if (collected.length === 0) {
    const legs: number[] = [];
    let totalKm = 0;
    for (let i = 0; i < orderedStops.length - 1; i++) {
      const d = Number(
        (haversineDistanceKm(orderedStops[i], orderedStops[i + 1]) * 1.22).toFixed(
          2
        )
      );
      legs.push(d);
      totalKm += d;
    }
    return [
      {
        id: 'road-fallback-0',
        label: 'Tuyến đường chính (Tạm tính)',
        summary: 'Nối trực tiếp giữa các trạm (đang ngoại tuyến)',
        distanceKm: Number(totalKm.toFixed(2)),
        durationMin: Math.max(
          1,
          Math.round((totalKm / Math.max(12, planningSpeedKmh)) * 60)
        ),
        legDistancesKm: legs,
        waypoints: orderedStops,
        isPrimary: true,
        source: 'fallback',
      },
    ];
  }

  // Sắp xếp tuyến ngắn & nhanh nhất làm Tuyến chính (index 0)
  collected.sort((a, b) => a.distanceKm - b.distanceKm);
  return collected.slice(0, 3).map((item, idx) => ({
    ...item,
    label: idx === 0 ? 'Tuyến chính (Đề xuất)' : `Tuyến phụ ${idx} (Dự phòng)`,
    isPrimary: idx === 0,
  }));
}

/**
 * Chọn tối đa maxAnchors điểm mấu chốt dọc vệt GPS (giữ đầu, cuối và các khúc cua lớn)
 * để gửi OSRM khớp đường phố thật mà không vượt quá giới hạn URL.
 */
function pickTrailAnchors(
  points: GpsTrailPoint[],
  maxAnchors: number
): GpsTrailPoint[] {
  // 1. Lọc các điểm quá sát nhau (< 18m) trừ đầu/cuối
  const deduped: GpsTrailPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = deduped[deduped.length - 1];
    const distM = haversineDistanceKm(prev, points[i]) * 1000;
    if (distM >= 18) {
      deduped.push(points[i]);
    }
  }
  const last = points[points.length - 1];
  if (
    deduped.length === 1 ||
    haversineDistanceKm(deduped[deduped.length - 1], last) * 1000 >= 8
  ) {
    deduped.push(last);
  }

  if (deduped.length <= maxAnchors) return deduped;

  const out: GpsTrailPoint[] = [deduped[0]];
  const step = (deduped.length - 1) / (maxAnchors - 1);
  for (let i = 1; i < maxAnchors - 1; i++) {
    out.push(deduped[Math.round(i * step)]);
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}

/** Ánh xạ lại thời gian, tốc độ đo thực tế và góc hướng từ vệt GPS gốc lên đường phố OSRM đã khớp */
function mapTelemetryOntoRoadCoords(
  roadCoords: [number, number][],
  rawPoints: GpsTrailPoint[],
  maxPoints = 360,
  interpolated = false
): GpsTrailPoint[] {
  const simplifiedGeo = downsampleWaypoints(
    roadCoords.map(([lng, lat]) => ({ lat, lng })),
    maxPoints
  );
  if (simplifiedGeo.length < 2) return rawPoints;

  // Tính lũy tích quãng đường trên đường đã khớp
  const cumDist: number[] = [0];
  for (let i = 1; i < simplifiedGeo.length; i++) {
    cumDist.push(
      cumDist[i - 1] + haversineDistanceKm(simplifiedGeo[i - 1], simplifiedGeo[i])
    );
  }
  const totalDist = cumDist[cumDist.length - 1] || 1;
  const rawLastIdx = Math.max(1, rawPoints.length - 1);

  return simplifiedGeo.map((pt, idx) => {
    const frac = totalDist > 0 ? cumDist[idx] / totalDist : idx / (simplifiedGeo.length - 1);
    const rawFloatIdx = frac * rawLastIdx;
    const lo = Math.min(rawLastIdx, Math.floor(rawFloatIdx));
    const hi = Math.min(rawLastIdx, Math.ceil(rawFloatIdx));
    const alpha = rawFloatIdx - lo;
    const pLo = rawPoints[lo];
    const pHi = rawPoints[hi];

    const updatedAt = Math.round(
      pLo.updatedAt + (pHi.updatedAt - pLo.updatedAt) * alpha
    );
    const speedKmh = Number(
      (pLo.speedKmh + (pHi.speedKmh - pLo.speedKmh) * alpha).toFixed(1)
    );
    const accuracy = Math.round(
      pLo.accuracy + (pHi.accuracy - pLo.accuracy) * alpha
    );
    const nextPt = simplifiedGeo[Math.min(simplifiedGeo.length - 1, idx + 1)];
    const prevPt = simplifiedGeo[Math.max(0, idx - 1)];
    const heading =
      idx < simplifiedGeo.length - 1
        ? Math.round(calculateBearing(pt, nextPt))
        : Math.round(calculateBearing(prevPt, pt));

    return {
      lat: pt.lat,
      lng: pt.lng,
      speedKmh,
      heading,
      accuracy,
      updatedAt,
      ...(interpolated ? { interpolated: true } : {}),
    };
  });
}

async function queryOsrmMatch(
  anchors: GpsTrailPoint[]
): Promise<[number, number][] | null> {
  if (anchors.length < 2) return null;
  const coordStr = anchors
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join(';');
  // Public OSRM giới hạn bán kính khớp bản đồ <= 35m (vượt 40m+ trả 400 TooBig)
  const radiuses = anchors.map(() => '30').join(';');
  const url = `${OSRM_MATCH_BASE}/${coordStr}?overview=full&geometries=geojson&gaps=ignore&tidy=true&radiuses=${radiuses}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as OsrmMatchResponse;
    if (
      data.code !== 'Ok' ||
      !Array.isArray(data.matchings) ||
      data.matchings.length !== 1
    ) {
      return null;
    }
    const coords = data.matchings[0]?.geometry?.coordinates;
    return coords && coords.length >= 2 ? coords : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function queryOsrmTrailRoute(
  anchors: GpsTrailPoint[]
): Promise<[number, number][] | null> {
  if (anchors.length < 2) return null;
  const coordStr = anchors
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join(';');
  const url = `${OSRM_BASE}/${coordStr}?overview=full&geometries=geojson&alternatives=false&continue_straight=false`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as OsrmResponse;
    const coords = data.routes?.[0]?.geometry?.coordinates;
    return data.code === 'Ok' && coords && coords.length >= 2 ? coords : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const GPS_GAP_DIST_METERS = 110;
const GPS_GAP_TIME_SEC = 25;
const GPS_GAP_MIN_DIST_FOR_TIME_M = 45;
const MAX_BRIDGE_GAP_METERS = 5500;

/** Kiểm tra xem bước chuyển giữa 2 điểm GPS liên tiếp có phải khoảng hở mất sóng GPS cần nối bù hay không */
export function isGpsDropoutGap(a: GpsTrailPoint, b: GpsTrailPoint): boolean {
  const distM = haversineDistanceKm(a, b) * 1000;
  const dtSec = Math.max(0, ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) / 1000);
  if (distM > GPS_GAP_DIST_METERS) return true;
  if (dtSec >= GPS_GAP_TIME_SEC && distM >= GPS_GAP_MIN_DIST_FOR_TIME_M) return true;
  return false;
}

/**
 * Làm sạch chuỗi GPS thô trước khi tính toán & bám đường:
 * - Sắp xếp tăng dần theo thời gian, loại bỏ điểm trùng lặp tọa độ.
 * - Loại bỏ các điểm nhảy nhiễu tức thời (single-point teleport spike > 150 km/h rồi bật ngược lại vị trí cũ).
 */
export function sanitizeRawTrailPoints(rawPoints: GpsTrailPoint[]): GpsTrailPoint[] {
  if (!rawPoints || rawPoints.length === 0) return [];
  const valid = rawPoints
    .filter(
      (p) =>
        p &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lng) <= 180
    )
    .slice()
    .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));

  if (valid.length <= 2) return valid;

  const cleaned: GpsTrailPoint[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = valid[i];
    const next = i + 1 < valid.length ? valid[i + 1] : null;

    const distPrevM = haversineDistanceKm(prev, curr) * 1000;
    const dtPrevSec = Math.max(0.5, ((curr.updatedAt ?? 0) - (prev.updatedAt ?? 0)) / 1000);
    const impliedKmh = (distPrevM / 1000) / (dtPrevSec / 3600);

    // Loại điểm nhiễu nhảy vọt tức thời rồi quay lại gần vị trí cũ (A -> B_nhiễu -> A')
    if (impliedKmh > 145 && distPrevM > 120 && next) {
      const distPrevNextM = haversineDistanceKm(prev, next) * 1000;
      if (distPrevNextM < distPrevM * 0.55) {
        continue;
      }
    }

    cleaned.push(curr);
  }
  return cleaned;
}

/**
 * Khớp NGAY TỨC THÌ một đoạn vừa di chuyển (từ điểm cũ -> điểm GPS mới nhất) vào đúng đường phố thật OSRM.
 * Hỗ trợ gắn cờ `isGapBridge` để tự động nối đoạn mất sóng GPS bằng nét đứt tím minh bạch trên bản đồ.
 */
export async function snapSegmentToRoad(
  from: GpsTrailPoint,
  to: GpsTrailPoint,
  options?: { isGapBridge?: boolean }
): Promise<GpsTrailPoint[] | null> {
  const straightMeters = haversineDistanceKm(from, to) * 1000;
  if (
    !Number.isFinite(straightMeters) ||
    straightMeters < 3 ||
    straightMeters > MAX_BRIDGE_GAP_METERS
  ) {
    return null;
  }

  const isGapBridge = Boolean(options?.isGapBridge || isGpsDropoutGap(from, to));
  const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}->${to.lat.toFixed(
    5
  )},${to.lng.toFixed(5)}`;
  let roadCoords = segmentRoadCache.get(key) ?? null;

  if (!roadCoords) {
    roadCoords = await queryOsrmTrailRoute([from, to]);
    if (roadCoords && roadCoords.length >= 2) {
      const roadGeo = roadCoords.map(([lng, lat]) => ({ lat, lng }));
      const roadMeters = getPolylineLengthKm(roadGeo) * 1000;
      // Bảo vệ chống OSRM đi vòng cả dãy nhà vì nhiễu < 18m hoặc vòng vèo quá xa khi nối đoạn mất GPS
      if (straightMeters < 18 && roadMeters > straightMeters * 4.5 && roadMeters > 90) {
        return null;
      }
      if (
        isGapBridge &&
        roadMeters > Math.max(straightMeters * 2.8, straightMeters + 450)
      ) {
        return null;
      }
      if (segmentRoadCache.size > 800) {
        segmentRoadCache.clear();
      }
      segmentRoadCache.set(key, roadCoords);
    }
  }

  if (!roadCoords || roadCoords.length < 2) return null;
  return mapTelemetryOntoRoadCoords(
    roadCoords,
    [from, to],
    isGapBridge ? 90 : 60,
    isGapBridge
  );
}

/** Route từng chặng chồng lấn 18 điểm qua OSRM để chuyến 30-60 phút có nhiều khúc cua vẫn bám 100% đường phố thật */
async function queryOsrmChunkedRoute(
  anchors: GpsTrailPoint[]
): Promise<[number, number][] | null> {
  if (anchors.length < 2) return null;
  const CHUNK_SIZE = 18;
  if (anchors.length <= CHUNK_SIZE) {
    return queryOsrmTrailRoute(anchors);
  }

  const chunks: GpsTrailPoint[][] = [];
  for (let start = 0; start < anchors.length - 1; start += CHUNK_SIZE - 1) {
    const slice = anchors.slice(start, start + CHUNK_SIZE);
    if (slice.length >= 2) chunks.push(slice);
  }

  const stitched: [number, number][] = [];
  for (const chunk of chunks) {
    const seg = await queryOsrmTrailRoute(chunk);
    if (seg && seg.length >= 2) {
      if (stitched.length > 0) {
        stitched.push(...seg.slice(1));
      } else {
        stitched.push(...seg);
      }
    }
  }

  return stitched.length >= 2 ? stitched : null;
}

/** Khớp 1 đoạn GPS liên tục (không có khoảng hở mất sóng) vào đường phố thật OSRM */
async function snapContinuousSubSegment(
  subPoints: GpsTrailPoint[],
  maxOutPoints: number
): Promise<{ points: GpsTrailPoint[]; source: 'osrm_match' | 'osrm_route' | 'raw' }> {
  if (subPoints.length < 2) {
    return { points: subPoints, source: 'raw' };
  }

  const anchors = pickTrailAnchors(subPoints, 45);
  if (anchors.length < 2) {
    return { points: subPoints, source: 'raw' };
  }

  let maxGapMeters = 0;
  for (let i = 1; i < anchors.length; i++) {
    const g = haversineDistanceKm(anchors[i - 1], anchors[i]) * 1000;
    if (g > maxGapMeters) maxGapMeters = g;
  }

  if (anchors.length >= 3 && maxGapMeters <= 280) {
    const matchedCoords = await queryOsrmMatch(anchors);
    if (matchedCoords && matchedCoords.length >= 2) {
      return {
        points: mapTelemetryOntoRoadCoords(matchedCoords, subPoints, maxOutPoints, false),
        source: 'osrm_match',
      };
    }
  }

  const routeAnchors = pickTrailAnchors(subPoints, 64);
  const routedCoords = await queryOsrmChunkedRoute(routeAnchors);
  if (routedCoords && routedCoords.length >= 2) {
    return {
      points: mapTelemetryOntoRoadCoords(routedCoords, subPoints, maxOutPoints, false),
      source: 'osrm_route',
    };
  }

  return { points: subPoints, source: 'raw' };
}

/**
 * Khớp vệt GPS thực tế vào ĐÚNG ĐƯỜNG PHỐ THẬT trên OpenStreetMap + TỰ ĐỘNG NỐI ĐOẠN MẤT GPS (OSRM Gap-Bridging):
 * - Tách vệt GPS gốc thành các đoạn có sóng liên tục (nét liền cam) và các khoảng hở mất GPS (>110m hoặc >25s & >=45m).
 * - Tự động gọi OSRM Routing nối liền điểm cuối trước khi mất sóng -> điểm đầu sau khi hồi GPS theo đúng mặt đường thật,
 *   gắn cờ `interpolated: true` để bản đồ vẽ nét đứt tím minh bạch (tránh nối thẳng xuyên nhà).
 * - Trả về thống kê chất lượng GPS (`gpsCoveragePct`, `bridgedSegmentsCount`, `bridgedDistanceKm`, `maxGapSec`).
 */
export async function snapTrailToRoads(
  rawPoints: GpsTrailPoint[]
): Promise<SnappedTrailResult> {
  const cleaned = sanitizeRawTrailPoints(rawPoints);
  if (cleaned.length < 2) {
    return {
      points: cleaned,
      distanceKm: Number(getPolylineLengthKm(cleaned).toFixed(2)),
      source: 'raw',
      bridgedSegmentsCount: 0,
      bridgedDistanceKm: 0,
      gpsCoveragePct: 100,
      maxGapSec: 0,
      bridgedGaps: [],
    };
  }

  const first = cleaned[0];
  const mid = cleaned[Math.floor(cleaned.length / 2)];
  const last = cleaned[cleaned.length - 1];
  const cacheKey = `v2:${cleaned.length}:${first.lat.toFixed(4)},${first.lng.toFixed(
    4
  )}:${mid.lat.toFixed(4)},${mid.lng.toFixed(4)}:${last.lat.toFixed(
    4
  )},${last.lng.toFixed(4)}`;

  const cached = snappedTrailCache.get(cacheKey);
  if (cached) return cached;

  // 1. Tách chuỗi thành các đoạn GPS thật liên tục + đo khoảng mất sóng lớn nhất
  const subSegments: GpsTrailPoint[][] = [];
  let currentSub: GpsTrailPoint[] = [cleaned[0]];
  let maxGapSec = 0;

  for (let i = 1; i < cleaned.length; i++) {
    const prev = cleaned[i - 1];
    const curr = cleaned[i];
    const dtSec = Math.max(0, Math.round(((curr.updatedAt ?? 0) - (prev.updatedAt ?? 0)) / 1000));
    if (dtSec > maxGapSec) maxGapSec = dtSec;

    if (isGpsDropoutGap(prev, curr)) {
      subSegments.push(currentSub);
      currentSub = [curr];
    } else {
      currentSub.push(curr);
    }
  }
  if (currentSub.length > 0) {
    subSegments.push(currentSub);
  }

  // 2. Trường hợp lý tưởng: KHÔNG có khoảng đứt GPS nào -> khớp nguyên 1 vệt mượt
  if (subSegments.length === 1) {
    const single = await snapContinuousSubSegment(cleaned, 360);
    const res: SnappedTrailResult = {
      points: single.points,
      distanceKm: Number(getPolylineLengthKm(single.points).toFixed(2)),
      source: single.source,
      bridgedSegmentsCount: 0,
      bridgedDistanceKm: 0,
      gpsCoveragePct: 100,
      maxGapSec,
      bridgedGaps: [],
    };
    snappedTrailCache.set(cacheKey, res);
    return res;
  }

  // 3. Có khoảng mất GPS -> khớp từng đoạn thật + tự động nối bù OSRM Gap-Bridging ở mỗi khoảng đứt
  const perSegMaxPts = Math.max(40, Math.floor(320 / subSegments.length));
  const combined: GpsTrailPoint[] = [];
  const bridgedGaps: BridgedGapInfo[] = [];
  let realDistKm = 0;
  let bridgedDistKm = 0;
  let overallSource: 'osrm_match' | 'osrm_route' | 'raw' = 'raw';

  for (let sIdx = 0; sIdx < subSegments.length; sIdx++) {
    const seg = subSegments[sIdx];
    const snappedSub = await snapContinuousSubSegment(seg, perSegMaxPts);
    if (snappedSub.source !== 'raw') {
      overallSource = overallSource === 'osrm_match' ? 'osrm_match' : snappedSub.source;
    }
    const segPts = snappedSub.points.map((p) => ({ ...p, interpolated: false }));
    realDistKm += getPolylineLengthKm(segPts);

    if (sIdx > 0 && combined.length > 0 && segPts.length > 0) {
      const pBefore = combined[combined.length - 1];
      const pAfter = segPts[0];
      const straightM = haversineDistanceKm(pBefore, pAfter) * 1000;
      const dtSec = Math.max(
        1,
        Math.round(((pAfter.updatedAt ?? 0) - (pBefore.updatedAt ?? 0)) / 1000)
      );

      if (straightM >= 15 && straightM <= MAX_BRIDGE_GAP_METERS) {
        const bridgePts = await snapSegmentToRoad(pBefore, pAfter, {
          isGapBridge: true,
        });
        if (bridgePts && bridgePts.length >= 2) {
          const bridgeKm = getPolylineLengthKm(bridgePts);
          bridgedDistKm += bridgeKm;
          const midPt = bridgePts[Math.floor(bridgePts.length / 2)];
          bridgedGaps.push({
            fromLat: pBefore.lat,
            fromLng: pBefore.lng,
            toLat: pAfter.lat,
            toLng: pAfter.lng,
            midLat: midPt.lat,
            midLng: midPt.lng,
            distanceMeters: Math.round(bridgeKm * 1000),
            durationSec: dtSec,
          });
          overallSource = overallSource === 'raw' ? 'osrm_route' : overallSource;
          // Nối cầu nội suy (giữ đỉnh chuyển tiếp để vẽ nét đứt tím khớp khít 2 đầu đoạn thật!)
          combined.push(...bridgePts.slice(1, -1));
        }
      }
    }

    combined.push(...segPts);
  }

  const totalDistKm = Number((realDistKm + bridgedDistKm).toFixed(2));
  const gpsCoveragePct =
    totalDistKm > 0
      ? Math.max(
          5,
          Math.min(100, Math.round((realDistKm / Math.max(0.01, realDistKm + bridgedDistKm)) * 100))
        )
      : 100;

  const res: SnappedTrailResult = {
    points: combined,
    distanceKm: totalDistKm > 0 ? totalDistKm : Number(getPolylineLengthKm(combined).toFixed(2)),
    source: overallSource,
    bridgedSegmentsCount: bridgedGaps.length,
    bridgedDistanceKm: Number(bridgedDistKm.toFixed(2)),
    gpsCoveragePct,
    maxGapSec,
    bridgedGaps,
  };
  snappedTrailCache.set(cacheKey, res);
  return res;
}
