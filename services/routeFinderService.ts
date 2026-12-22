import { Bus, BusRoute, GeoPoint, RouteShift, Stop, Student } from '@/types';
import { haversineDistanceKm } from './geoService';

export interface RouteMatchResult {
  route: BusRoute;
  nearestStop: Stop;
  bus: Bus | null;
  stopDistanceKm: number;
  stopDistanceMeters: number;
  routeCorridorMeters: number;
  walkMinutes: number;
  scheduledTime: string;
  withinTimeWindow: boolean;
  timeDiffMinutes: number;
  registeredCount: number;
  capacity: number;
  availableSeats: number;
  canBoard: boolean;
  matchLevel: 'excellent' | 'good' | 'far';
  matchLabel: string;
  keywordMatched: boolean;
  keywordScore: number;
}

export interface GeocodedPlace {
  label: string;
  lat: number;
  lng: number;
  source: 'local_landmark' | 'osm_nominatim';
}

/** Chuẩn hóa tiếng Việt không dấu để tìm kiếm tên đường/khu vực cực nhanh */
export function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/** Đổi HH:mm sang số phút từ 00:00 */
export function parseTimeToMinutes(hhmm: string): number {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Khoảng cách vuông góc gần đúng (km) từ điểm P đến đoạn thẳng AB */
function distancePointToSegmentKm(
  p: GeoPoint,
  a: GeoPoint,
  b: GeoPoint
): number {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return haversineDistanceKm(p, a);
  const t = Math.max(
    0,
    Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / lenSq)
  );
  const proj: GeoPoint = {
    lat: a.lat + t * dy,
    lng: a.lng + t * dx,
  };
  return haversineDistanceKm(p, proj);
}

/** Khoảng cách ngắn nhất (km) từ vị trí người dùng tới hành lang tuyến đường polyline */
export function minDistanceToPolylineKm(
  point: GeoPoint,
  polyline: GeoPoint[]
): number {
  if (polyline.length === 0) return Infinity;
  if (polyline.length === 1) return haversineDistanceKm(point, polyline[0]);
  let minKm = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = distancePointToSegmentKm(point, polyline[i], polyline[i + 1]);
    if (d < minKm) minKm = d;
  }
  return minKm;
}

/** Các khu vực/địa điểm nổi bật TP.HCM để gợi ý 1 chạm & dự phòng khi offline */
export const QUICK_PICKUP_AREAS: GeocodedPlace[] = [
  {
    label: 'Ngã tư Hàng Xanh, Bình Thạnh',
    lat: 10.8012,
    lng: 106.7113,
    source: 'local_landmark',
  },
  {
    label: 'HUTECH – Điện Biên Phủ, Bình Thạnh',
    lat: 10.8018,
    lng: 106.7146,
    source: 'local_landmark',
  },
  {
    label: 'Vinhomes Central Park, Nguyễn Hữu Cảnh',
    lat: 10.7945,
    lng: 106.7218,
    source: 'local_landmark',
  },
  {
    label: 'Công viên Lê Văn Tám, Võ Thị Sáu, Q.1',
    lat: 10.7897,
    lng: 106.6941,
    source: 'local_landmark',
  },
  {
    label: 'Phú Mỹ Hưng – Crescent Mall, Quận 7',
    lat: 10.7294,
    lng: 106.7192,
    source: 'local_landmark',
  },
  {
    label: 'Lotte Mart Quận 7, Nguyễn Hữu Thọ',
    lat: 10.7408,
    lng: 106.7016,
    source: 'local_landmark',
  },
  {
    label: 'Đường Khánh Hội, Quận 4',
    lat: 10.7595,
    lng: 106.6997,
    source: 'local_landmark',
  },
  {
    label: 'Phan Xích Long, Phú Nhuận',
    lat: 10.7996,
    lng: 106.689,
    source: 'local_landmark',
  },
  {
    label: 'Nhà thờ Tân Định, Hai Bà Trưng, Q.3',
    lat: 10.789,
    lng: 106.6908,
    source: 'local_landmark',
  },
];

