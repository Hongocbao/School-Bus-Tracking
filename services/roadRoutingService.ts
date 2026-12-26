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

export interface SnappedTrailResult {
  points: GpsTrailPoint[];
  distanceKm: number;
  source: 'osrm_match' | 'osrm_route' | 'raw';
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
  maxPoints = 360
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

/**
 * Khớp NGAY TỨC THÌ một đoạn vừa di chuyển (từ điểm cũ -> điểm GPS mới nhất) vào đúng đường phố thật OSRM.
 * Dùng cho chế độ "đi tới đâu ghi & vẽ đường bám sát đường phố thật tới đó" (incremental live road tracing).
 */
export async function snapSegmentToRoad(
  from: GpsTrailPoint,
  to: GpsTrailPoint
): Promise<GpsTrailPoint[] | null> {
  const straightMeters = haversineDistanceKm(from, to) * 1000;
  if (!Number.isFinite(straightMeters) || straightMeters < 3) {
    return null;
  }

  const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}->${to.lat.toFixed(
    5
  )},${to.lng.toFixed(5)}`;
  let roadCoords = segmentRoadCache.get(key) ?? null;

  if (!roadCoords) {
    roadCoords = await queryOsrmTrailRoute([from, to]);
    if (roadCoords && roadCoords.length >= 2) {
      // Bảo vệ chống OSRM đi vòng cả dãy nhà chỉ vì nhiễu nhỏ < 18m tại chỗ
      const roadGeo = roadCoords.map(([lng, lat]) => ({ lat, lng }));
      const roadMeters = getPolylineLengthKm(roadGeo) * 1000;
      if (straightMeters < 18 && roadMeters > straightMeters * 4.5 && roadMeters > 90) {
        return null;
      }
      if (segmentRoadCache.size > 800) {
        segmentRoadCache.clear();
      }
      segmentRoadCache.set(key, roadCoords);
    }
  }

  if (!roadCoords || roadCoords.length < 2) return null;
  return mapTelemetryOntoRoadCoords(roadCoords, [from, to], 60);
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

/**
 * Khớp vệt GPS thực tế (kể cả khi tài xế rẽ sang tuyến đường khác so với lộ trình Admin thiết kế
 * hoặc bị thưa điểm GPS) vào ĐÚNG ĐƯỜNG PHỐ THẬT trên OpenStreetMap bằng OSRM Map Matching + Chunked Routing.
 * Tránh tuyệt đối hiện tượng vẽ đường thẳng "xuyên lục địa" cắt ngang nhà dân/sông ngòi.
 */
export async function snapTrailToRoads(
  rawPoints: GpsTrailPoint[]
): Promise<SnappedTrailResult> {
  if (!rawPoints || rawPoints.length < 2) {
    return {
      points: rawPoints ?? [],
      distanceKm: getPolylineLengthKm(rawPoints ?? []),
      source: 'raw',
    };
  }

  const first = rawPoints[0];
  const mid = rawPoints[Math.floor(rawPoints.length / 2)];
  const last = rawPoints[rawPoints.length - 1];
  const cacheKey = `${rawPoints.length}:${first.lat.toFixed(4)},${first.lng.toFixed(
    4
  )}:${mid.lat.toFixed(4)},${mid.lng.toFixed(4)}:${last.lat.toFixed(
    4
  )},${last.lng.toFixed(4)}`;

  const cached = snappedTrailCache.get(cacheKey);
  if (cached) return cached;

  const anchors = pickTrailAnchors(rawPoints, 45);
  if (anchors.length < 2) {
    return {
      points: rawPoints,
      distanceKm: getPolylineLengthKm(rawPoints),
      source: 'raw',
    };
  }

  // Kiểm tra khoảng hở lớn nhất giữa 2 điểm liên tiếp
  let maxGapMeters = 0;
  for (let i = 1; i < anchors.length; i++) {
    const g = haversineDistanceKm(anchors[i - 1], anchors[i]) * 1000;
    if (g > maxGapMeters) maxGapMeters = g;
  }

  // 1. Thử OSRM Map Matching (radius=30m) nếu vệt GPS tương đối đều
  if (anchors.length >= 3 && maxGapMeters <= 280) {
    const matchedCoords = await queryOsrmMatch(anchors);
    if (matchedCoords && matchedCoords.length >= 2) {
      const snapped = mapTelemetryOntoRoadCoords(matchedCoords, rawPoints, 360);
      const res: SnappedTrailResult = {
        points: snapped,
        distanceKm: Number(getPolylineLengthKm(snapped).toFixed(2)),
        source: 'osrm_match',
      };
      snappedTrailCache.set(cacheKey, res);
      return res;
    }
  }

  // 2. Chunked OSRM Route (tới 64 điểm mấu chốt chia từng chặng 18 điểm) — bám 100% đường phố thật kể cả khi rẽ nhiều khúc cua hoặc thưa điểm
  const routeAnchors = pickTrailAnchors(rawPoints, 64);
  const routedCoords = await queryOsrmChunkedRoute(routeAnchors);
  if (routedCoords && routedCoords.length >= 2) {
    const snapped = mapTelemetryOntoRoadCoords(routedCoords, rawPoints, 360);
    const res: SnappedTrailResult = {
      points: snapped,
      distanceKm: Number(getPolylineLengthKm(snapped).toFixed(2)),
      source: 'osrm_route',
    };
    snappedTrailCache.set(cacheKey, res);
    return res;
  }

  return {
    points: rawPoints,
    distanceKm: Number(getPolylineLengthKm(rawPoints).toFixed(2)),
    source: 'raw',
  };
}
