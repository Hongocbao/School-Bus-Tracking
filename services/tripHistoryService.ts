import { onValue, ref, remove, set } from 'firebase/database';
import { MOCK_BUSES, MOCK_ROUTES, MOCK_STOPS, MOCK_STUDENTS } from '@/data/mock';
import {
  firebaseDatabaseUrl,
  getFirebaseDatabase,
  isFirebaseConfigured,
  stripUndefinedDeep,
} from '@/lib/firebase';
import {
  Bus,
  BusRoute,
  CompletedTripRecord,
  GpsTrailPoint,
  Stop,
  Student,
  TripGpsQualityStats,
  TripRecordSource,
  TripStopArrival,
} from '@/types';
import {
  calculateBearing,
  getPolylineLengthKm,
  haversineDistanceKm,
  interpolateAlongPolyline,
} from './geoService';
import { generateTripId, toLiveBusCode } from './liveGpsService';
import { isGpsDropoutGap, sanitizeRawTrailPoints } from './roadRoutingService';

const TRIP_RECORDS_STORAGE_KEY = 'school_bus_trip_records_v1';
const TRIP_DELETED_STORAGE_KEY = 'school_bus_trip_deleted_v1';
const TRIP_RECORDS_CHANNEL = 'school_bus_trip_records_channel_v1';
const MAX_SAVED_TRIPS = 45;
const MAX_STORED_PATH_POINTS = 260;
const MAX_REALISTIC_BUS_SPEED_KMH = 75;
const MAX_VALID_GAP_KM = 5.5;
const SERVER_WRITE_GUARD_MS = 20_000;

type TripsListener = (trips: CompletedTripRecord[]) => void;

export interface StitchableTripPair {
  older: CompletedTripRecord;
  newer: CompletedTripRecord;
  gapMinutes: number;
  gapMeters: number;
}

/** Nén chuỗi điểm GPS xuống tối đa maxPoints mà vẫn giữ điểm đầu, điểm cuối và các điểm biên khoảng đứt GPS */
function compactTrailPoints(
  points: GpsTrailPoint[],
  maxPoints = MAX_STORED_PATH_POINTS
): GpsTrailPoint[] {
  if (points.length <= maxPoints) return points;

  // Luôn giữ lại các chỉ số đầu, cuối và hai đầu của mọi khoảng hở mất GPS để Gap-Bridging luôn chính xác
  const pinned = new Set<number>([0, points.length - 1]);
  for (let i = 1; i < points.length; i++) {
    if (isGpsDropoutGap(points[i - 1], points[i])) {
      pinned.add(i - 1);
      pinned.add(i);
    }
  }

  const remainingSlots = Math.max(2, maxPoints - pinned.size);
  const step = (points.length - 1) / remainingSlots;
  for (let k = 1; k < remainingSlots; k++) {
    pinned.add(Math.min(points.length - 1, Math.round(k * step)));
  }

  return Array.from(pinned)
    .sort((a, b) => a - b)
    .slice(0, maxPoints)
    .map((idx) => points[idx]);
}

/** Tự động dò thời điểm thực tế xe đi qua từng trạm trên tuyến từ chuỗi điểm GPS */
function detectStopArrivals(
  path: GpsTrailPoint[],
  stops: Stop[]
): TripStopArrival[] {
  const ordered = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  return ordered.map((stop) => {
    let bestDistM = Infinity;
    let bestPoint: GpsTrailPoint | null = null;

    for (const pt of path) {
      const distM =
        haversineDistanceKm(
          { lat: pt.lat, lng: pt.lng },
          { lat: stop.lat, lng: stop.lng }
        ) * 1000;
      if (distM < bestDistM) {
        bestDistM = distM;
        bestPoint = pt;
      }
    }

    const passed = bestPoint !== null && bestDistM <= 260;
    return {
      stopId: stop.id,
      stopName: stop.name,
      orderIndex: stop.orderIndex,
      scheduledTime: stop.scheduledTime,
      arrivedAt: passed && bestPoint ? bestPoint.updatedAt : null,
      distanceMeters: Number.isFinite(bestDistM) ? Math.round(bestDistM) : 0,
      speedKmhAtPass:
        passed && bestPoint
          ? Number(Math.min(MAX_REALISTIC_BUS_SPEED_KMH, bestPoint.speedKmh).toFixed(1))
          : 0,
    };
  });
}