/**
 * Tìm tọa độ địa chỉ / tên đường tại TP.HCM (ưu tiên địa danh/trạm nội bộ + OpenStreetMap Nominatim miễn phí).
 */
export async function searchPickupLocation(
  query: string,
  stops: Stop[]
): Promise<GeocodedPlace[]> {
  const clean = query.trim();
  if (!clean) return QUICK_PICKUP_AREAS.slice(0, 5);

  const normQ = stripVietnameseAccents(clean);
  const localMatches: GeocodedPlace[] = [];

  // 1. Khớp trước với các trạm dừng đang có trong hệ thống
  for (const st of stops) {
    if (st.isSchool) continue;
    const hay = stripVietnameseAccents(`${st.name} ${st.address}`);
    if (hay.includes(normQ)) {
      localMatches.push({
        label: `${st.name} — ${st.address}`,
        lat: st.lat,
        lng: st.lng,
        source: 'local_landmark',
      });
    }
  }

  // 2. Khớp với danh sách khu vực TP.HCM phổ biến
  for (const area of QUICK_PICKUP_AREAS) {
    if (
      stripVietnameseAccents(area.label).includes(normQ) &&
      !localMatches.some(
        (m) => haversineDistanceKm(m, area) < 0.08
      )
    ) {
      localMatches.push(area);
    }
  }

  if (localMatches.length >= 3) {
    return localMatches.slice(0, 5);
  }

  // 3. Tra cứu miễn phí qua OpenStreetMap Nominatim cho mọi con đường bất kỳ ở TP.HCM
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&countrycodes=vn&q=${encodeURIComponent(
      `${clean}, Ho Chi Minh City`
    )}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      for (const item of data) {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng) && item.display_name) {
          localMatches.push({
            label: item.display_name
              .split(',')
              .slice(0, 3)
              .join(',')
              .trim(),
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            source: 'osm_nominatim',
          });
        }
      }
    }
  } catch {
    // Giữ kết quả local nếu mạng chặn Nominatim
  }

  return localMatches.slice(0, 6);
}

/**
 * Tra cứu ngược (Reverse Geocode) tên đường / địa chỉ miễn phí qua OpenStreetMap Nominatim
 * khi Admin chấm vị trí trạm dừng hoặc điểm đích trực tiếp trên bản đồ.
 */
export async function reverseGeocodePoint(
  lat: number,
  lng: number
): Promise<{ name: string; address: string } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&addressdetails=1&accept-language=vi&lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lng.toFixed(6))}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: {
        road?: string;
        house_number?: string;
        suburb?: string;
        quarter?: string;
        neighbourhood?: string;
        city_district?: string;
        county?: string;
        city?: string;
        amenity?: string;
        building?: string;
      };
    };
    const addr = data.address;
    const shortName =
      data.name ||
      addr?.amenity ||
      addr?.building ||
      (addr?.road
        ? addr.house_number
          ? `${addr.house_number} ${addr.road}`
          : `Đường ${addr.road}`
        : null) ||
      addr?.suburb ||
      addr?.quarter ||
      '';

    const parts = [
      addr?.house_number && addr?.road
        ? `${addr.house_number} ${addr.road}`
        : addr?.road,
      addr?.quarter || addr?.suburb || addr?.neighbourhood,
      addr?.city_district || addr?.county,
      addr?.city,
    ].filter(Boolean);

    const fullAddress =
      parts.length > 0
        ? parts.join(', ')
        : data.display_name
            ?.split(',')
            .slice(0, 4)
            .join(',')
            .trim() ?? '';

    if (!shortName && !fullAddress) return null;
    return {
      name: shortName || fullAddress.split(',')[0] || 'Điểm dừng trên bản đồ',
      address: fullAddress || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    };
  } catch {
    return null;
  }
}

