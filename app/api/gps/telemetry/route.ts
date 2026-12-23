import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { MOCK_BUSES, MOCK_ROUTES, MOCK_STOPS } from '@/data/mock';
import {
  DEFAULT_OFF_ROUTE_THRESHOLD_METERS,
  evaluateConnectionHealth,
  evaluateRouteDeviation,
} from '@/services/routeMonitorService';
import { GeoPoint, LiveGpsStatus } from '@/types';

export const dynamic = 'force-dynamic';

interface TelemetryPostBody {
  busId?: string;
  busCode?: string;
  plateNumber?: string;
  tripId?: string;
  lat?: number;
  lng?: number;
  speedKmh?: number;
  heading?: number;
  accuracy?: number;
  status?: LiveGpsStatus;
  timestamp?: number;
  routeWaypoints?: GeoPoint[];
  alternativePaths?: Array<{ id?: string; waypoints: GeoPoint[] }>;
  offRouteThresholdMeters?: number;
}

interface StoredBusTelemetry {
  busId: string;
  busCode: string;
  plateNumber: string;
  tripId: string;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracy: number;
  status: LiveGpsStatus;
  timestamp: number;
  serverReceivedAt: number;
  isOffRoute: boolean;
  deviationMeters: number;
  thresholdMeters: number;
  nearestPointOnRoute: GeoPoint | null;
  matchedCorridor: 'primary' | 'alternative' | 'none';
}

const latestByBus = new Map<string, StoredBusTelemetry>();
const recentPackets: StoredBusTelemetry[] = [];
const MAX_RECENT_PACKETS = 30;

async function resolveFirebaseRtdbUrl(): Promise<string> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const cfUrl = (env as Record<string, unknown>)
      ?.NEXT_PUBLIC_FIREBASE_DATABASE_URL;
    if (typeof cfUrl === 'string' && cfUrl.trim().startsWith('https://')) {
      return cfUrl.trim().replace(/\/+$/, '');
    }
  } catch {
    // Môi trường Node.js cục bộ
  }
  const envUrl = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || '';
  return envUrl.startsWith('https://') ? envUrl.replace(/\/+$/, '') : '';
}