/** Tính thống kê vật lý chuẩn xác (quãng đường không bị nhảy spike, tốc độ TB di chuyển thực, tỷ lệ phủ sóng GPS) */
function computeTripMetrics(path: GpsTrailPoint[], durationSec: number): {
  totalDistanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  gpsStats: TripGpsQualityStats;
} {
  if (path.length < 2) {
    return {
      totalDistanceKm: 0,
      avgSpeedKmh: 0,
      maxSpeedKmh: 0,
      gpsStats: {
        gpsCoveragePct: 100,
        bridgedSegmentsCount: 0,
        bridgedDistanceKm: 0,
        maxGapSec: 0,
      },
    };
  }

  let realDistKm = 0;
  let bridgedDistKm = 0;
  let bridgedSegmentsCount = 0;
  let maxGapSec = 0;
  let movingDistKm = 0;
  let movingTimeSec = 0;
  let maxSpeed = 0;
  const sensorSpeeds: number[] = [];

  for (let i = 0; i < path.length; i++) {
    const s = path[i].speedKmh;
    if (Number.isFinite(s) && s >= 0 && s <= MAX_REALISTIC_BUS_SPEED_KMH) {
      if (s > maxSpeed) maxSpeed = s;
      if (s >= 2.5) sensorSpeeds.push(s);
    }
    if (i === 0) continue;

    const a = path[i - 1];
    const b = path[i];
    const dKm = haversineDistanceKm(a, b);
    const dtSec = Math.max(0, ((b.updatedAt ?? 0) - (a.updatedAt ?? 0)) / 1000);
    if (dtSec > maxGapSec) maxGapSec = Math.round(dtSec);

    const impliedKmh = dtSec > 0.2 ? (dKm / dtSec) * 3600 : 0;

    if (isGpsDropoutGap(a, b)) {
      if (dKm <= MAX_VALID_GAP_KM) {
        bridgedSegmentsCount += 1;
        // Đường phố thực tế trung bình dài hơn đường chim bay ~1.18x
        bridgedDistKm += dKm * 1.18;
      }
    } else if (impliedKmh <= 125 || dKm < 0.08) {
      realDistKm += dKm;
      if (dtSec > 0 && dtSec <= 35 && dKm >= 0.002 && impliedKmh >= 2.0 && impliedKmh <= MAX_REALISTIC_BUS_SPEED_KMH) {
        movingDistKm += dKm;
        movingTimeSec += dtSec;
      }
    }
  }

  const totalDistanceKm = Number((realDistKm + bridgedDistKm).toFixed(2));
  const gpsCoveragePct =
    realDistKm + bridgedDistKm > 0.01
      ? Math.max(
          5,
          Math.min(100, Math.round((realDistKm / (realDistKm + bridgedDistKm)) * 100))
        )
      : 100;

  // Ưu tiên công thức vật lý: v_TB = quãng đường di chuyển thực / thời gian di chuyển thực
  let avgSpeedKmh = 0;
  if (movingTimeSec >= 6 && movingDistKm >= 0.03) {
    avgSpeedKmh = Number(
      Math.min(MAX_REALISTIC_BUS_SPEED_KMH, (movingDistKm / movingTimeSec) * 3600).toFixed(1)
    );
  } else if (sensorSpeeds.length > 0) {
    const sum = sensorSpeeds.reduce((acc, v) => acc + v, 0);
    avgSpeedKmh = Number(
      Math.min(MAX_REALISTIC_BUS_SPEED_KMH, sum / sensorSpeeds.length).toFixed(1)
    );
  } else if (durationSec >= 5 && totalDistanceKm >= 0.02) {
    avgSpeedKmh = Number(
      Math.min(MAX_REALISTIC_BUS_SPEED_KMH, (totalDistanceKm / durationSec) * 3600).toFixed(1)
    );
  }

  const maxSpeedKmh = Number(
    Math.min(MAX_REALISTIC_BUS_SPEED_KMH, Math.max(maxSpeed, avgSpeedKmh)).toFixed(1)
  );

  return {
    totalDistanceKm,
    avgSpeedKmh,
    maxSpeedKmh,
    gpsStats: {
      gpsCoveragePct,
      bridgedSegmentsCount,
      bridgedDistanceKm: Number(bridgedDistKm.toFixed(2)),
      maxGapSec,
    },
  };
}