/**
 * Quét tất cả tuyến xe & trạm dừng để tìm chuyến đi qua gần đường/vị trí đón của phụ huynh,
 * tính khoảng cách (m/km), phút đi bộ, khớp khung giờ và kiểm tra chỗ trống có thể lên xe.
 */
export function findMatchingRoutesAndStops(params: {
  routes: BusRoute[];
  stops: Stop[];
  buses: Bus[];
  students: Student[];
  userPoint: GeoPoint | null;
  addressQuery?: string;
  timeFrom?: string; // HH:mm
  timeTo?: string; // HH:mm
  shiftFilter?: 'all' | RouteShift;
  maxRadiusKm?: number;
}): RouteMatchResult[] {
  const {
    routes,
    stops,
    buses,
    students,
    userPoint,
    addressQuery = '',
    timeFrom = '06:00',
    timeTo = '07:30',
    shiftFilter = 'all',
    maxRadiusKm = 2.0,
  } = params;

  const fromMin = parseTimeToMinutes(timeFrom);
  const toMin = parseTimeToMinutes(timeTo);
  const normQuery = stripVietnameseAccents(addressQuery);
  const cleanTokensText = normQuery.replace(/[^a-z0-9\s]/g, ' ');
  const queryTokens = cleanTokensText
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const results: RouteMatchResult[] = [];

  for (const route of routes) {
    if (!route.isActive) continue;
    if (shiftFilter !== 'all' && route.shift !== shiftFilter) continue;

    const pickupStops = stops
      .filter((s) => s.routeId === route.id && !s.isSchool)
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (pickupStops.length === 0) continue;

    const bus = buses.find((b) => b.routeId === route.id) ?? null;
    const registeredCount = students.filter(
      (s) => s.routeId === route.id
    ).length;
    const capacity = bus?.capacity ?? 16;
    const availableSeats = Math.max(0, capacity - registeredCount);

    // Xác định trạm gần nhất theo tọa độ GPS/bản đồ hoặc theo từ khóa tên đường
    let bestStop = pickupStops[0];
    let bestStopDistKm = 0;
    let routeCorridorKm = 0;
    let keywordMatched = false;
    let keywordScore = 0;

    if (userPoint) {
      let minDist = Infinity;
      for (const st of pickupStops) {
        const d = haversineDistanceKm(userPoint, { lat: st.lat, lng: st.lng });
        if (d < minDist) {
          minDist = d;
          bestStop = st;
        }
      }
      bestStopDistKm = minDist;
      const poly =
        route.waypoints.length >= 2
          ? route.waypoints
          : pickupStops.map((s) => ({ lat: s.lat, lng: s.lng }));
      routeCorridorKm = minDistanceToPolylineKm(userPoint, poly);
    }

    if (queryTokens.length > 0) {
      let bestScore = 0;
      const routeHay = stripVietnameseAccents(
        `${route.name} ${route.description}`
      );
      for (const st of pickupStops) {
        const stopHay = stripVietnameseAccents(`${st.name} ${st.address}`);
        let score = 0;
        for (const tk of queryTokens) {
          if (stopHay.includes(tk)) score += 2;
          else if (routeHay.includes(tk)) score += 1;
        }
        // Thưởng điểm cao khi tên trạm xuất hiện trọn vẹn trong chuỗi người dùng nhập
        const normStopName = stripVietnameseAccents(st.name);
        if (normStopName.length >= 4 && cleanTokensText.includes(normStopName)) {
          score += 6;
        }
        if (score > bestScore) {
          bestScore = score;
          if (!userPoint && score > 0) {
            bestStop = st;
          }
        }
      }
      keywordScore = bestScore;
      keywordMatched = bestScore >= 2;
    }

    const stopMin = parseTimeToMinutes(bestStop.scheduledTime);
    const withinTimeWindow =
      fromMin <= toMin
        ? stopMin >= fromMin && stopMin <= toMin
        : true;
    const timeDiffMinutes = withinTimeWindow
      ? 0
      : stopMin < fromMin
        ? fromMin - stopMin
        : stopMin - toMin;

    const stopDistanceMeters = Math.round(bestStopDistKm * 1000);
    const routeCorridorMeters = Math.round(routeCorridorKm * 1000);
    // Hệ số đường đi bộ 1.2x, tốc độ đi bộ trung bình 75 m/phút (~4.5 km/h)
    const walkMinutes = userPoint
      ? Math.max(1, Math.round((stopDistanceMeters * 1.2) / 75))
      : 0;

    const withinRadius = !userPoint || bestStopDistKm <= maxRadiusKm;
    const canBoard = availableSeats > 0 && withinTimeWindow && withinRadius;

    let matchLevel: 'excellent' | 'good' | 'far' = 'good';
    let matchLabel = 'Đi qua khu vực gần bạn';

    if (userPoint) {
      if (bestStopDistKm <= Math.min(0.9, maxRadiusKm) && withinTimeWindow && availableSeats > 0) {
        matchLevel = 'excellent';
        matchLabel = 'Rất gần & khớp giờ • Có thể lên xe ngay';
      } else if (withinRadius && withinTimeWindow && availableSeats > 0) {
        matchLevel = 'excellent';
        matchLabel = 'Trong bán kính & khớp giờ • Có thể lên xe';
      } else if (withinRadius && !withinTimeWindow && availableSeats > 0) {
        matchLevel = 'good';
        matchLabel = `Đi qua gần nhà • Lệch khung giờ ${timeDiffMinutes} phút`;
      } else if (availableSeats === 0) {
        matchLevel = 'good';
        matchLabel = 'Xe tuyến này hiện đã đủ chỗ';
      } else {
        matchLevel = 'far';
        matchLabel = `Cách vị trí chọn ${bestStopDistKm.toFixed(1)} km (ngoài bán kính)`;
      }
    } else if (keywordMatched && withinTimeWindow && availableSeats > 0) {
      matchLevel = 'excellent';
      matchLabel = 'Khớp tên đường & khung giờ • Có thể lên xe';
    } else if (withinTimeWindow && availableSeats > 0) {
      matchLevel = 'good';
      matchLabel = 'Khớp khung giờ • Còn chỗ trống';
    } else {
      matchLevel = 'far';
      matchLabel = `Lệch khung giờ ${timeDiffMinutes} phút`;
    }

    results.push({
      route,
      nearestStop: bestStop,
      bus,
      stopDistanceKm: Number(bestStopDistKm.toFixed(2)),
      stopDistanceMeters,
      routeCorridorMeters,
      walkMinutes,
      scheduledTime: bestStop.scheduledTime,
      withinTimeWindow,
      timeDiffMinutes,
      registeredCount,
      capacity,
      availableSeats,
      canBoard,
      matchLevel,
      matchLabel,
      keywordMatched,
      keywordScore,
    });
  }

  // Sắp xếp ưu tiên: Có thể lên xe -> khớp từ khóa mạnh nhất -> gần nhất -> ít lệch giờ nhất
  return results.sort((a, b) => {
    const rank = { excellent: 0, good: 1, far: 2 };
    if (rank[a.matchLevel] !== rank[b.matchLevel]) {
      return rank[a.matchLevel] - rank[b.matchLevel];
    }
    if (!userPoint && a.keywordScore !== b.keywordScore) {
      return b.keywordScore - a.keywordScore;
    }
    if (a.keywordMatched !== b.keywordMatched) {
      return a.keywordMatched ? -1 : 1;
    }
    if (userPoint && a.stopDistanceMeters !== b.stopDistanceMeters) {
      return a.stopDistanceMeters - b.stopDistanceMeters;
    }
    return a.timeDiffMinutes - b.timeDiffMinutes;
  });
}
