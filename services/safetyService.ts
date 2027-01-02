import {
  CustomSpeedZone,
  GeoPoint,
  SafetyEventType,
  SafetyTelemetryEvent,
} from '@/types';
import { haversineDistanceKm } from './geoService';

const ZONES_STORAGE_KEY = 'school_bus_speed_zones_v1';
const LOGS_STORAGE_KEY = 'school_bus_safety_logs_v1';

/** 2 vùng giới hạn tốc độ mẫu thực tế (cổng Trường ĐH HUTECH Khu E & Ngã tư Hàng Xanh) */
export const DEFAULT_SPEED_ZONES: CustomSpeedZone[] = [
  {
    id: 'zone-hutech-gate',
    name: 'Khu vực cổng Trường ĐH HUTECH – Khu E',
    lat: 10.855328,
    lng: 106.785433,
    radiusMeters: 250,
    speedLimitKmh: 30,
    note: 'Khu vực học sinh, sinh viên ra vào cổng trường đông — giới hạn an toàn 30 km/h.',
    isActive: true,
    createdAt: '2026-12-26T00:00:00.000Z',
  },
  {
    id: 'zone-hang-xanh',
    name: 'Khu vực Ngã tư Hàng Xanh (giờ đón sáng)',
    lat: 10.8012,
    lng: 106.7113,
    radiusMeters: 200,
    speedLimitKmh: 35,
    note: 'Nút giao đông phương tiện, yêu cầu giảm tốc độ khi tiếp cận trạm đón.',
    isActive: true,
    createdAt: '2026-12-26T00:00:00.000Z',
  },
];

interface SafetyStateSnapshot {
  speedZones: CustomSpeedZone[];
  logs: SafetyTelemetryEvent[];
  loadedFromServer: boolean;
}

type SafetyListener = (state: SafetyStateSnapshot) => void;

class SafetyService {
  private speedZones: CustomSpeedZone[] = [];
  private logs: SafetyTelemetryEvent[] = [];
  private loadedFromServer = false;
  private syncingPromise: Promise<void> | null = null;
  private listeners = new Set<SafetyListener>();
  /** Chống spam bản ghi lặp lại: mỗi (busCode, type) ghi tối đa 1 lần / 60 giây */
  private lastLoggedAt = new Map<string, number>();

  constructor() {
    this.hydrateLocal();
  }

