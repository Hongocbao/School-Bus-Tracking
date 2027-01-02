import {
  DetectedTripStop,
  GeoPoint,
  GpsTrailPoint,
  RoadSegmentInfo,
  SpeedComplianceResult,
  Stop,
} from '@/types';
import { haversineDistanceKm } from './geoService';

/** Bộ nhớ đệm phía client theo ô lưới ~45m để không gọi lại API lặp khi xe di chuyển chậm */
const clientRoadCache = new Map<string, RoadSegmentInfo>();
const inflightRequests = new Map<string, Promise<RoadSegmentInfo | null>>();

function makeGridKey(lat: number, lng: number): string {
  const rLat = (Math.round(lat * 2500) / 2500).toFixed(4);
  const rLng = (Math.round(lng * 2500) / 2500).toFixed(4);
  return `${rLat},${rLng}`;
}

export function getCachedRoadInfo(
  lat: number,
  lng: number
): RoadSegmentInfo | null {
  return clientRoadCache.get(makeGridKey(lat, lng)) ?? null;
}

/**
 * Tra cứu tên đường thật, địa chỉ tiếng Việt & biển giới hạn tốc độ (km/h)
 * qua endpoint Edge `/api/road-info` (OpenStreetMap Overpass + Nominatim + TT38/2024 VN).
 */
export async function fetchRoadSegmentInfo(
  lat: number,
  lng: number
): Promise<RoadSegmentInfo | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const key = makeGridKey(lat, lng);
  const cached = clientRoadCache.get(key);
  if (cached) return cached;

  const existing = inflightRequests.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<RoadSegmentInfo | null> => {
    try {
      const res = await fetch(
        `/api/road-info?lat=${encodeURIComponent(lat.toFixed(6))}&lng=${encodeURIComponent(
          lng.toFixed(6)
        )}`
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { ok?: boolean; road?: RoadSegmentInfo };
      if (json.ok && json.road) {
        if (clientRoadCache.size > 300) {
          const first = clientRoadCache.keys().next().value;
          if (first) clientRoadCache.delete(first);
        }
        clientRoadCache.set(key, json.road);
        return json.road;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightRequests.delete(key);
    }
  })();

  inflightRequests.set(key, promise);
  return promise;
}

/**
 * Đánh giá tuân thủ tốc độ xe buýt (quá tốc độ / dưới tốc độ / kẹt xe / dừng bất chợt)
 * theo đúng nguyên tắc giao thông Việt Nam & có vùng đệm ±3 km/h chống nhiễu GPS.
 */
