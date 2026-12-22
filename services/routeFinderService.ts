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
  name?: string;
  address?: string;
  lat: number;
  lng: number;
  source: 'local_landmark' | 'osm_photon' | 'osm_nominatim';
}

/** Chuẩn hóa tiếng Việt không dấu + đồng nhất i/y (kí/ký, ktx) để tìm địa điểm chuẩn xác */
export function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\bktx\b/g, 'ky tuc xa')
    .replace(/\bki tuc xa\b/g, 'ky tuc xa')
    .replace(/\bdhqg\b/g, 'dai hoc quoc gia')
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
  {
    label: 'Ký túc xá Khu A ĐHQG TP.HCM, Tạ Quang Bửu, Đông Hòa',
    name: 'Ký túc xá Khu A ĐHQG TP.HCM',
    address: 'Tạ Quang Bửu, Đông Hòa, TP. Thủ Đức / Dĩ An',
    lat: 10.877777,
    lng: 106.805644,
    source: 'local_landmark',
  },
  {
    label: 'Ký túc xá Khu B ĐHQG TP.HCM, Trần Đại Nghĩa, Đông Hòa',
    name: 'Ký túc xá Khu B ĐHQG TP.HCM',
    address: 'Trần Đại Nghĩa, Đông Hòa, TP. Thủ Đức / Dĩ An',
    lat: 10.883564,
    lng: 106.778577,
    source: 'local_landmark',
  },
  {
    label: 'HUTECH Khu E – Khu Công nghệ cao, TP. Thủ Đức',
    name: 'Đại học HUTECH – Khu Công nghệ cao (Khu E)',
    address: 'Phân khu đào tạo E1, Khu Công nghệ cao, TP. Thủ Đức',
    lat: 10.855575,
    lng: 106.785373,
    source: 'local_landmark',
  },
  {
    label: 'Ngã tư Thủ Đức, Võ Văn Ngân – Xa lộ Hà Nội',
    name: 'Ngã tư Thủ Đức',
    address: 'Võ Văn Ngân – Xa lộ Hà Nội, TP. Thủ Đức',
    lat: 10.84952,
    lng: 106.77318,
    source: 'local_landmark',
  },
  {
    label: 'Bến xe Miền Đông mới, TP. Thủ Đức',
    name: 'Bến xe Miền Đông mới',
    address: '501 Hoàng Hữu Nam, Long Bình, TP. Thủ Đức',
    lat: 10.87948,
    lng: 106.81412,
    source: 'local_landmark',
  },
];

/**
 * Tìm tọa độ địa chỉ / tên đường tại Việt Nam (TP.HCM, Thủ Đức, Bình Dương...):
 * Kết hợp dữ liệu trạm nội bộ + Photon OpenStreetMap (hỗ trợ fuzzy tiếng Việt cực tốt) + Nominatim miễn phí.
 */
export async function searchPickupLocation(
  query: string,
  stops: Stop[]
): Promise<GeocodedPlace[]> {
  const clean = query.trim();
  if (!clean) return QUICK_PICKUP_AREAS.slice(0, 6);

  const normQ = stripVietnameseAccents(clean);
  const tokens = normQ
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const matches: GeocodedPlace[] = [];

  const pushUnique = (place: GeocodedPlace) => {
    const dup = matches.some(
      (m) =>
        haversineDistanceKm(m, place) < 0.07 ||
        stripVietnameseAccents(m.label) === stripVietnameseAccents(place.label)
    );
    if (!dup) matches.push(place);
  };

  // 1. Khớp trước với các trạm dừng đang có trong hệ thống
  for (const st of stops) {
    if (st.isSchool) continue;
    const hay = stripVietnameseAccents(`${st.name} ${st.address}`);
    if (
      hay.includes(normQ) ||
      (tokens.length >= 2 && tokens.every((tk) => hay.includes(tk)))
    ) {
      pushUnique({
        label: `${st.name} — ${st.address}`,
        name: st.name,
        address: st.address,
        lat: st.lat,
        lng: st.lng,
        source: 'local_landmark',
      });
    }
  }

  // 2. Khớp với danh sách địa điểm nổi bật TP.HCM / Thủ Đức / Làng ĐH
  for (const area of QUICK_PICKUP_AREAS) {
    const hay = stripVietnameseAccents(
      `${area.label} ${area.name ?? ''} ${area.address ?? ''}`
    );
    if (
      hay.includes(normQ) ||
      (tokens.length >= 2 && tokens.every((tk) => hay.includes(tk)))
    ) {
      pushUnique(area);
    }
  }

  // 3. Tra cứu song song Photon (Komoot/OSM - rất nhạy tiếng Việt, miễn phí) & Nominatim (OSM)
  const photonPromise = (async (): Promise<GeocodedPlace[]> => {
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
        clean
      )}&lat=10.8231&lon=106.7100&limit=6`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: {
            name?: string;
            housenumber?: string;
            street?: string;
            district?: string;
            locality?: string;
            city?: string;
            state?: string;
            countrycode?: string;
          };
        }>;
      };
      const out: GeocodedPlace[] = [];
      for (const feat of data.features ?? []) {
        const coords = feat.geometry?.coordinates;
        const p = feat.properties;
        if (!coords || coords.length < 2 || !p) continue;
        // Ưu tiên kết quả trong lãnh thổ Việt Nam
        if (p.countrycode && p.countrycode.toUpperCase() !== 'VN') continue;
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const streetFull = [p.housenumber, p.street].filter(Boolean).join(' ');
        const name = p.name || streetFull || p.district || p.city || clean;
        const addrParts = [
          streetFull && streetFull !== name ? streetFull : null,
          p.district || p.locality,
          p.city || p.state,
        ].filter(Boolean);
        const address = addrParts.join(', ') || name;
        const label =
          address && address !== name ? `${name} — ${address}` : name;

        out.push({
          label,
          name,
          address,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          source: 'osm_photon',
        });
      }
      return out;
    } catch {
      return [];
    }
  })();

  const nominatimPromise = (async (): Promise<GeocodedPlace[]> => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&countrycodes=vn&viewbox=106.35,11.16,107.05,10.35&accept-language=vi&q=${encodeURIComponent(
        clean
      )}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return [];
      const data = (await res.json()) as Array<{
        name?: string;
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      const out: GeocodedPlace[] = [];
      const userTypedCityOnly =
        normQ === 'ho chi minh' || normQ === 'tphcm' || normQ === 'tp hcm';
      for (const item of data) {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !item.display_name)
          continue;
        const shortLabel = item.display_name
          .split(',')
          .slice(0, 4)
          .join(',')
          .trim();
        // Bỏ qua kết quả rơi về tâm "Ho Chi Minh City" chung chung khi người dùng tìm địa điểm cụ thể
        const normLabel = stripVietnameseAccents(shortLabel);
        if (
          !userTypedCityOnly &&
          (normLabel === 'ho chi minh city, vietnam' ||
            normLabel === 'thanh pho ho chi minh, viet nam')
        ) {
          continue;
        }
        const firstName =
          item.name?.trim() || shortLabel.split(',')[0]?.trim() || shortLabel;
        out.push({
          label: shortLabel,
          name: firstName,
          address: shortLabel,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          source: 'osm_nominatim',
        });
      }
      return out;
    } catch {
      return [];
    }
  })();

  const [photonRes, nominatimRes] = await Promise.all([
    photonPromise,
    nominatimPromise,
  ]);
  for (const item of photonRes) pushUnique(item);
  for (const item of nominatimRes) pushUnique(item);

  return matches.slice(0, 7);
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