async function persistTelemetryToRtdb(
  rtdbUrl: string,
  entry: StoredBusTelemetry
): Promise<boolean> {
  if (!rtdbUrl) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `${rtdbUrl}/serverTelemetry/buses/${encodeURIComponent(entry.busCode)}.json`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
        signal: controller.signal,
      }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function readTelemetryFromRtdb(
  rtdbUrl: string,
  filterCode: string | null
): Promise<StoredBusTelemetry[] | null> {
  if (!rtdbUrl) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const targetUrl = filterCode
      ? `${rtdbUrl}/serverTelemetry/buses/${encodeURIComponent(filterCode)}.json`
      : `${rtdbUrl}/serverTelemetry/buses.json`;
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as unknown;
    if (!json) return [];
    if (filterCode) {
      const single = json as StoredBusTelemetry;
      return typeof single?.busCode === 'string' ? [single] : [];
    }
    if (typeof json === 'object') {
      return Object.values(json as Record<string, StoredBusTelemetry>).filter(
        (v) => v && typeof v.busCode === 'string'
      );
    }
    return [];
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeBusCode(input: string): string {
  const clean = input.trim().toUpperCase();
  const strict = clean.match(/^BUS[-_]?(\d+)$/);
  if (strict) {
    return `BUS-${strict[1].padStart(2, '0')}`;
  }
  if (/^\d+$/.test(clean)) {
    return `BUS-${clean.padStart(2, '0')}`;
  }
  return clean.replace(/[^A-Z0-9_-]/g, '-');
}

function isValidGeoPoint(p: unknown): p is GeoPoint {
  if (!p || typeof p !== 'object') return false;
  const { lat, lng } = p as { lat?: unknown; lng?: unknown };
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * POST /api/gps/telemetry
 * Endpoint server tiếp nhận gói tin vị trí & thời gian từ thiết bị GPS trên xe (hoặc Client mô phỏng).
 * Server tự động xác thực tọa độ, tính độ lệch so với tuyến quy định (Off-Route Detection),
 * đánh giá tình trạng kết nối và lưu trạng thái gần nhất lên Firebase RTDB.
 */
export async function POST(request: NextRequest) {
  const serverReceivedAt = Date.now();
  let body: TelemetryPostBody;

  try {
    body = (await request.json()) as TelemetryPostBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Gói tin JSON telemetry không hợp lệ.' },
      { status: 400 }
    );
  }

  const rawBusId = String(body.busCode || body.busId || '').trim();
  if (!rawBusId) {
    return NextResponse.json(
      { ok: false, error: 'Thiếu mã xe buýt (busId).' },
      { status: 400 }
    );
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return NextResponse.json(
      { ok: false, error: 'Tọa độ GPS (lat, lng) không hợp lệ.' },
      { status: 400 }
    );
  }

  const timestamp =
    typeof body.timestamp === 'number' &&
    Number.isFinite(body.timestamp) &&
    body.timestamp > 0
      ? Math.round(body.timestamp)
      : serverReceivedAt;

  const busCode = normalizeBusCode(rawBusId);
  const storeId = busCode.toLowerCase();
  const mockBus = MOCK_BUSES.find(
    (b) => b.id === storeId || normalizeBusCode(b.id) === busCode
  );
  const mockRoute = mockBus?.routeId
    ? MOCK_ROUTES.find((r) => r.id === mockBus.routeId) ?? null
    : null;
  const mockStops = mockRoute
    ? MOCK_STOPS.filter((s) => s.routeId === mockRoute.id)
    : [];

  const providedWaypoints = Array.isArray(body.routeWaypoints)
    ? body.routeWaypoints.filter(isValidGeoPoint)
    : [];

  const providedAltPaths = Array.isArray(body.alternativePaths)
    ? body.alternativePaths
        .map((alt, idx) => ({
          id: alt?.id || `alt-${idx}`,
          label: `Tuyến phụ ${idx + 1}`,
          summary: '',
          distanceKm: 0,
          durationMin: 0,
          waypoints: Array.isArray(alt?.waypoints)
            ? alt.waypoints.filter(isValidGeoPoint)
            : [],
        }))
        .filter((a) => a.waypoints.length >= 2)
    : [];

  const routeForEval =
    providedWaypoints.length >= 2
      ? { waypoints: providedWaypoints, alternativePaths: providedAltPaths }
      : mockRoute;

  const thresholdMeters =
    typeof body.offRouteThresholdMeters === 'number' &&
    body.offRouteThresholdMeters >= 30 &&
    body.offRouteThresholdMeters <= 2000
      ? Math.round(body.offRouteThresholdMeters)
      : DEFAULT_OFF_ROUTE_THRESHOLD_METERS;

  const deviation = evaluateRouteDeviation(
    { lat, lng },
    routeForEval,
    providedWaypoints.length >= 2 ? [] : mockStops,
    thresholdMeters
  );

  const validStatuses: LiveGpsStatus[] = [
    'running',
    'stopped',
    'completed',
    'offline',
  ];
  const status: LiveGpsStatus = validStatuses.includes(
    body.status as LiveGpsStatus
  )
    ? (body.status as LiveGpsStatus)
    : 'running';

  const connection = evaluateConnectionHealth(
    timestamp,
    serverReceivedAt,
    status
  );

  const entry: StoredBusTelemetry = {
    busId: body.busId || storeId,
    busCode,
    plateNumber: body.plateNumber || mockBus?.plateNumber || busCode,
    tripId: body.tripId || `trip-${busCode.toLowerCase()}`,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    speedKmh:
      typeof body.speedKmh === 'number' && Number.isFinite(body.speedKmh)
        ? Number(Math.max(0, body.speedKmh).toFixed(1))
        : 0,
    heading:
      typeof body.heading === 'number' && Number.isFinite(body.heading)
        ? Math.round(((body.heading % 360) + 360) % 360)
        : 0,
    accuracy:
      typeof body.accuracy === 'number' && Number.isFinite(body.accuracy)
        ? Math.round(Math.max(1, body.accuracy))
        : 10,
    status,
    timestamp,
    serverReceivedAt,
    isOffRoute: deviation.isOffRoute,
    deviationMeters: deviation.deviationMeters,
    thresholdMeters: deviation.thresholdMeters,
    nearestPointOnRoute: deviation.nearestPointOnRoute,
    matchedCorridor: deviation.matchedCorridor,
  };

  latestByBus.set(busCode, entry);
  recentPackets.unshift(entry);
  if (recentPackets.length > MAX_RECENT_PACKETS) {
    recentPackets.length = MAX_RECENT_PACKETS;
  }

  const rtdbUrl = await resolveFirebaseRtdbUrl();
  const persisted = await persistTelemetryToRtdb(rtdbUrl, entry);

  const latencyMs = Math.max(0, serverReceivedAt - timestamp);

  return NextResponse.json({
    ok: true,
    persisted,
    serverReceivedAt,
    latencyMs,
    busCode,
    position: { lat: entry.lat, lng: entry.lng },
    timestamp: entry.timestamp,
    evaluation: {
      isOffRoute: entry.isOffRoute,
      deviationMeters: entry.deviationMeters,
      thresholdMeters: entry.thresholdMeters,
      nearestPointOnRoute: entry.nearestPointOnRoute,
      matchedCorridor: entry.matchedCorridor,
      connection,
    },
  });
}

/**
 * GET /api/gps/telemetry
 * Trả về danh sách vị trí gần nhất, trạng thái kết nối sống và đánh giá lệch tuyến
 * đồng bộ xuyên Worker isolates từ Firebase RTDB (hỗ trợ lọc ?bus=BUS-01).
 */
export async function GET(request: NextRequest) {
  const nowMs = Date.now();
  const busParam = request.nextUrl.searchParams.get('bus');
  const filterCode = busParam ? normalizeBusCode(busParam) : null;

  const rtdbUrl = await resolveFirebaseRtdbUrl();
  const rtdbEntries = await readTelemetryFromRtdb(rtdbUrl, filterCode);

  const mergedMap = new Map<string, StoredBusTelemetry>();
  for (const e of rtdbEntries ?? []) {
    mergedMap.set(e.busCode, e);
  }
  latestByBus.forEach((localEntry, code) => {
    if (filterCode && code !== filterCode) return;
    const existing = mergedMap.get(code);
    if (!existing || localEntry.serverReceivedAt >= existing.serverReceivedAt) {
      mergedMap.set(code, localEntry);
    }
  });

  const entries = Array.from(mergedMap.values())
    .sort((a, b) => b.serverReceivedAt - a.serverReceivedAt)
    .map((e) => ({
      ...e,
      connection: evaluateConnectionHealth(e.timestamp, nowMs, e.status),
    }));

  const packets = recentPackets
    .filter((p) => (!filterCode ? true : p.busCode === filterCode))
    .slice(0, 15);

  return NextResponse.json({
    ok: true,
    serverTime: nowMs,
    storage: rtdbEntries !== null ? 'firebase_rtdb' : 'worker_memory',
    count: entries.length,
    buses: entries,
    recentPackets: packets.length > 0 ? packets : entries,
  });
}