export function evaluateSpeedCompliance(params: {
  speedKmh: number;
  roadInfo: RoadSegmentInfo | null;
  isBusRunning: boolean;
  nearScheduledStop?: { name: string; distanceMeters: number } | null;
  stoppedDurationSec?: number;
}): SpeedComplianceResult {
  const speed = Math.max(0, Number(params.speedKmh) || 0);
  const limit = params.roadInfo?.speedLimitKmh ?? 50;
  const minHighway = params.roadInfo?.minSpeedKmh ?? null;
  const slowThreshold = params.roadInfo?.slowTrafficKmh ?? 10;
  const roadLabel = params.roadInfo?.roadName || 'đoạn đường hiện tại';
  const delta = Number((speed - limit).toFixed(1));

  if (!params.isBusRunning) {
    return {
      state: 'idle',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: 'Xe đang chờ / kết ca',
      detail: `Giới hạn đoạn ${roadLabel}: ${limit} km/h.`,
      severity: 'info',
    };
  }

  // 1. VƯỢT TỐC ĐỘ NGHIÊM TRỌNG (> giới hạn + 10 km/h)
  if (speed > limit + 10) {
    return {
      state: 'overspeed',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: `VƯỢT TỐC ĐỘ +${Math.round(speed - limit)} km/h`,
      detail: `Xe đang chạy ${speed} km/h trên ${roadLabel} (cho phép tối đa ${limit} km/h). Cần giảm tốc ngay để đảm bảo an toàn học sinh!`,
      severity: 'danger',
    };
  }

  // 2. HƠI VƯỢT / CẢNH BÁO SỚM (giới hạn + 3 < tốc độ <= giới hạn + 10)
  if (speed > limit + 3) {
    return {
      state: 'warning_overspeed',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: `Hơi vượt tốc (+${Math.round(speed - limit)} km/h)`,
      detail: `Tốc độ ${speed} km/h hơi vượt mức ${limit} km/h tại ${roadLabel}. Tài xế chú ý giữ ga ổn định.`,
      severity: 'warning',
    };
  }

  // 3. XE ĐANG DỪNG (<= 2 km/h)
  if (speed <= 2) {
    if (params.nearScheduledStop && params.nearScheduledStop.distanceMeters <= 120) {
      return {
        state: 'stopped_at_stop',
        speedKmh: speed,
        limitKmh: limit,
        deltaKmh: delta,
        label: `Đang dừng đón/trả tại trạm`,
        detail: `Xe dừng hợp lệ tại ${params.nearScheduledStop.name} (cách ${params.nearScheduledStop.distanceMeters}m).`,
        severity: 'ok',
      };
    }

    const dwellSec = params.stoppedDurationSec ?? 0;
    if (dwellSec >= 45) {
      const mins = Math.floor(dwellSec / 60);
      const secs = dwellSec % 60;
      const durText = mins > 0 ? `${mins}p ${secs}s` : `${secs}s`;
      return {
        state: 'unexpected_stop',
        speedKmh: speed,
        limitKmh: limit,
        deltaKmh: delta,
        label: `Dừng bất chợt giữa đường (${durText})`,
        detail: `Xe dừng ngoài trạm đón trên ${roadLabel}. Có thể đang kẹt xe, đèn đỏ dài hoặc gặp sự cố — nên kiểm tra nhanh.`,
        severity: 'warning',
      };
    }

    return {
      state: 'slow_traffic',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: 'Đang tạm dừng (đèn đỏ / nhường đường)',
      detail: `Xe dừng tạm thời tại ${roadLabel} (giới hạn ${limit} km/h).`,
      severity: 'info',
    };
  }

  // 4. DƯỚI TỐC ĐỘ TỐI THIỂU TRÊN CAO TỐC (chỉ đường cao tốc mới có tốc độ tối thiểu bắt buộc)
  if (minHighway !== null && speed < minHighway) {
    return {
      state: 'underspeed_highway',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: `Dưới tốc độ tối thiểu (${minHighway} km/h)`,
      detail: `Xe chạy ${speed} km/h trên ${roadLabel} (tối thiểu ${minHighway} km/h). Nếu không kẹt xe, cần kiểm tra tình trạng phương tiện.`,
      severity: 'warning',
    };
  }

  // 5. DI CHUYỂN CHẬM BẤT THƯỜNG / KẸT XE TRÊN ĐƯỜNG ĐÔ THỊ (KHÔNG phải vi phạm, mà là cảnh báo ùn tắc & trễ ETA)
  if (
    speed <= slowThreshold &&
    (!params.nearScheduledStop || params.nearScheduledStop.distanceMeters > 120)
  ) {
    return {
      state: 'slow_traffic',
      speedKmh: speed,
      limitKmh: limit,
      deltaKmh: delta,
      label: `Di chuyển chậm / Có thể kẹt xe (${speed} km/h)`,
      detail: `Đường nội đô không có mức phạt tốc độ tối thiểu; tốc độ chậm trên ${roadLabel} thường do ùn tắc — ETA tự động cộng thêm thời gian dự kiến.`,
      severity: 'info',
    };
  }

  // 6. ĐẠT CHUẨN AN TOÀN
  return {
    state: 'normal',
    speedKmh: speed,
    limitKmh: limit,
    deltaKmh: delta,
    label: `An toàn (≤ ${limit} km/h)`,
    detail: `Xe chạy đúng tốc độ an toàn trên ${roadLabel} (cho phép tối đa ${limit} km/h).`,
    severity: 'ok',
  };
}