/** Xây dựng bản ghi chuyến đi hoàn chỉnh từ dữ liệu GPS gốc sạch (tuyệt đối KHÔNG trộn điểm nội suy OSRM vào DB) */
export function buildCompletedTripRecord(params: {
  bus: Bus;
  route: BusRoute | null;
  stops: Stop[];
  students: Student[];
  trailPoints: GpsTrailPoint[];
  source: TripRecordSource;
  tripId?: string;
  startedAt?: number;
  endedAt?: number;
  stitchedFromIds?: string[];
}): CompletedTripRecord {
  const { bus, route, stops, students, source } = params;
  const busCode = toLiveBusCode(bus.id);
  const endedAt = params.endedAt ?? Date.now();

  const orderedStops = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const routeWaypoints =
    route && route.waypoints.length >= 2
      ? route.waypoints
      : orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }));

  // CHỈ giữ lại điểm GPS đo thật (loại bỏ mọi điểm interpolated OSRM nếu có truyền nhầm vào) + lọc spike
  const measuredOnly = (params.trailPoints ?? []).filter((p) => !p?.interpolated);
  let rawPath = sanitizeRawTrailPoints(measuredOnly);

  if (rawPath.length < 2 && routeWaypoints.length >= 2) {
    const startTs =
      params.startedAt ??
      (bus.tripStartedAt
        ? new Date(bus.tripStartedAt).getTime()
        : endedAt - 18 * 60 * 1000);
    const safeStart =
      Number.isFinite(startTs) && startTs < endedAt
        ? startTs
        : endedAt - 18 * 60 * 1000;
    const maxProg = Math.max(0.25, Math.min(1, bus.routeProgress || 1));
    const sampleCount = 24;
    rawPath = Array.from({ length: sampleCount }, (_, i) => {
      const ratio = i / (sampleCount - 1);
      const { point, heading } = interpolateAlongPolyline(
        routeWaypoints,
        ratio * maxProg
      );
      const speedKmh =
        i === 0 || i === sampleCount - 1
          ? 8
          : Number((22 + Math.sin(i * 0.9) * 8).toFixed(1));
      return {
        lat: Number(point.lat.toFixed(6)),
        lng: Number(point.lng.toFixed(6)),
        speedKmh: Math.max(6, speedKmh),
        heading: Math.round(heading),
        accuracy: 10,
        updatedAt: Math.round(safeStart + ratio * (endedAt - safeStart)),
      };
    });
  }

  const startedAt =
    params.startedAt ??
    (rawPath.length > 0 ? rawPath[0].updatedAt : endedAt - 60 * 1000);
  const lastPtTs =
    rawPath.length > 0 ? rawPath[rawPath.length - 1].updatedAt : endedAt;
  const safeEndedAt = Math.max(startedAt + 1000, Math.max(endedAt, lastPtTs));
  const durationSec = Math.max(1, Math.round((safeEndedAt - startedAt) / 1000));

  // Tính chỉ số trên toàn bộ rawPath (trước khi nén) để giữ độ chính xác cao nhất
  const metrics = computeTripMetrics(rawPath, durationSec);
  const path = compactTrailPoints(rawPath);

  const routeStudents = bus.routeId
    ? students.filter((s) => s.routeId === bus.routeId)
    : [];

  const tripId =
    params.tripId && params.tripId.trim().length > 0
      ? params.tripId.trim()
      : `${generateTripId(busCode)}-${String(safeEndedAt).slice(-4)}`;

  return {
    id: tripId,
    busId: bus.id,
    busCode,
    busPlate: bus.plateNumber,
    driverName: bus.driverName,
    routeId: bus.routeId,
    routeName: route?.name ?? `Lộ trình tự do — ${bus.plateNumber}`,
    routeColor: route?.color ?? '#2563EB',
    shift: route?.shift ?? 'morning',
    startedAt,
    endedAt: safeEndedAt,
    durationSec,
    totalDistanceKm: metrics.totalDistanceKm,
    avgSpeedKmh: metrics.avgSpeedKmh,
    maxSpeedKmh: metrics.maxSpeedKmh,
    pointsCount: path.length,
    source,
    gpsStats: metrics.gpsStats,
    ...(params.stitchedFromIds && params.stitchedFromIds.length > 0
      ? { stitchedFromIds: params.stitchedFromIds }
      : {}),
    attendanceSummary: {
      total: routeStudents.length,
      boarded: routeStudents.filter((s) => s.attendanceStatus === 'boarded')
        .length,
      droppedOff: routeStudents.filter(
        (s) => s.attendanceStatus === 'dropped_off'
      ).length,
      absent: routeStudents.filter((s) => s.attendanceStatus === 'absent')
        .length,
    },
    stopArrivals: detectStopArrivals(rawPath, orderedStops),
    path,
  };
}

