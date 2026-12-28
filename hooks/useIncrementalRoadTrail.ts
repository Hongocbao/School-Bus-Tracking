'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { GpsTrailPoint } from '@/types';
import {
  getPolylineLengthKm,
  haversineDistanceKm,
  isGpsDropoutGap,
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
 * Hook "Đi tới đâu — ghi & vẽ đường bám sát đường phố thật OSRM tới đó + Tự nối đoạn mất GPS":
 * - Khi có điểm GPS mới đến từng giây, nối tiếp ngay chặng vừa đi theo đúng lòng đường OSM (`snapSegmentToRoad`).
 * - Khi vừa hồi GPS sau hầm/gầm cầu/mất sóng (`isGpsDropoutGap`), tự động nối bám đường OSRM và gắn cờ `interpolated: true`
 *   để bản đồ hiển thị nét đứt tím minh bạch nối liền 2 đầu đoạn thật!
 * - Nếu lúc hồi GPS mạng 4G tạm chập chờn khiến OSRM lỗi, tự đặt cờ `needsRebridge` và tự động nối bù ngay khi mạng hồi lại.
 */
export function useIncrementalRoadTrail(
  rawPoints: GpsTrailPoint[],
  enabled = true
) {
  const [roadTrail, setRoadTrail] = useState<GpsTrailPoint[]>([]);
  const [isSnapping, setIsSnapping] = useState(false);
  const [isRoadSnapped, setIsRoadSnapped] = useState(false);
  const [bridgedSegmentsCount, setBridgedSegmentsCount] = useState(0);
  const [onlinePulse, setOnlinePulse] = useState(0);

  const latestRawRef = useRef<GpsTrailPoint[]>(rawPoints);
  const processedCountRef = useRef<number>(0);
  const lastAnchorPointRef = useRef<GpsTrailPoint | null>(null);
  const firstPointSigRef = useRef<string>('');
  const accumulatedRef = useRef<GpsTrailPoint[]>([]);
  const runningRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const needsRebridgeRef = useRef<boolean>(false);

  latestRawRef.current = rawPoints;

  useEffect(() => {
    unmountedRef.current = false;
    const handleOnline = () => {
      if (needsRebridgeRef.current) {
        setOnlinePulse((v) => v + 1);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }
    return () => {
      unmountedRef.current = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    if (!rawPoints || rawPoints.length === 0) {
      processedCountRef.current = 0;
      lastAnchorPointRef.current = null;
      firstPointSigRef.current = '';
      accumulatedRef.current = [];
      needsRebridgeRef.current = false;
      setRoadTrail([]);
      setIsRoadSnapped(false);
      setIsSnapping(false);
      setBridgedSegmentsCount(0);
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
      needsRebridgeRef.current = false;
      setBridgedSegmentsCount(0);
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

    if (runningRef.current) return;

    const drainQueue = async () => {
      runningRef.current = true;
      if (!unmountedRef.current) setIsSnapping(true);

      try {
        while (!unmountedRef.current) {
          const currentRaw = latestRawRef.current;
          if (!currentRaw || currentRaw.length < 2) break;

          // Nếu trước đó có đoạn mất sóng chưa nối OSRM được (do tạm rớt 4G), nối bù lại toàn vệt ngay khi có mạng!
          const forceFullRebridge = needsRebridgeRef.current;
          if (!forceFullRebridge && processedCountRef.current >= currentRaw.length) {
            break;
          }

          // Trường hợp 1: Chưa có vệt đường nền, mới nhảy nhiều điểm > 6, hoặc cần nối bù sau mất mạng
          if (
            forceFullRebridge ||
            accumulatedRef.current.length < 2 ||
            currentRaw.length - processedCountRef.current > 6
          ) {
            const targetLen = currentRaw.length;
            const res = await snapTrailToRoads(currentRaw);
            if (unmountedRef.current) return;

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
            needsRebridgeRef.current = res.source === 'raw';
            setRoadTrail([...accumulatedRef.current]);
            setIsRoadSnapped(res.source !== 'raw');
            setBridgedSegmentsCount(res.bridgedSegmentsCount);
            if (forceFullRebridge && processedCountRef.current >= latestRawRef.current.length) {
              break;
            }
            continue;
          }

          // Trường hợp 2: Chạy thực tế từng điểm — nối ngay chặng vừa đi (kể cả vừa hồi sau mất sóng GPS!)
          const fromPt =
            lastAnchorPointRef.current ??
            currentRaw[Math.max(0, processedCountRef.current - 1)];
          const nextIdx = currentRaw.length - 1;
          const toPt = currentRaw[nextIdx];
          const movedM = haversineDistanceKm(fromPt, toPt) * 1000;

          if (movedM < 8) {
            processedCountRef.current = currentRaw.length;
            continue;
          }

          const isGap = isGpsDropoutGap(fromPt, toPt);
          const snappedLeg = await snapSegmentToRoad(fromPt, toPt, {
            isGapBridge: isGap,
          });
          if (unmountedRef.current) return;

          if (snappedLeg && snappedLeg.length >= 2) {
            // Điểm cuối cùng `toPt` là điểm GPS thật vừa hồi lại -> đảm bảo interpolated=false ở điểm neo cuối
            const finalLeg = snappedLeg.map((pt, idx) =>
              idx === snappedLeg.length - 1 ? { ...pt, interpolated: false } : pt
            );
            const appended =
              accumulatedRef.current.length > 0
                ? [...accumulatedRef.current, ...finalLeg.slice(1)]
                : finalLeg;
            accumulatedRef.current = compactRoadTrail(appended);
            lastAnchorPointRef.current = toPt;
            processedCountRef.current = nextIdx + 1;
            setRoadTrail([...accumulatedRef.current]);
            setIsRoadSnapped(true);
            if (isGap) {
              setBridgedSegmentsCount((c) => c + 1);
            }
          } else {
            // Nếu đoạn ngắn (<= 45m) tạm nối thẳng; nếu là khoảng đứt dài mà OSRM tạm rớt mạng
            // thì đánh dấu `needsRebridgeRef` để tự động nối bám đường lại ngay khi mạng 4G hồi!
            if (movedM <= 45) {
              accumulatedRef.current = compactRoadTrail([
                ...accumulatedRef.current,
                { ...toPt, interpolated: false },
              ]);
              setRoadTrail([...accumulatedRef.current]);
            } else {
              needsRebridgeRef.current = true;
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
  }, [rawPoints, enabled, onlinePulse]);

  const distanceKm = useMemo(
    () => Number(getPolylineLengthKm(roadTrail).toFixed(2)),
    [roadTrail]
  );

  return {
    roadTrail,
    isSnapping,
    isRoadSnapped,
    bridgedSegmentsCount,
    distanceKm,
  };
}
