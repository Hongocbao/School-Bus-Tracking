import {
  limitToLast,
  onValue,
  push,
  query,
  ref,
  remove,
  set,
} from 'firebase/database';
import { getFirebaseDatabase, isFirebaseConfigured } from '@/lib/firebase';
import {
  GpsFilterStats,
  GpsTrailPoint,
  LiveGpsPayload,
  LiveTransportMode,
} from '@/types';
import { calculateBearing, haversineDistanceKm } from './geoService';

const LIVE_STORAGE_PREFIX = 'school_bus_live_gps_';
const HISTORY_STORAGE_PREFIX = 'school_bus_gps_history_';
const OFFLINE_QUEUE_STORAGE_KEY = 'school_bus_offline_gps_queue_v1';
const LIVE_BROADCAST_CHANNEL = 'school_bus_live_gps_channel_v1';
const MAX_LOCAL_TRAIL_POINTS = 600;
const MAX_OFFLINE_QUEUE = 180;

interface QueuedGpsUpload {
  busCode: string;
  payload: LiveGpsPayload;
  trailPoint: GpsTrailPoint;
  appendTrail: boolean;
}

/** Chuyển ID nội bộ (bus-01) -> mã chuẩn Skill (BUS-01), tránh trùng mã với ID ngẫu nhiên */
export function toLiveBusCode(busIdOrCode: string): string {
  const clean = busIdOrCode.trim().toUpperCase();
  const strict = clean.match(/^BUS[-_]?(\d+)$/);
  if (strict) {
    return `BUS-${strict[1].padStart(2, '0')}`;
  }
  if (/^\d+$/.test(clean)) {
    return `BUS-${clean.padStart(2, '0')}`;
  }
  return clean.replace(/[^A-Z0-9_-]/g, '-');
}

/** Chuyển mã chuẩn Skill (BUS-01) -> ID nội bộ (bus-01) nếu khớp */
export function toStoreBusId(busCode: string): string {
  return busCode.trim().toLowerCase();
}

/** Sinh mã chuyến dạng trip-YYYYMMDD-HHmm */
export function generateTripId(busCode: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const suffix = toLiveBusCode(busCode).replace('BUS-', '');
  return `trip-${y}${m}${d}-${suffix}-${hh}${mm}`;
}