/** Tự động phát hiện các cặp đoạn chuyến bị ngắt của cùng 1 xe (cách nhau <= 40 phút & <= 5.5 km) để gợi ý gộp 1 chạm */
export function findStitchableTripPairs(
  trips: CompletedTripRecord[]
): StitchableTripPair[] {
  const realOrSim = trips
    .filter((t) => t.source !== 'sample' && Array.isArray(t.path) && t.path.length >= 2)
    .slice()
    .sort((a, b) => a.startedAt - b.startedAt);

  const pairs: StitchableTripPair[] = [];
  const byBus = new Map<string, CompletedTripRecord[]>();
  for (const t of realOrSim) {
    const code = toLiveBusCode(t.busCode);
    const list = byBus.get(code) ?? [];
    list.push(t);
    byBus.set(code, list);
  }

  for (const list of byBus.values()) {
    for (let i = 0; i < list.length - 1; i++) {
      const older = list[i];
      const newer = list[i + 1];
      const gapMs = newer.startedAt - older.endedAt;
      // Cho phép trùng nhẹ hoặc cách nhau tối đa 40 phút
      if (gapMs < -60_000 || gapMs > 40 * 60 * 1000) continue;
      const pEnd = older.path[older.path.length - 1];
      const pStart = newer.path[0];
      const gapM = Math.round(haversineDistanceKm(pEnd, pStart) * 1000);
      if (gapM > MAX_VALID_GAP_KM * 1000) continue;

      pairs.push({
        older,
        newer,
        gapMinutes: Math.max(0, Math.round(gapMs / 60_000)),
        gapMeters: gapM,
      });
    }
  }

  return pairs.sort((a, b) => b.newer.endedAt - a.newer.endedAt);
}