/** Tìm trạm gần nhất trên tuyến cho một tọa độ */
export function findNearestRouteStop(
  point: GeoPoint,
  stops: Stop[]
): { stop: Stop; distanceMeters: number } | null {
  if (!stops.length) return null;
  let bestStop = stops[0];
  let bestMeters = Infinity;
  for (const s of stops) {
    const dMeters = Math.round(
      haversineDistanceKm(point, { lat: s.lat, lng: s.lng }) * 1000
    );
    if (dMeters < bestMeters) {
      bestMeters = dMeters;
      bestStop = s;
    }
  }
  return { stop: bestStop, distanceMeters: bestMeters };
}

/**
 * Quét vệt GPS của một chuyến đi trong Lịch sử (/history) để tự động phát hiện
 * mọi vị trí xe dừng lại >= minDwellSec giây (phân biệt Dừng tại trạm quy định vs Dừng bất chợt giữa đường).
 */
export function detectTripDwellStops(
  path: GpsTrailPoint[],
  routeStops: Stop[],
  minDwellSec = 30
): DetectedTripStop[] {
  if (!path || path.length < 3) return [];

  const events: DetectedTripStop[] = [];
  let clusterStart = -1;

  const finalizeCluster = (startIdx: number, endIdx: number) => {
    if (startIdx < 0 || endIdx <= startIdx) return;
    const first = path[startIdx];
    const last = path[endIdx];
    const durationSec = Math.round((last.updatedAt - first.updatedAt) / 1000);
    if (durationSec < minDwellSec) return;

    // Tính tâm cụm dừng
    let sumLat = 0;
    let sumLng = 0;
    const count = endIdx - startIdx + 1;
    for (let k = startIdx; k <= endIdx; k++) {
      sumLat += path[k].lat;
      sumLng += path[k].lng;
    }
    const center = {
      lat: Number((sumLat / count).toFixed(6)),
      lng: Number((sumLng / count).toFixed(6)),
    };

    const nearest = findNearestRouteStop(center, routeStops);
    const isAtScheduledStop = Boolean(nearest && nearest.distanceMeters <= 120);

    events.push({
      id: `dwell-${startIdx}-${endIdx}`,
      startIndex: startIdx,
      endIndex: endIdx,
      lat: center.lat,
      lng: center.lng,
      startedAt: first.updatedAt,
      endedAt: last.updatedAt,
      durationSec,
      kind: isAtScheduledStop ? 'scheduled_stop' : 'unexpected_stop',
      matchedStopName: isAtScheduledStop ? nearest!.stop.name : null,
      distanceToStopMeters: nearest ? nearest.distanceMeters : null,
    });
  };

  for (let i = 0; i < path.length; i++) {
    const pt = path[i];
    // Không tính các điểm nội suy OSRM giả là điểm dừng
    if (pt.interpolated) {
      if (clusterStart !== -1) {
        finalizeCluster(clusterStart, i - 1);
        clusterStart = -1;
      }
      continue;
    }

    const isSlow = pt.speedKmh <= 2.5;
    if (clusterStart === -1) {
      if (isSlow) clusterStart = i;
    } else {
      const anchor = path[clusterStart];
      const distMeters =
        haversineDistanceKm(
          { lat: anchor.lat, lng: anchor.lng },
          { lat: pt.lat, lng: pt.lng }
        ) * 1000;
      if (!isSlow && distMeters > 35) {
        finalizeCluster(clusterStart, i - 1);
        clusterStart = -1;
      }
    }
  }

  if (clusterStart !== -1) {
    finalizeCluster(clusterStart, path.length - 1);
  }

  return events;
}

/** Gửi sự kiện mở khung Trợ lý AI Gemini kèm câu hỏi dựng sẵn về vị trí / điểm dừng / tốc độ */
export function askAiAssistantPrompt(prompt: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('schoolbus:ask-ai', { detail: { prompt } })
  );
}
