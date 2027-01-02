import { NextRequest, NextResponse } from 'next/server';
import type { RoadSegmentInfo } from '@/types';

export const dynamic = 'force-dynamic';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'public, max-age=180',
};

interface CacheEntry {
  data: RoadSegmentInfo;
  expiresAt: number;
}

const roadCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;

interface OverpassWay {
  tags?: Record<string, string>;
}

const IGNORED_HIGHWAYS = new Set([
  'footway',
  'path',
  'steps',
  'pedestrian',
  'cycleway',
  'track',
  'bridleway',
  'corridor',
  'construction',
  'proposed',
]);

const HIGHWAY_PRIORITY: Record<string, number> = {
  motorway: 100,
  trunk: 90,
  primary: 80,
  secondary: 70,
  tertiary: 60,
  unclassified: 45,
  residential: 40,
  service: 25,
  living_street: 20,
  motorway_link: 75,
  trunk_link: 68,
  primary_link: 62,
  secondary_link: 55,
  tertiary_link: 48,
};

function parseOsmMaxSpeed(raw?: string): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  const match = /^(\d{2,3})/.exec(cleaned);
  if (!match) return null;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val < 10 || val > 130) return null;
  return cleaned.includes('mph') ? Math.round(val * 1.609) : val;
}

/**
 * Quy đổi tốc độ cho phép theo Thông tư 38/2024/TT-BGTVT (Việt Nam)
 * áp dụng cho xe buýt đưa đón học sinh trong khu vực đô thị / đông dân cư
 * khi đoạn đường OpenStreetMap chưa có thẻ `maxspeed`.
 */
function deriveVietnamRoadRule(
  highwayType: string,
  tags?: Record<string, string>
): {
  highwayLabel: string;
  speedLimitKmh: number;
  minSpeedKmh: number | null;
  slowTrafficKmh: number;
} {
  const lanes = Number(tags?.lanes ?? 0);
  const isOneWayOrDivided =
    tags?.oneway === 'yes' ||
    tags?.dual_carriageway === 'yes' ||
    lanes >= 4;

  switch (highwayType) {
    case 'motorway':
    case 'motorway_link':
      return {
        highwayLabel: 'Đường cao tốc',
        speedLimitKmh: 80,
        minSpeedKmh: 60,
        slowTrafficKmh: 35,
      };
    case 'trunk':
    case 'trunk_link':
      return {
        highwayLabel: 'Quốc lộ / Trục chính',
        speedLimitKmh: isOneWayOrDivided ? 60 : 50,
        minSpeedKmh: null,
        slowTrafficKmh: 12,
      };
    case 'primary':
    case 'primary_link':
      return {
        highwayLabel: 'Đường trục chính đô thị',
        speedLimitKmh: isOneWayOrDivided ? 60 : 50,
        minSpeedKmh: null,
        slowTrafficKmh: 10,
      };
    case 'secondary':
    case 'secondary_link':
      return {
        highwayLabel: 'Đường liên quận / đường lớn',
        speedLimitKmh: 50,
        minSpeedKmh: null,
        slowTrafficKmh: 10,
      };
    case 'tertiary':
    case 'tertiary_link':
      return {
        highwayLabel: 'Đường nhánh khu vực',
        speedLimitKmh: 50,
        minSpeedKmh: null,
        slowTrafficKmh: 8,
      };
    case 'residential':
    case 'unclassified':
      return {
        highwayLabel: 'Đường khu dân cư / gần trường',
        speedLimitKmh: 40,
        minSpeedKmh: null,
        slowTrafficKmh: 8,
      };
    case 'living_street':
    case 'service':
      return {
        highwayLabel: 'Đường nội bộ / hẻm / cổng trường',
        speedLimitKmh: 25,
        minSpeedKmh: null,
        slowTrafficKmh: 5,
      };
    default:
      return {
        highwayLabel: 'Đường đô thị',
        speedLimitKmh: 50,
        minSpeedKmh: null,
        slowTrafficKmh: 10,
      };
  }
}