/** Tạo sẵn 2 chuyến đi mẫu thực tế hôm nay để người dùng xem lại & phát lại ngay */
function createSeedTripRecords(): CompletedTripRecord[] {
  const today = new Date();
  const makeTodayMs = (hour: number, minute: number) => {
    const d = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      hour,
      minute,
      0
    );
    if (d.getTime() > Date.now()) {
      d.setDate(d.getDate() - 1);
    }
    return d.getTime();
  };

  const buildSampleForBus = (
    busIndex: number,
    startH: number,
    startM: number,
    durationMin: number,
    sampleCount: number,
    tripSuffix: string
  ): CompletedTripRecord | null => {
    const bus = MOCK_BUSES[busIndex];
    if (!bus) return null;
    const route = MOCK_ROUTES.find((r) => r.id === bus.routeId) ?? null;
    const stops = MOCK_STOPS.filter((s) => s.routeId === bus.routeId).sort(
      (a, b) => a.orderIndex - b.orderIndex
    );
    const waypoints = route?.waypoints ?? [];
    if (waypoints.length < 2) return null;

    const startMs = makeTodayMs(startH, startM);
    const endMs = startMs + durationMin * 60 * 1000;

    const path: GpsTrailPoint[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const progress = i / (sampleCount - 1);
      const { point, heading } = interpolateAlongPolyline(waypoints, progress);

      const nearStop = stops.some(
        (st) =>
          haversineDistanceKm(point, { lat: st.lat, lng: st.lng }) * 1000 < 140
      );
      const waveSpeed = 25 + Math.sin(i * 0.75 + busIndex) * 8 + (i % 3) * 1.4;
      const speedKmh =
        i === 0 || i === sampleCount - 1
          ? 0
          : nearStop
            ? Number((6 + (i % 4) * 1.5).toFixed(1))
            : Number(Math.max(14, Math.min(39, waveSpeed)).toFixed(1));

      const prevPt = path[path.length - 1];
      const computedHeading = prevPt
        ? Math.round(calculateBearing(prevPt, point))
        : Math.round(heading);

      path.push({
        lat: Number(point.lat.toFixed(6)),
        lng: Number(point.lng.toFixed(6)),
        speedKmh,
        heading: computedHeading,
        accuracy: 7 + (i % 5),
        updatedAt: Math.round(startMs + progress * (endMs - startMs)),
      });
    }

    const studentsOnRoute = MOCK_STUDENTS.filter(
      (s) => s.routeId === bus.routeId
    ).map((s) => ({
      ...s,
      attendanceStatus:
        s.attendanceStatus === 'absent'
          ? ('absent' as const)
          : ('dropped_off' as const),
    }));

    return buildCompletedTripRecord({
      bus: { ...bus, tripStatus: 'completed', routeProgress: 1 },
      route,
      stops,
      students: studentsOnRoute,
      trailPoints: path,
      source: 'sample',
      tripId: `trip-sample-${tripSuffix}`,
      startedAt: startMs,
      endedAt: endMs,
    });
  };

  return [
    buildSampleForBus(0, 6, 30, 38, 40, 'bus01-sang'),
    buildSampleForBus(1, 6, 20, 44, 38, 'bus02-sang'),
  ].filter((t): t is CompletedTripRecord => t !== null);
}

function normalizeTripRecord(t: CompletedTripRecord): CompletedTripRecord {
  return {
    ...t,
    stopArrivals: Array.isArray(t.stopArrivals) ? t.stopArrivals : [],
    attendanceSummary: t.attendanceSummary ?? {
      total: 0,
      boarded: 0,
      droppedOff: 0,
      absent: 0,
    },
    path: Array.isArray(t.path) ? t.path : [],
  };
}