/** Đổi góc độ (0-360) sang hướng la bàn tiếng Việt */
export function formatCompassDirection(heading: number): string {
  const dirs = [
    'Bắc',
    'Đông Bắc',
    'Đông',
    'Đông Nam',
    'Nam',
    'Tây Nam',
    'Tây',
    'Tây Bắc',
  ];
  const idx = Math.round((((heading % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

/** Kiểm tra cảnh báo HTTPS cho Geolocation trên trình duyệt di động */
export function isInsecureMobileContext(): boolean {
  if (typeof window === 'undefined') return false;
  const { protocol, hostname } = window.location;
  const isLocalhost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]';
  return protocol !== 'https:' && !isLocalhost;
}

export function getLiveTransportMode(): LiveTransportMode {
  return isFirebaseConfigured ? 'firebase' : 'demo_local';
}

// ============================================================================
// BỘ LỌC NHIỄU GPS NGOÀI ĐƯỜNG (Noise, Jitter, Spike & Speed Estimator)
// ============================================================================
export interface RawGpsFix {
  lat: number;
  lng: number;
  accuracy: number;
  speedMs: number | null;
  heading: number | null;
  timestamp: number;
}

export interface GpsFilterResult {
  accepted: boolean;
  isHeartbeat: boolean;
  reason: string | null;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracy: number;
  stats: GpsFilterStats;
}

export class GpsNoiseFilter {
  private lastAccepted: {
    lat: number;
    lng: number;
    speedKmh: number;
    heading: number;
    timestamp: number;
  } | null = null;

  private lastEmitTimestamp = 0;

  private stats: GpsFilterStats = {
    totalReceived: 0,
    acceptedCount: 0,
    rejectedAccuracy: 0,
    rejectedJitter: 0,
    rejectedSpike: 0,
    lastRejectReason: null,
  };

  constructor(
    private readonly options: {
      maxAccuracyMeters?: number;
      minMoveMeters?: number;
      maxSpeedKmh?: number;
      heartbeatIntervalMs?: number;
    } = {}
  ) {}

  public reset() {
    this.lastAccepted = null;
    this.lastEmitTimestamp = 0;
    this.stats = {
      totalReceived: 0,
      acceptedCount: 0,
      rejectedAccuracy: 0,
      rejectedJitter: 0,
      rejectedSpike: 0,
      lastRejectReason: null,
    };
  }

  public getStats(): GpsFilterStats {
    return { ...this.stats };
  }

  public process(fix: RawGpsFix): GpsFilterResult {
    const maxAcc = this.options.maxAccuracyMeters ?? 65;
    const minMoveM = this.options.minMoveMeters ?? 4;
    const maxSpd = this.options.maxSpeedKmh ?? 130;
    const heartbeatMs = this.options.heartbeatIntervalMs ?? 8000;

    this.stats.totalReceived += 1;

    // 1. Lọc điểm sai số quá lớn (nhiễu tín hiệu trong nhà / dưới gầm cầu)
    if (fix.accuracy > maxAcc && this.lastAccepted !== null) {
      this.stats.rejectedAccuracy += 1;
      const reason = `Bỏ qua điểm nhiễu (sai số ±${Math.round(fix.accuracy)}m > ${maxAcc}m)`;
      this.stats.lastRejectReason = reason;
      return {
        accepted: false,
        isHeartbeat: false,
        reason,
        lat: this.lastAccepted.lat,
        lng: this.lastAccepted.lng,
        speedKmh: this.lastAccepted.speedKmh,
        heading: this.lastAccepted.heading,
        accuracy: Math.round(fix.accuracy),
        stats: this.getStats(),
      };
    }

    const now = fix.timestamp || Date.now();

    // Điểm đầu tiên luôn được chấp nhận để khởi tạo vị trí
    if (!this.lastAccepted) {
      const initialSpeed =
        fix.speedMs !== null && fix.speedMs >= 0
          ? Number((fix.speedMs * 3.6).toFixed(1))
          : 0;
      const initialHeading =
        fix.heading !== null && !Number.isNaN(fix.heading)
          ? Math.round(fix.heading)
          : 0;

      this.lastAccepted = {
        lat: fix.lat,
        lng: fix.lng,
        speedKmh: initialSpeed,
        heading: initialHeading,
        timestamp: now,
      };
      this.lastEmitTimestamp = now;
      this.stats.acceptedCount += 1;
      this.stats.lastRejectReason = null;

      return {
        accepted: true,
        isHeartbeat: false,
        reason: null,
        lat: Number(fix.lat.toFixed(6)),
        lng: Number(fix.lng.toFixed(6)),
        speedKmh: initialSpeed,
        heading: initialHeading,
        accuracy: Math.round(fix.accuracy),
        stats: this.getStats(),
      };
    }

    const distKm = haversineDistanceKm(
      { lat: this.lastAccepted.lat, lng: this.lastAccepted.lng },
      { lat: fix.lat, lng: fix.lng }
    );
    const distMeters = distKm * 1000;
    const dtSec = Math.max(0.5, (now - this.lastAccepted.timestamp) / 1000);
    const impliedSpeedKmh = (distKm / dtSec) * 3600;

    // 2. Lọc bước nhảy bất thường (GPS teleport spike)
    if (impliedSpeedKmh > maxSpd && distMeters > 45) {
      this.stats.rejectedSpike += 1;
      const reason = `Lọc nhảy tọa độ bất thường (${Math.round(impliedSpeedKmh)} km/h)`;
      this.stats.lastRejectReason = reason;
      return {
        accepted: false,
        isHeartbeat: false,
        reason,
        lat: this.lastAccepted.lat,
        lng: this.lastAccepted.lng,
        speedKmh: this.lastAccepted.speedKmh,
        heading: this.lastAccepted.heading,
        accuracy: Math.round(fix.accuracy),
        stats: this.getStats(),
      };
    }

    const rawSpeedKmh =
      fix.speedMs !== null && fix.speedMs >= 0
        ? fix.speedMs * 3.6
        : impliedSpeedKmh;

    // 3. Lọc rung lắc khi xe dừng đèn đỏ / đón học sinh (< 4m & tốc độ < 2 km/h)
    if (distMeters < minMoveM && rawSpeedKmh < 2.2) {
      // Vẫn cho phép phát heartbeat định kỳ để /track không báo mất tín hiệu
      if (now - this.lastEmitTimestamp >= heartbeatMs) {
        this.lastEmitTimestamp = now;
        this.stats.acceptedCount += 1;
        this.stats.lastRejectReason = null;
        return {
          accepted: true,
          isHeartbeat: true,
          reason: null,
          lat: Number(this.lastAccepted.lat.toFixed(6)),
          lng: Number(this.lastAccepted.lng.toFixed(6)),
          speedKmh: 0,
          heading: this.lastAccepted.heading,
          accuracy: Math.round(fix.accuracy),
          stats: this.getStats(),
        };
      }

      this.stats.rejectedJitter += 1;
      const reason = `Lọc rung lắc tại chỗ (${distMeters.toFixed(1)}m)`;
      this.stats.lastRejectReason = reason;
      return {
        accepted: false,
        isHeartbeat: false,
        reason,
        lat: this.lastAccepted.lat,
        lng: this.lastAccepted.lng,
        speedKmh: 0,
        heading: this.lastAccepted.heading,
        accuracy: Math.round(fix.accuracy),
        stats: this.getStats(),
      };
    }

    // Làm mượt tốc độ & tự tính góc hướng nếu iOS/Safari không trả về heading
    const smoothedSpeed = Number(
      (this.lastAccepted.speedKmh * 0.28 + Math.min(maxSpd, rawSpeedKmh) * 0.72).toFixed(1)
    );
    const computedHeading =
      fix.heading !== null && !Number.isNaN(fix.heading) && fix.heading >= 0
        ? Math.round(fix.heading)
        : distMeters >= 3
          ? Math.round(
              calculateBearing(
                { lat: this.lastAccepted.lat, lng: this.lastAccepted.lng },
                { lat: fix.lat, lng: fix.lng }
              )
            )
          : this.lastAccepted.heading;

    this.lastAccepted = {
      lat: fix.lat,
      lng: fix.lng,
      speedKmh: smoothedSpeed,
      heading: computedHeading,
      timestamp: now,
    };
    this.lastEmitTimestamp = now;
    this.stats.acceptedCount += 1;
    this.stats.lastRejectReason = null;

    return {
      accepted: true,
      isHeartbeat: false,
      reason: null,
      lat: Number(fix.lat.toFixed(6)),
      lng: Number(fix.lng.toFixed(6)),
      speedKmh: smoothedSpeed,
      heading: computedHeading,
      accuracy: Math.round(fix.accuracy),
      stats: this.getStats(),
    };
  }
}

// ============================================================================
// DỊCH VỤ PHÁT & NHẬN TỌA ĐỘ LIVE (Firebase RTDB + Fallback Demo Đa Tab)
// ============================================================================
class LiveGpsService {
  private channel: BroadcastChannel | null = null;
  private liveListeners = new Map<string, Set<(payload: LiveGpsPayload | null) => void>>();
  private historyListeners = new Map<string, Set<(points: GpsTrailPoint[]) => void>>();

  private getChannel(): BroadcastChannel | null {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      return null;
    }
    if (!this.channel) {
      this.channel = new BroadcastChannel(LIVE_BROADCAST_CHANNEL);
      this.channel.onmessage = (event) => {
        const msg = event.data;
        if (!msg || !msg.busCode) return;
        const code = toLiveBusCode(msg.busCode);
        if (msg.type === 'LIVE_GPS_UPDATE') {
          const payload = msg.payload as LiveGpsPayload;
          this.liveListeners.get(code)?.forEach((fn) => fn(payload));
          if (msg.trail) {
            this.historyListeners
              .get(`${code}:${payload.tripId}`)
              ?.forEach((fn) => fn(msg.trail as GpsTrailPoint[]));
          }
        }
        if (msg.type === 'LIVE_GPS_CLEAR_TRAIL' && msg.tripId) {
          this.historyListeners
            .get(`${code}:${msg.tripId}`)
            ?.forEach((fn) => fn([]));
        }
      };
    }
    return this.channel;
  }

  private readOfflineQueue(): QueuedGpsUpload[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as QueuedGpsUpload[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeOfflineQueue(queue: QueuedGpsUpload[]) {
    if (typeof window === 'undefined') return;
    try {
      if (queue.length === 0) {
        window.localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          OFFLINE_QUEUE_STORAGE_KEY,
          JSON.stringify(queue.slice(-MAX_OFFLINE_QUEUE))
        );
      }
    } catch {
      // ignore quota error
    }
  }

  public getOfflineQueueCount(): number {
    return this.readOfflineQueue().length;
  }

  /** Đồng bộ bù toàn bộ gói GPS đã lưu đệm lúc mất sóng 4G/tắt màn hình lên Firebase RTDB */
  public async flushOfflineQueue(): Promise<number> {
    const db = getFirebaseDatabase();
    if (!db) return 0;
    const queue = this.readOfflineQueue();
    if (queue.length === 0) return 0;

    const remaining: QueuedGpsUpload[] = [];
    let flushed = 0;

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        await set(ref(db, `buses/${item.busCode}/live`), item.payload);
        if (item.appendTrail) {
          await push(
            ref(db, `buses/${item.busCode}/history/${item.payload.tripId}`),
            item.trailPoint
          );
        }
        flushed += 1;
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }

    this.writeOfflineQueue(remaining);
    return flushed;
  }

  public getLocalLive(busIdOrCode: string): LiveGpsPayload | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(
        `${LIVE_STORAGE_PREFIX}${toLiveBusCode(busIdOrCode)}`
      );
      return raw ? (JSON.parse(raw) as LiveGpsPayload) : null;
    } catch {
      return null;
    }
  }

  public getLocalTrail(busIdOrCode: string, tripId: string): GpsTrailPoint[] {
    if (typeof window === 'undefined' || !tripId) return [];
    try {
      const raw = window.localStorage.getItem(
        `${HISTORY_STORAGE_PREFIX}${toLiveBusCode(busIdOrCode)}_${tripId}`
      );
      return raw ? (JSON.parse(raw) as GpsTrailPoint[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Ghi tọa độ sống vào:
   * - buses/{busId}/live
   * - buses/{busId}/history/{tripId} (nếu appendTrail = true)
   */
  public async publishLiveGps(
    payload: LiveGpsPayload,
    appendTrail = true
  ): Promise<void> {
    const busCode = toLiveBusCode(payload.busId);
    const normalized: LiveGpsPayload = {
      ...payload,
      busId: busCode,
      lat: Number(payload.lat.toFixed(6)),
      lng: Number(payload.lng.toFixed(6)),
      speedKmh: Number(payload.speedKmh.toFixed(1)),
      heading: Math.round(((payload.heading % 360) + 360) % 360),
      accuracy: Math.round(payload.accuracy),
      updatedAt: payload.updatedAt || Date.now(),
    };

    const trailPoint: GpsTrailPoint = {
      lat: normalized.lat,
      lng: normalized.lng,
      speedKmh: normalized.speedKmh,
      heading: normalized.heading,
      accuracy: normalized.accuracy,
      updatedAt: normalized.updatedAt,
    };

    // 1. Lưu cache cục bộ & phát sang các tab đang mở
    let nextTrail = this.getLocalTrail(busCode, normalized.tripId);
    if (appendTrail) {
      nextTrail = [...nextTrail, trailPoint].slice(-MAX_LOCAL_TRAIL_POINTS);
    }

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          `${LIVE_STORAGE_PREFIX}${busCode}`,
          JSON.stringify(normalized)
        );
        if (appendTrail) {
          window.localStorage.setItem(
            `${HISTORY_STORAGE_PREFIX}${busCode}_${normalized.tripId}`,
            JSON.stringify(nextTrail)
          );
        }
      } catch {
        // Bỏ qua lỗi quota
      }
    }

    // Thông báo nội bộ trong cùng tab
    this.liveListeners.get(busCode)?.forEach((fn) => fn(normalized));
    if (appendTrail) {
      this.historyListeners
        .get(`${busCode}:${normalized.tripId}`)
        ?.forEach((fn) => fn(nextTrail));
    }

    // Đồng bộ sang các tab khác
    try {
      this.getChannel()?.postMessage({
        type: 'LIVE_GPS_UPDATE',
        busCode,
        payload: normalized,
        trail: appendTrail ? nextTrail : undefined,
      });
    } catch {
      // Bỏ qua
    }

    // 2. Ghi lên Firebase Realtime Database nếu đã cấu hình .env.local
    const db = getFirebaseDatabase();
    if (db) {
      try {
        // Nếu đang có điểm cũ nằm trong hàng đợi offline, đẩy bù trước để vệt GPS không bị đứt
        if (this.getOfflineQueueCount() > 0) {
          await this.flushOfflineQueue();
        }
        await set(ref(db, `buses/${busCode}/live`), normalized);
        if (appendTrail) {
          await push(
            ref(db, `buses/${busCode}/history/${normalized.tripId}`),
            trailPoint
          );
        }
      } catch {
        // Lưu tạm vào hàng đợi cục bộ để tự động đồng bộ bù khi có mạng 4G trở lại
        const existingQueue = this.readOfflineQueue();
        existingQueue.push({
          busCode,
          payload: normalized,
          trailPoint,
          appendTrail,
        });
        this.writeOfflineQueue(existingQueue);
      }
    }
  }

  /** Xóa vệt đường đi của một chuyến */
  public async clearTrail(busIdOrCode: string, tripId: string): Promise<void> {
    const busCode = toLiveBusCode(busIdOrCode);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(
        `${HISTORY_STORAGE_PREFIX}${busCode}_${tripId}`
      );
    }
    this.historyListeners.get(`${busCode}:${tripId}`)?.forEach((fn) => fn([]));
    try {
      this.getChannel()?.postMessage({
        type: 'LIVE_GPS_CLEAR_TRAIL',
        busCode,
        tripId,
      });
    } catch {
      // Bỏ qua
    }

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await remove(ref(db, `buses/${busCode}/history/${tripId}`));
      } catch {
        // Bỏ qua
      }
    }
  }

  /** Đăng ký lắng nghe tọa độ sống tại buses/{busId}/live */
  public subscribeLive(
    busIdOrCode: string,
    callback: (payload: LiveGpsPayload | null) => void
  ): () => void {
    const busCode = toLiveBusCode(busIdOrCode);
    this.getChannel();

    if (!this.liveListeners.has(busCode)) {
      this.liveListeners.set(busCode, new Set());
    }
    this.liveListeners.get(busCode)!.add(callback);

    // Gửi ngay dữ liệu gần nhất đang lưu cục bộ
    const cached = this.getLocalLive(busCode);
    if (cached) {
      callback(cached);
    }

    // Đăng ký Firebase Realtime Database nếu đã kết nối
    const db = getFirebaseDatabase();
    let unsubFirebase: (() => void) | null = null;
    if (db) {
      const liveRef = ref(db, `buses/${busCode}/live`);
      unsubFirebase = onValue(liveRef, (snap) => {
        const val = snap.val() as LiveGpsPayload | null;
        if (val) {
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.setItem(
                `${LIVE_STORAGE_PREFIX}${busCode}`,
                JSON.stringify(val)
              );
            } catch {
              // ignore
            }
          }
          callback(val);
        }
      });
    }

    return () => {
      this.liveListeners.get(busCode)?.delete(callback);
      unsubFirebase?.();
    };
  }

  /** Đăng ký lắng nghe vệt đường đi tại buses/{busId}/history/{tripId} */
  public subscribeHistory(
    busIdOrCode: string,
    tripId: string,
    callback: (points: GpsTrailPoint[]) => void
  ): () => void {
    const busCode = toLiveBusCode(busIdOrCode);
    if (!tripId) {
      callback([]);
      return () => undefined;
    }

    this.getChannel();
    const key = `${busCode}:${tripId}`;
    if (!this.historyListeners.has(key)) {
      this.historyListeners.set(key, new Set());
    }
    this.historyListeners.get(key)!.add(callback);

    // Trả ngay lịch sử cục bộ
    callback(this.getLocalTrail(busCode, tripId));

    const db = getFirebaseDatabase();
    let unsubFirebase: (() => void) | null = null;
    if (db) {
      const historyQuery = query(
        ref(db, `buses/${busCode}/history/${tripId}`),
        limitToLast(MAX_LOCAL_TRAIL_POINTS)
      );
      unsubFirebase = onValue(historyQuery, (snap) => {
        const val = snap.val() as Record<string, GpsTrailPoint> | null;
        if (!val) {
          callback([]);
          return;
        }
        const points = Object.values(val)
          .filter(
            (p) => typeof p?.lat === 'number' && typeof p?.lng === 'number'
          )
          .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
        callback(points);
      });
    }

    return () => {
      this.historyListeners.get(key)?.delete(callback);
      unsubFirebase?.();
    };
  }
}

export const liveGpsService = new LiveGpsService();