  private hydrateLocal() {
    if (typeof window === 'undefined') return;
    try {
      const rawZ = window.localStorage.getItem(ZONES_STORAGE_KEY);
      if (rawZ) {
        const parsed = JSON.parse(rawZ) as CustomSpeedZone[];
        if (Array.isArray(parsed)) this.speedZones = parsed;
      } else {
        this.speedZones = [...DEFAULT_SPEED_ZONES];
      }
      const rawL = window.localStorage.getItem(LOGS_STORAGE_KEY);
      if (rawL) {
        const parsed = JSON.parse(rawL) as SafetyTelemetryEvent[];
        if (Array.isArray(parsed)) this.logs = parsed;
      }
    } catch {
      this.speedZones = [...DEFAULT_SPEED_ZONES];
    }
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        ZONES_STORAGE_KEY,
        JSON.stringify(this.speedZones)
      );
      window.localStorage.setItem(
        LOGS_STORAGE_KEY,
        JSON.stringify(this.logs.slice(0, 300))
      );
    } catch {
      // ignore quota
    }
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  public getSnapshot(): SafetyStateSnapshot {
    return {
      speedZones: [...this.speedZones],
      logs: [...this.logs],
      loadedFromServer: this.loadedFromServer,
    };
  }

  public subscribe(listener: SafetyListener): () => void {
    this.listeners.add(listener);
    if (!this.loadedFromServer) {
      void this.syncFromServer();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async syncFromServer(force = false): Promise<void> {
    if (typeof window === 'undefined') return;
    if (this.loadedFromServer && !force) return;
    if (this.syncingPromise && !force) return this.syncingPromise;

    this.syncingPromise = (async () => {
      try {
        const res = await fetch('/api/safety', { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json()) as {
          ok?: boolean;
          speedZones?: CustomSpeedZone[];
          logs?: SafetyTelemetryEvent[];
        };
        if (!json.ok) return;

        // Nếu Firebase chưa có vùng nào, giữ 2 vùng mặc định và đẩy lên Firebase 1 lần để Admin dùng ngay
        if (Array.isArray(json.speedZones) && json.speedZones.length > 0) {
          this.speedZones = json.speedZones;
        } else if (this.speedZones.length === 0) {
          this.speedZones = [...DEFAULT_SPEED_ZONES];
        }

        if (Array.isArray(json.logs)) {
          this.logs = json.logs;
        }

        this.loadedFromServer = true;
        this.persistLocal();
        this.emit();
      } catch {
        // giữ dữ liệu local
      } finally {
        this.syncingPromise = null;
      }
    })();

    return this.syncingPromise;
  }

  public async saveSpeedZone(zone: CustomSpeedZone): Promise<boolean> {
    const exists = this.speedZones.some((z) => z.id === zone.id);
    this.speedZones = exists
      ? this.speedZones.map((z) => (z.id === zone.id ? zone : z))
      : [zone, ...this.speedZones];
    this.persistLocal();
    this.emit();

    try {
      const res = await fetch('/api/safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_zone', zone }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async deleteSpeedZone(id: string): Promise<boolean> {
    this.speedZones = this.speedZones.filter((z) => z.id !== id);
    this.persistLocal();
    this.emit();

    try {
      const res = await fetch('/api/safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_zone', id }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Tự động ghi nhật ký vi phạm tốc độ / dừng bất chợt / lệch tuyến lên Firebase RTDB.
   * Có bộ chống spam 60 giây cho mỗi cặp (busCode, type).
   */
  public async recordSafetyEvent(
    input: Omit<SafetyTelemetryEvent, 'id' | 'occurredAt'> & {
      occurredAt?: number;
      bypassCooldown?: boolean;
    }
  ): Promise<SafetyTelemetryEvent | null> {
    const now = input.occurredAt ?? Date.now();
    const cooldownKey = `${input.busCode}:${input.type}`;
    const prevTs = this.lastLoggedAt.get(cooldownKey) ?? 0;
    if (!input.bypassCooldown && now - prevTs < 60_000) {
      return null;
    }
    this.lastLoggedAt.set(cooldownKey, now);

    const event: SafetyTelemetryEvent = {
      id: `sev-${now}-${Math.random().toString(36).slice(2, 6)}`,
      type: input.type,
      busId: input.busId,
      busCode: input.busCode,
      busPlate: input.busPlate,
      driverName: input.driverName,
      routeName: input.routeName,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      roadName: input.roadName,
      address: input.address,
      speedKmh: Number(input.speedKmh.toFixed(1)),
      speedLimitKmh: Math.round(input.speedLimitKmh),
      excessKmh: Math.max(0, Number(input.excessKmh.toFixed(1))),
      dwellDurationSec: input.dwellDurationSec,
      deviationMeters: input.deviationMeters,
      zoneName: input.zoneName,
      source: input.source,
      occurredAt: now,
    };

    this.logs = [event, ...this.logs].slice(0, 400);
    this.persistLocal();
    this.emit();

    try {
      await fetch('/api/safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'log_event', event }),
      });
    } catch {
      // vẫn giữ trong local cache
    }
    return event;
  }

  public async deleteLog(id: string): Promise<boolean> {
    this.logs = this.logs.filter((l) => l.id !== id);
    this.persistLocal();
    this.emit();
    try {
      const res = await fetch('/api/safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_log', id }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async clearAllLogs(): Promise<boolean> {
    this.logs = [];
    this.persistLocal();
    this.emit();
    try {
      const res = await fetch('/api/safety', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_logs' }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Xuất báo cáo nhật ký vi phạm & điểm dừng bất thường ra file CSV chuẩn UTF-8 BOM mở đẹp trên Excel */
  public exportLogsCsv(logs: SafetyTelemetryEvent[], label = 'bao-cao-an-toan') {
    if (typeof window === 'undefined') return;
    const typeLabel: Record<SafetyEventType, string> = {
      overspeed: 'Vượt tốc độ',
      unexpected_stop: 'Dừng bất chợt',
      off_route: 'Lệch tuyến',
    };
    const header = [
      'Thoi_gian',
      'Loai_su_kien',
      'Ma_xe',
      'Bien_so',
      'Tai_xe',
      'Tuyen_duong',
      'Toc_do_kmh',
      'Gioi_han_kmh',
      'Vuot_nguong_kmh',
      'Thoi_luong_dung_giay',
      'Lech_tuyen_met',
      'Vung_Admin',
      'Dia_chi_duong',
      'Vi_do',
      'Kinh_do',
      'Nguon',
    ];
    const esc = (v: unknown) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;

    const rows = logs.map((l) => [
      new Date(l.occurredAt).toLocaleString('vi-VN'),
      typeLabel[l.type],
      l.busCode,
      l.busPlate,
      l.driverName,
      l.routeName,
      l.speedKmh,
      l.speedLimitKmh,
      l.excessKmh,
      l.dwellDurationSec ?? '',
      l.deviationMeters ?? '',
      l.zoneName ?? '',
      l.address || l.roadName,
      l.lat,
      l.lng,
      l.source === 'real_gps' ? 'GPS thật' : 'Mô phỏng',
    ]);

    const csv =
      '\uFEFF' +
      [header.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join(
        '\r\n'
      );

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${label}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

export const safetyService = new SafetyService();

/**
 * Kiểm tra tọa độ hiện tại có nằm trong bất kỳ Vùng giới hạn tốc độ riêng nào do Admin cấu hình hay không.
 * Nếu trùng nhiều vùng, tự động lấy vùng có giới hạn tốc độ nghiêm ngặt (thấp) nhất.
 */
export function matchCustomSpeedZone(
  point: GeoPoint,
  zones: CustomSpeedZone[]
): { zone: CustomSpeedZone; distanceMeters: number } | null {
  let matched: { zone: CustomSpeedZone; distanceMeters: number } | null = null;
  for (const z of zones) {
    if (!z.isActive) continue;
    const distMeters = Math.round(
      haversineDistanceKm(point, { lat: z.lat, lng: z.lng }) * 1000
    );
    if (distMeters <= z.radiusMeters) {
      if (!matched || z.speedLimitKmh < matched.zone.speedLimitKmh) {
        matched = { zone: z, distanceMeters: distMeters };
      }
    }
  }
  return matched;
}