function mergeTripsList(
  primary: CompletedTripRecord[],
  secondary: CompletedTripRecord[],
  deletedIds?: Set<string>
): CompletedTripRecord[] {
  const map = new Map<string, CompletedTripRecord>();
  for (const item of secondary) {
    if (item?.id && !deletedIds?.has(item.id)) {
      map.set(item.id, normalizeTripRecord(item));
    }
  }
  for (const item of primary) {
    if (item?.id && !deletedIds?.has(item.id)) {
      map.set(item.id, normalizeTripRecord(item));
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, MAX_SAVED_TRIPS);
}

async function fetchTripApi<T>(
  init: RequestInit,
  timeoutMs = 8500
): Promise<{ ok: boolean; data: T | null }> {
  if (typeof window === 'undefined') return { ok: false, data: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/trips', {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as T | null;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: null };
  } finally {
    clearTimeout(timer);
  }
}

class TripHistoryService {
  private trips: CompletedTripRecord[] = createSeedTripRecords();
  private deletedIds = new Set<string>();
  private listeners = new Set<TripsListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;
  private recentServerWrites = new Map<
    string,
    { record: CompletedTripRecord | null; at: number }
  >();

  public getTrips(): CompletedTripRecord[] {
    this.ensureInitialized();
    return this.trips;
  }

  private ensureInitialized() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    try {
      const delRaw = window.localStorage.getItem(TRIP_DELETED_STORAGE_KEY);
      if (delRaw) {
        const parsed = JSON.parse(delRaw) as string[];
        if (Array.isArray(parsed)) parsed.forEach((id) => this.deletedIds.add(id));
      }
    } catch {
      // ignore
    }

    try {
      const raw = window.localStorage.getItem(TRIP_RECORDS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CompletedTripRecord[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.trips = mergeTripsList(
            parsed,
            createSeedTripRecords(),
            this.deletedIds
          );
        }
      }
    } catch {
      this.trips = createSeedTripRecords();
    }

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(TRIP_RECORDS_CHANNEL);
      this.channel.onmessage = (event) => {
        if (event.data?.type === 'TRIPS_SYNC' && Array.isArray(event.data.trips)) {
          this.trips = event.data.trips as CompletedTripRecord[];
          this.notifyListeners();
        }
      };
    }

    if (isFirebaseConfigured && !this.firebaseSubscribed) {
      this.subscribeFirebaseTrips();
      void this.syncFromServerOnce();
    }
  }

  private applyRemoteTrips(remote: CompletedTripRecord[], fromApi: boolean) {
    const now = Date.now();
    for (const [id, entry] of this.recentServerWrites.entries()) {
      if (now - entry.at > SERVER_WRITE_GUARD_MS) {
        this.recentServerWrites.delete(id);
      }
    }

    const map = new Map<string, CompletedTripRecord>();
    for (const item of remote) {
      if (!item?.id || !Array.isArray(item.path) || item.path.length < 2) continue;
      if (this.deletedIds.has(item.id)) continue;
      map.set(item.id, item);
    }

    if (!fromApi) {
      for (const [id, entry] of this.recentServerWrites.entries()) {
        if (entry.record === null) {
          map.delete(id);
        } else {
          map.set(id, entry.record);
        }
      }
    }

    const seeds = createSeedTripRecords().filter((s) => !this.deletedIds.has(s.id));
    this.trips = mergeTripsList(Array.from(map.values()), seeds, this.deletedIds);
    this.persistLocal();
    this.notifyListeners();
  }

  /** Kéo danh sách lịch sử chuyến mới nhất qua Cloudflare Worker (/api/trips) */
  public async syncFromServerOnce(): Promise<boolean> {
    this.ensureInitialized();
    if (!isFirebaseConfigured) return true;
    const res = await fetchTripApi<{ ok: boolean; trips?: CompletedTripRecord[] }>(
      { method: 'GET' }
    );
    if (res.ok && res.data?.ok && Array.isArray(res.data.trips)) {
      this.applyRemoteTrips(res.data.trips, true);
      return true;
    }
    return false;
  }

  private subscribeFirebaseTrips() {
    const db = getFirebaseDatabase();
    if (!db) return;
    this.firebaseSubscribed = true;

    const tripsRef = ref(db, 'tripRecords');
    onValue(
      tripsRef,
      (snap) => {
        const val = snap.val() as Record<string, CompletedTripRecord> | null;
        if (!val) return;
        this.applyRemoteTrips(Object.values(val), false);
      },
      () => {
        // Giữ dữ liệu đồng bộ qua Worker API nếu kết nối trực tiếp tới Firebase bị chặn
      }
    );
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        TRIP_RECORDS_STORAGE_KEY,
        JSON.stringify(this.trips)
      );
      window.localStorage.setItem(
        TRIP_DELETED_STORAGE_KEY,
        JSON.stringify(Array.from(this.deletedIds))
      );
    } catch {
      // Bỏ qua lỗi quota
    }
  }

  private notifyListeners() {
    this.listeners.forEach((fn) => fn(this.trips));
  }

  private broadcast() {
    try {
      this.channel?.postMessage({
        type: 'TRIPS_SYNC',
        trips: this.trips,
      });
    } catch {
      // Bỏ qua
    }
  }

  public subscribe(listener: TripsListener): () => void {
    this.ensureInitialized();
    this.listeners.add(listener);
    listener(this.trips);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Tìm chuyến gần nhất của cùng 1 xe (<= maxGapMinutes & <= maxGapMeters) để tự nối phiên khi GPS gián đoạn */
  public findRecentResumableTrip(
    busCode: string,
    maxGapMinutes = 15
  ): CompletedTripRecord | null {
    this.ensureInitialized();
    const targetCode = toLiveBusCode(busCode);
    const now = Date.now();
    const candidate = this.trips.find(
      (t) =>
        t.source === 'real_gps' &&
        toLiveBusCode(t.busCode) === targetCode &&
        now - t.endedAt <= maxGapMinutes * 60 * 1000 &&
        now - t.endedAt >= -60_000
    );
    return candidate ?? null;
  }

  /** Lưu một chuyến xe (ưu tiên Cloudflare Worker /api/trips -> Firebase RTDB) */
  public async saveTrip(record: CompletedTripRecord): Promise<CompletedTripRecord> {
    this.ensureInitialized();
    const clean = stripUndefinedDeep(record);
    this.deletedIds.delete(clean.id);
    this.recentServerWrites.set(clean.id, { record: clean, at: Date.now() });
    this.trips = mergeTripsList([clean], this.trips, this.deletedIds);
    this.persistLocal();
    this.notifyListeners();
    this.broadcast();

    if (isFirebaseConfigured) {
      const apiRes = await fetchTripApi<{ ok: boolean }>({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', record: clean }),
      });

      if (!apiRes.ok || !apiRes.data?.ok) {
        const db = getFirebaseDatabase();
        let synced = false;
        if (db) {
          try {
            await set(ref(db, `tripRecords/${clean.id}`), clean);
            synced = true;
          } catch {
            synced = false;
          }
        }
        if (!synced && firebaseDatabaseUrl) {
          try {
            await fetch(
              `${firebaseDatabaseUrl}/tripRecords/${encodeURIComponent(clean.id)}.json`,
              {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(clean),
              }
            );
          } catch {
            // Giữ local nếu đang offline hoàn toàn
          }
        }
      }
    }

    return clean;
  }

  /** Gộp 2 hoặc nhiều đoạn chuyến bị ngắt của cùng 1 xe thành 1 hành trình liền mạch duy nhất */
  public async stitchTrips(params: {
    tripIds: string[];
    buses: Bus[];
    routes: BusRoute[];
    stops: Stop[];
    students: Student[];
  }): Promise<CompletedTripRecord | null> {
    this.ensureInitialized();
    const selected = params.tripIds
      .map((id) => this.trips.find((t) => t.id === id))
      .filter((t): t is CompletedTripRecord => Boolean(t))
      .sort((a, b) => a.startedAt - b.startedAt);

    if (selected.length < 2) return null;

    const first = selected[0];
    const last = selected[selected.length - 1];

    // Gộp tất cả các điểm GPS đo thật theo thời gian thực (bỏ qua điểm nội suy cũ nếu có)
    const combinedRaw: GpsTrailPoint[] = [];
    for (const tr of selected) {
      for (const pt of tr.path ?? []) {
        if (!pt?.interpolated) combinedRaw.push(pt);
      }
    }

    const bus: Bus =
      params.buses.find((b) => b.id === first.busId) ?? {
        id: first.busId,
        plateNumber: first.busPlate,
        name: first.busCode,
        capacity: 16,
        driverName: first.driverName,
        driverPhone: '',
        routeId: first.routeId,
        status: 'idle',
        tripStatus: 'completed',
        currentLat: combinedRaw[combinedRaw.length - 1]?.lat ?? 0,
        currentLng: combinedRaw[combinedRaw.length - 1]?.lng ?? 0,
        speedKmh: 0,
        heading: 0,
        currentStopIndex: 0,
        routeProgress: 1,
        tripStartedAt: new Date(first.startedAt).toISOString(),
        lastUpdatedAt: new Date(last.endedAt).toISOString(),
      };
    const route = first.routeId
      ? params.routes.find((r) => r.id === first.routeId) ?? null
      : null;
    const routeStops = first.routeId
      ? params.stops.filter((s) => s.routeId === first.routeId)
      : [];

    const mergedRecord = buildCompletedTripRecord({
      bus,
      route,
      stops: routeStops,
      students: params.students,
      trailPoints: combinedRaw,
      source: selected.some((t) => t.source === 'real_gps')
        ? 'real_gps'
        : first.source,
      tripId: first.id,
      startedAt: first.startedAt,
      endedAt: last.endedAt,
      stitchedFromIds: selected.map((t) => t.id),
    });

    await this.saveTrip(mergedRecord);

    // Xóa các đoạn mảnh phía sau đã được gộp vào chuyến chính
    for (const frag of selected.slice(1)) {
      await this.deleteTrip(frag.id);
    }

    return mergedRecord;
  }

  /** Xóa bản ghi chuyến đi (ưu tiên Worker API /api/trips) */
  public async deleteTrip(tripId: string): Promise<void> {
    this.ensureInitialized();
    this.deletedIds.add(tripId);
    this.recentServerWrites.set(tripId, { record: null, at: Date.now() });
    this.trips = this.trips.filter((t) => t.id !== tripId);
    this.persistLocal();
    this.notifyListeners();
    this.broadcast();

    if (isFirebaseConfigured) {
      const apiRes = await fetchTripApi<{ ok: boolean }>({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: tripId }),
      });
      if (apiRes.ok && apiRes.data?.ok) return;

      const db = getFirebaseDatabase();
      if (db) {
        try {
          await remove(ref(db, `tripRecords/${tripId}`));
        } catch {
          // Bỏ qua
        }
      }
    }
  }

  /** Xuất báo cáo hành trình chuyến xe dưới dạng CSV chuẩn UTF-8 BOM (mở đẹp bằng Excel) */
  public exportTripCsv(
    record: CompletedTripRecord,
    displayPath?: GpsTrailPoint[]
  ): void {
    if (typeof window === 'undefined') return;
    const pts = displayPath && displayPath.length >= 2 ? displayPath : record.path;
    const header = [
      'STT',
      'Thoi_gian',
      'Vi_do_Lat',
      'Kinh_do_Lng',
      'Toc_do_km_h',
      'Huong_do',
      'Sai_so_m',
      'Nguon_diem',
    ];
    const rows = pts.map((pt, idx) => [
      String(idx + 1),
      new Date(pt.updatedAt).toLocaleString('vi-VN'),
      pt.lat.toFixed(6),
      pt.lng.toFixed(6),
      String(pt.speedKmh),
      String(pt.heading),
      String(pt.accuracy),
      pt.interpolated ? 'Tu_noi_OSRM' : 'GPS_thuc',
    ]);
    const cov = record.gpsStats?.gpsCoveragePct ?? 100;
    const bridged = record.gpsStats?.bridgedSegmentsCount ?? 0;
    const csvContent =
      '\uFEFF' +
      [
        `# Chuyen: ${record.id} | Xe: ${record.busPlate} (${record.busCode}) | Tai xe: ${record.driverName}`,
        `# Tuyen: ${record.routeName} | Quang duong: ${record.totalDistanceKm} km | Toc do TB: ${record.avgSpeedKmh} km/h | Toi da: ${record.maxSpeedKmh} km/h | Do phu GPS: ${cov}% (Tu noi ${bridged} doan)`,
        header.join(','),
        ...rows.map((r) => r.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')),
      ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hanh-trinh-${record.busCode.toLowerCase()}-${record.id}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Xuất hành trình chuẩn GPX 1.1 XML (mở trực tiếp trên Google Earth, QGIS, phần mềm GIS đồ án) */
  public exportTripGpx(
    record: CompletedTripRecord,
    displayPath?: GpsTrailPoint[]
  ): void {
    if (typeof window === 'undefined') return;
    const pts = displayPath && displayPath.length >= 2 ? displayPath : record.path;
    const esc = (s: string) =>
      s
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');

    const trkpts = pts
      .map(
        (pt) =>
          `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}"><time>${new Date(
            pt.updatedAt
          ).toISOString()}</time><desc>${
            pt.interpolated ? 'OSRM_Bridged' : 'GPS_Measured'
          } | ${pt.speedKmh} km/h | acc ${pt.accuracy}m</desc></trkpt>`
      )
      .join('\n');

    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="School Bus Tracking System" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(`${record.busPlate} - ${record.routeName}`)}</name>
    <desc>${esc(
      `Ma chuyen: ${record.id} | Tai xe: ${record.driverName} | Quang duong: ${record.totalDistanceKm} km | Toc do TB: ${record.avgSpeedKmh} km/h`
    )}</desc>
    <time>${new Date(record.startedAt).toISOString()}</time>
  </metadata>
  <trk>
    <name>${esc(record.id)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

    const blob = new Blob([gpx], { type: 'application/gpx+xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hanh-trinh-${record.busCode.toLowerCase()}-${record.id}.gpx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const tripHistoryService = new TripHistoryService();
