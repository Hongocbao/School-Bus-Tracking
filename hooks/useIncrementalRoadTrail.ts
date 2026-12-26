'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { GpsTrailPoint } from '@/types';
import {
  getPolylineLengthKm,
  haversineDistanceKm,
  snapSegmentToRoad,
  snapTrailToRoads,
} from '@/services';

const MAX_ROAD_TRAIL_POINTS = 900;

function compactRoadTrail(points: GpsTrailPoint[]): GpsTrailPoint[] {
  if (points.length <= MAX_ROAD_TRAIL_POINTS) return points;
  const out: GpsTrailPoint[] = [points[0]];
  const step = (points.length - 2) / (MAX_ROAD_TRAIL_POINTS - 2);
  for (let i = 1; i < MAX_ROAD_TRAIL_POINTS - 1; i++) {
    out.push(points[Math.min(points.length - 2, Math.round(i * step))]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Hook "Đi tới đâu — ghi & vẽ đường bám sát đường phố thật OSRM tới đó":
 * - Khi có điểm GPS mới đến từng giây, KHÔNG hủy/reset timer (khác debounce cũ), mà nối tiếp ngay
 *   chặng (điểm cũ -> điểm mới) theo đúng lòng đường OpenStreetMap qua OSRM (`snapSegmentToRoad`).
 * - Khi mới mở bản đồ đã có sẵn N điểm lịch sử, khớp nguyên vệt một lần qua `snapTrailToRoads`
 *   (chunked OSRM routing) rồi tiếp tục nối tăng dần theo từng mét xe chạy.
 * - Không bao giờ chớp đường thẳng "xuyên lục địa" qua nhà dân/sông ngòi trong lúc chờ OSRM.
 */
export function useIncrementalRoadTrail(
  rawPoints: GpsTrailPoint[],
  enabled = true
) {
  const [roadTrail, setRoadTrail] = useState<GpsTrailPoint[]>([]);
  const [isSnapping, setIsSnapping] = useState(false);
  const [isRoadSnapped, setIsRoadSnapped] = useState(false);

  const latestRawRef = useRef<GpsTrailPoint[]>(rawPoints);
  const processedCountRef = useRef<number>(0);
  const lastAnchorPointRef = useRef<GpsTrailPoint | null>(null);
  const firstPointSigRef = useRef<string>('');
  const accumulatedRef = useRef<GpsTrailPoint[]>([]);
  const runningRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);

  latestRawRef.current = rawPoints;

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    if (!rawPoints || rawPoints.length === 0) {
      processedCountRef.current = 0;
      lastAnchorPointRef.current = null;
      firstPointSigRef.current = '';
      accumulatedRef.current = [];
      setRoadTrail([]);
      setIsRoadSnapped(false);
      setIsSnapping(false);
      return;
    }

    const first = rawPoints[0];
    const firstSig = `${first.lat.toFixed(4)},${first.lng.toFixed(4)},${Math.round(
      (first.updatedAt ?? 0) / 1000
    )}`;

    // Nếu đổi chuyến / xóa vệt / danh sách ngắn hơn -> reset sạch
    if (
      firstSig !== firstPointSigRef.current ||
      rawPoints.length < processedCountRef.current
    ) {
      firstPointSigRef.current = firstSig;
      processedCountRef.current = 0;
      lastAnchorPointRef.current = null;
      accumulatedRef.current = [];
      if (rawPoints.length === 1) {
        accumulatedRef.current = [rawPoints[0]];
        processedCountRef.current = 1;
        lastAnchorPointRef.current = rawPoints[0];
        setRoadTrail([rawPoints[0]]);
        setIsRoadSnapped(false);
        return;
      }
    }

    if (rawPoints.length === 1) {
      accumulatedRef.current = [rawPoints[0]];
      processedCountRef.current = 1;
      lastAnchorPointRef.current = rawPoints[0];
      setRoadTrail([rawPoints[0]]);
      return;
    }

    // Nếu đã có vòng xử lý đang chạy, vòng đó sẽ tự đọc latestRawRef ở lượt tiếp theo (không bao giờ mất/hủy điểm!)
    if (runningRef.current) return;

    const drainQueue = async () => {
      runningRef.current = true;
      if (!unmountedRef.current) setIsSnapping(true);

      try {
        while (!unmountedRef.current) {
          const currentRaw = latestRawRef.current;
          if (!currentRaw || currentRaw.length < 2) break;
          if (processedCountRef.current >= currentRaw.length) break;

          // Trường hợp 1: Chưa có vệt đường nền (mới mở trang hoặc nhảy một lúc nhiều điểm > 6)
          if (
            accumulatedRef.current.length < 2 ||
            currentRaw.length - processedCountRef.current > 6
          ) {
            const targetLen = currentRaw.length;
            const res = await snapTrailToRoads(currentRaw);
            if (unmountedRef.current) return;

            // Đảm bảo vẫn cùng chuyến đó (không bị reset giữa chừng)
            const checkFirst = latestRawRef.current[0];
            if (!checkFirst) break;
            const checkSig = `${checkFirst.lat.toFixed(
              4
            )},${checkFirst.lng.toFixed(4)},${Math.round(
              (checkFirst.updatedAt ?? 0) / 1000
            )}`;
            if (checkSig !== firstPointSigRef.current) continue;

            accumulatedRef.current = compactRoadTrail(res.points);
            processedCountRef.current = targetLen;
            lastAnchorPointRef.current = currentRaw[targetLen - 1];
            setRoadTrail([...accumulatedRef.current]);
            setIsRoadSnapped(res.source !== 'raw');
            continue;
          }

          // Trường hợp 2: Đang chạy thực tế từng điểm — nối ngay chặng vừa đi qua OSRM (đi tới đâu vẽ bám đường tới đó!)
          const fromPt =
            lastAnchorPointRef.current ??
            currentRaw[Math.max(0, processedCountRef.current - 1)];
          const nextIdx = currentRaw.length - 1;
          const toPt = currentRaw[nextIdx];
          const movedM = haversineDistanceKm(fromPt, toPt) * 1000;

          if (movedM < 8) {
            // Di chuyển quá nhỏ (< 8m) -> bỏ qua gọi OSRM để tránh rung nhiễu tại chỗ
            processedCountRef.current = currentRaw.length;
            continue;
          }

          const snappedLeg = await snapSegmentToRoad(fromPt, toPt);
          if (unmountedRef.current) return;

          if (snappedLeg && snappedLeg.length >= 2) {
            const appended =
              accumulatedRef.current.length > 0
                ? [...accumulatedRef.current, ...snappedLeg.slice(1)]
                : snappedLeg;
            accumulatedRef.current = compactRoadTrail(appended);
            lastAnchorPointRef.current = toPt;
            processedCountRef.current = nextIdx + 1;
            setRoadTrail([...accumulatedRef.current]);
            setIsRoadSnapped(true);
          } else {
            // Chỉ nối trực tiếp nếu đoạn rất ngắn (< 45m, cùng 1 đoạn đường thẳng) khi mất mạng;
            // nếu > 45m mà OSRM tạm lỗi mạng thì giữ nguyên đầu đường chứ KHÔNG nối thẳng xuyên nhà!
            if (movedM <= 45) {
              accumulatedRef.current = compactRoadTrail([
                ...accumulatedRef.current,
                toPt,
              ]);
              setRoadTrail([...accumulatedRef.current]);
            }
            lastAnchorPointRef.current = toPt;
            processedCountRef.current = nextIdx + 1;
          }
        }
      } finally {
        runningRef.current = false;
        if (!unmountedRef.current) setIsSnapping(false);
      }
    };

    void drainQueue();
  }, [rawPoints, enabled]);

  const distanceKm = useMemo(
    () => Number(getPolylineLengthKm(roadTrail).toFixed(2)),
    [roadTrail]
  );

  return {
    roadTrail,
    isSnapping,
    isRoadSnapped,
    distanceKm,
  };
}
