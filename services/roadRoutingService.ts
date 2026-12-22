import { GeoPoint, RouteAlternativePath } from '@/types';
import { haversineDistanceKm } from './geoService';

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
