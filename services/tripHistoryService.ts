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

const TRIP_RECORDS_STORAGE_KEY = 'school_bus_trip_records_v1';
const TRIP_RECORDS_CHANNEL = 'school_bus_trip_records_channel_v1';
const MAX_SAVED_TRIPS = 40;
const MAX_STORED_PATH_POINTS = 220;

type TripsListener = (trips: CompletedTripRecord[]) => void;

/** Nén chuỗi điểm GPS xuống tối đa maxPoints mà vẫn giữ điểm đầu, điểm cuối và hình dáng tuyến */
function compactTrailPoints(
  points: GpsTrailPoint[],
  maxPoints = MAX_STORED_PATH_POINTS
): GpsTrailPoint[] {
  if (points.length <= maxPoints) return points;
  const result: GpsTrailPoint[] = [points[0]];
  const step = (points.length - 2) / (maxPoints - 2);
  for (let i = 1; i < maxPoints - 1; i++) {
    const idx = Math.min(points.length - 2, Math.round(i * step));
    result.push(points[idx]);
  }
  result.push(points[points.length - 1]);
  return result;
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
        passed && bestPoint ? Number(bestPoint.speedKmh.toFixed(1)) : 0,
    };
  });
}

/** Xây dựng bản ghi chuyến đi hoàn chỉnh từ dữ liệu thực tế hoặc mô phỏng */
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
}): CompletedTripRecord {
  const { bus, route, stops, students, source } = params;
  const busCode = toLiveBusCode(bus.id);
  const endedAt = params.endedAt ?? Date.now();

  const orderedStops = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const routeWaypoints =
    route && route.waypoints.length >= 2
      ? route.waypoints
      : orderedStops.map((s) => ({ lat: s.lat, lng: s.lng }));

  // Nếu chuyến thực tế có >= 2 điểm GPS thì dùng nguyên vệt thật; ngược lại dựng đường theo tiến độ đã chạy
  let rawPath = [...params.trailPoints]
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .sort((a, b) => a.updatedAt - b.updatedAt);

  if (rawPath.length < 2 && routeWaypoints.length >= 2) {
    const startTs =
      params.startedAt ??
      (bus.tripStartedAt ? new Date(bus.tripStartedAt).getTime() : endedAt - 18 * 60 * 1000);
    const safeStart = Number.isFinite(startTs) && startTs < endedAt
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

  const path = compactTrailPoints(rawPath);
  const startedAt =
    params.startedAt ??
    (path.length > 0 ? path[0].updatedAt : endedAt - 60 * 1000);
  const safeEndedAt = Math.max(startedAt + 1000, endedAt);
  const durationSec = Math.max(1, Math.round((safeEndedAt - startedAt) / 1000));

  const totalDistanceKm = Number(getPolylineLengthKm(path).toFixed(2));
  const movingSpeeds = path
    .map((p) => p.speedKmh)
    .filter((s) => Number.isFinite(s) && s >= 2.5);
  const avgSpeedKmh =
    movingSpeeds.length > 0
      ? Number(
          (
            movingSpeeds.reduce((sum, v) => sum + v, 0) / movingSpeeds.length
          ).toFixed(1)
        )
      : Number(
          Math.min(60, (totalDistanceKm / Math.max(durationSec / 3600, 0.01))).toFixed(1)
        );
  const maxSpeedKmh =
    path.length > 0
      ? Number(Math.max(...path.map((p) => p.speedKmh || 0)).toFixed(1))
      : avgSpeedKmh;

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
    totalDistanceKm,
    avgSpeedKmh,
    maxSpeedKmh,
    pointsCount: path.length,
    source,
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
    stopArrivals: detectStopArrivals(path, orderedStops),
    path,
  };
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
    // Nếu giờ hiện tại sớm hơn giờ ca sáng mẫu thì lùi về hôm qua để hợp lý thời gian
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

      // Giảm tốc gần trạm dừng, tăng tốc đoạn đường thoáng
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

function mergeTripsList(
  primary: CompletedTripRecord[],
  secondary: CompletedTripRecord[]
): CompletedTripRecord[] {
  const map = new Map<string, CompletedTripRecord>();
  for (const item of secondary) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values())
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, MAX_SAVED_TRIPS);
}

class TripHistoryService {
  private trips: CompletedTripRecord[] = createSeedTripRecords();
  private listeners = new Set<TripsListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;

  public getTrips(): CompletedTripRecord[] {
    this.ensureInitialized();
    return this.trips;
  }

  private ensureInitialized() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    try {
      const raw = window.localStorage.getItem(TRIP_RECORDS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CompletedTripRecord[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.trips = mergeTripsList(parsed, createSeedTripRecords());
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
    }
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
        const remote = Object.values(val).filter(
          (item) =>
            Boolean(item?.id) &&
            Array.isArray(item.path) &&
            item.path.length >= 2
        );
        if (remote.length === 0) return;
        this.trips = mergeTripsList(remote, this.trips);
        this.persistLocal();
        this.notifyListeners();
      },
      () => {
        // Giữ dữ liệu local nếu Firebase tạm ngắt kết nối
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

  /** Lưu một chuyến xe (hoặc auto-checkpoint định kỳ) vào LocalStorage, BroadcastChannel và Firebase RTDB */
  public async saveTrip(record: CompletedTripRecord): Promise<CompletedTripRecord> {
    this.ensureInitialized();
    const clean = stripUndefinedDeep(record);
    this.trips = mergeTripsList([clean], this.trips);
    this.persistLocal();
    this.notifyListeners();
    this.broadcast();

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

    // Fallback sang REST PUT nếu WebSocket Firebase vừa tỉnh từ chế độ ngủ của điện thoại
    if (!synced && isFirebaseConfigured && firebaseDatabaseUrl) {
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
        // Không chặn thao tác người dùng nếu mất mạng tạm thời
      }
    }

    return clean;
  }

  /** Xóa bản ghi chuyến đi (dành cho Quản trị viên) */
  public async deleteTrip(tripId: string): Promise<void> {
    this.ensureInitialized();
    this.trips = this.trips.filter((t) => t.id !== tripId);
    this.persistLocal();
    this.notifyListeners();
    this.broadcast();

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await remove(ref(db, `tripRecords/${tripId}`));
      } catch {
        // Bỏ qua
      }
    }
  }

  /** Xuất báo cáo hành trình chuyến xe dưới dạng CSV chuẩn UTF-8 BOM (mở đẹp bằng Excel) */
  public exportTripCsv(record: CompletedTripRecord): void {
    if (typeof window === 'undefined') return;
    const header = [
      'STT',
      'Thoi_gian',
      'Vi_do_Lat',
      'Kinh_do_Lng',
      'Toc_do_km_h',
      'Huong_do',
      'Sai_so_m',
    ];
    const rows = record.path.map((pt, idx) => [
      String(idx + 1),
      new Date(pt.updatedAt).toLocaleString('vi-VN'),
      pt.lat.toFixed(6),
      pt.lng.toFixed(6),
      String(pt.speedKmh),
      String(pt.heading),
      String(pt.accuracy),
    ]);
    const csvContent =
      '\uFEFF' +
      [
        `# Chuyen: ${record.id} | Xe: ${record.busPlate} (${record.busCode}) | Tai xe: ${record.driverName}`,
        `# Tuyen: ${record.routeName} | Quang duong: ${record.totalDistanceKm} km | Toc do TB: ${record.avgSpeedKmh} km/h | Toi da: ${record.maxSpeedKmh} km/h`,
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
}

export const tripHistoryService = new TripHistoryService();