async function queryOverpassRoad(
  lat: number,
  lng: number
): Promise<OverpassWay[]> {
  const query = `[out:json][timeout:4];way(around:45,${lat.toFixed(6)},${lng.toFixed(
    6
  )})["highway"];out tags 8;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4200);
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'SchoolBusTracking-HUTECH/1.0 (educational-project)',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { elements?: OverpassWay[] };
    return Array.isArray(data.elements) ? data.elements : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function queryNominatimReverse(
  lat: number,
  lng: number
): Promise<{
  roadName: string;
  address: string;
  highwayType: string | null;
  extratags: Record<string, string>;
} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4200);
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&addressdetails=1&extratags=1&accept-language=vi&lat=${lat.toFixed(
      6
    )}&lon=${lng.toFixed(6)}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SchoolBusTracking-HUTECH/1.0 (educational-project)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      category?: string;
      type?: string;
      extratags?: Record<string, string>;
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
      };
    };
    const addr = data.address;
    const roadName =
      addr?.road ||
      data.name ||
      addr?.amenity ||
      addr?.quarter ||
      addr?.suburb ||
      '';
    const parts = [
      addr?.house_number && addr?.road
        ? `${addr.house_number} ${addr.road}`
        : addr?.road || data.name,
      addr?.quarter || addr?.suburb || addr?.neighbourhood,
      addr?.city_district || addr?.county,
      addr?.city,
    ].filter(Boolean);
    const nomHighway =
      data.category === 'highway' &&
      data.type &&
      !IGNORED_HIGHWAYS.has(data.type)
        ? data.type
        : null;
    return {
      roadName,
      address:
        parts.length > 0
          ? parts.join(', ')
          : data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      highwayType: nomHighway,
      extratags: data.extratags ?? {},
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get('lat'));
  const lng = Number(searchParams.get('lng'));

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return NextResponse.json(
      { ok: false, error: 'Tọa độ (lat, lng) không hợp lệ.' },
      { status: 400, headers: JSON_HEADERS }
    );
  }

  // Grid cache ~22m (0.0002 deg) giúp phản hồi tức thì khi xe chạy lặp tuyến
  const cacheKey = `${(Math.round(lat * 5000) / 5000).toFixed(4)},${(
    Math.round(lng * 5000) / 5000
  ).toFixed(4)}`;
  const cached = roadCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(
      { ok: true, road: cached.data, cached: true },
      { headers: JSON_HEADERS }
    );
  }

  const [ways, nominatim] = await Promise.all([
    queryOverpassRoad(lat, lng),
    queryNominatimReverse(lat, lng),
  ]);

  const drivableWays = ways.filter((w) => {
    const hw = w.tags?.highway;
    return Boolean(hw && !IGNORED_HIGHWAYS.has(hw));
  });

  // Chọn tuyến đường chính phù hợp nhất; ưu tiên tuyến có tên trùng Nominatim hoặc cấp đường lớn có gắn maxspeed
  const nomRoadLower = (nominatim?.roadName || '').toLowerCase();
  const scored = drivableWays
    .map((w) => {
      const tags = w.tags ?? {};
      const hw = tags.highway ?? 'unclassified';
      const basePrio = HIGHWAY_PRIORITY[hw] ?? 30;
      const busSpeed = parseOsmMaxSpeed(tags['maxspeed:bus']);
      const rawSpeed = parseOsmMaxSpeed(tags.maxspeed);
      const hasSpeed = busSpeed !== null || rawSpeed !== null;
      const nameMatch =
        nomRoadLower &&
        tags.name &&
        tags.name.toLowerCase().includes(nomRoadLower);
      return {
        way: w,
        hw,
        tags,
        busSpeed,
        rawSpeed,
        score: basePrio + (hasSpeed ? 18 : 0) + (nameMatch ? 25 : 0),
      };
    })
    .sort((a, b) => b.score - a.score);

  const primary = scored[0] ?? null;

  // Nếu cùng một trục đường lớn (VD Xa lộ Hà Nội) có nhiều làn song song (làn ô tô 80, làn xe buýt/hỗn hợp 60),
  // ưu tiên chọn giới hạn an toàn cho xe buýt (maxspeed:bus hoặc mức thấp hơn hợp lý trong cùng tên đường).
  let osmSpeed: number | null = null;
  if (primary) {
    if (primary.busSpeed !== null) {
      osmSpeed = primary.busSpeed;
    } else {
      const sameNameSpeeds = scored
        .filter(
          (item) =>
            item.tags.name &&
            primary.tags.name &&
            item.tags.name === primary.tags.name &&
            (item.busSpeed !== null || item.rawSpeed !== null)
        )
        .map((item) => item.busSpeed ?? item.rawSpeed!)
        .filter((v) => v >= 20);

      if (sameNameSpeeds.length > 0) {
        osmSpeed = Math.min(...sameNameSpeeds);
      } else {
        osmSpeed = primary.rawSpeed;
      }
    }
  }

  // Nếu Overpass không trả về maxspeed (hoặc bị giới hạn trên edge), đọc trực tiếp extratags từ Nominatim (maxspeed / maxspeed:bus)
  if (osmSpeed === null && nominatim?.extratags) {
    osmSpeed =
      parseOsmMaxSpeed(nominatim.extratags['maxspeed:bus']) ??
      parseOsmMaxSpeed(nominatim.extratags.maxspeed);
  }

  const mergedTags: Record<string, string> = {
    ...(nominatim?.extratags ?? {}),
    ...(primary?.tags ?? {}),
  };
  const highwayType = primary?.hw ?? nominatim?.highwayType ?? 'secondary';
  const rule = deriveVietnamRoadRule(highwayType, mergedTags);
  const speedLimitKmh = osmSpeed ?? rule.speedLimitKmh;
  const speedLimitSource: 'osm_maxspeed' | 'vn_tt38_rule' =
    osmSpeed !== null ? 'osm_maxspeed' : 'vn_tt38_rule';

  const roadName =
    primary?.tags?.name ||
    nominatim?.roadName ||
    `${rule.highwayLabel} (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

  const address =
    nominatim?.address ||
    `${roadName} (${lat.toFixed(5)}, ${lng.toFixed(5)})`;

  const result: RoadSegmentInfo = {
    roadName,
    address,
    highwayType,
    highwayLabel: rule.highwayLabel,
    speedLimitKmh,
    minSpeedKmh: rule.minSpeedKmh,
    slowTrafficKmh: rule.slowTrafficKmh,
    speedLimitSource,
    sourceLabel:
      speedLimitSource === 'osm_maxspeed'
        ? 'Biển tốc độ thật (OpenStreetMap)'
        : 'Quy chuẩn đường VN (TT38/2024)',
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };

  if (roadCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = roadCache.keys().next().value;
    if (oldestKey) roadCache.delete(oldestKey);
  }
  roadCache.set(cacheKey, { data: result, expiresAt: Date.now() + CACHE_TTL_MS });

  return NextResponse.json(
    { ok: true, road: result, cached: false },
    { headers: JSON_HEADERS }
  );
}
