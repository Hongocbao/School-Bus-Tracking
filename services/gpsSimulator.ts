import {
  BusSimAnomalyMode,
  GeoPoint,
  TelemetryPacketLog,
} from '@/types';
import {
  computeCurrentStopIndex,
  getPolylineLengthKm,
  interpolateAlongPolyline,
} from './geoService';
import {
  generateTripId,
  liveGpsService,
  toLiveBusCode,
} from './liveGpsService';
import {
  computeOffRoutePoint,
  evaluateRouteDeviation,
  postTelemetryToServer,
} from './routeMonitorService';
import { trackingStore } from './trackingStore';
import {
  buildCompletedTripRecord,
  tripHistoryService,
} from './tripHistoryService';

export type SimulationSpeed = 1 | 2 | 5;

export interface GpsSimulatorState {
  running: boolean;
  speed: SimulationSpeed;
  targetBusId: string | null;
  anomalyModes: Record<string, BusSimAnomalyMode>;
  telemetryLogs: TelemetryPacketLog[];
}

type SimListener = (state: GpsSimulatorState) => void;

const MAX_TELEMETRY_LOGS = 18;

class GpsSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private speed: SimulationSpeed = 2;
  private targetBusId: string | null = null;
  private listeners = new Set<SimListener>();
  private dwellTicks = new Map<string, number>();
  private simTripIds = new Map<string, string>();
  private anomalyModes = new Map<string, BusSimAnomalyMode>();
  private telemetryLogs: TelemetryPacketLog[] = [];
  private tickCounter = 0;

  public getState(): GpsSimulatorState {
    const modesObj: Record<string, BusSimAnomalyMode> = {};
    this.anomalyModes.forEach((mode, busId) => {
      modesObj[busId] = mode;
    });
    return {
      running: this.running,
      speed: this.speed,
      targetBusId: this.targetBusId,
      anomalyModes: modesObj,
      telemetryLogs: [...this.telemetryLogs],
    };
  }

  public getBusSimMode(busId: string): BusSimAnomalyMode {
    return this.anomalyModes.get(busId) ?? 'normal';
  }

  public subscribe(listener: SimListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const state = this.getState();
    this.listeners.forEach((fn) => fn(state));
  }

  private pushTelemetryLog(entry: TelemetryPacketLog) {
    this.telemetryLogs = [entry, ...this.telemetryLogs].slice(
      0,
      MAX_TELEMETRY_LOGS
    );
    this.notify();
  }

  public clearTelemetryLogs() {
    this.telemetryLogs = [];
    this.notify();
  }

  public setSpeed(speed: SimulationSpeed) {
    this.speed = speed;
    this.notify();
  }

  public start(targetBusId: string | null = null) {
    this.targetBusId = targetBusId;

    // Tự động đưa các xe mục tiêu đang chờ/hoàn thành sang trạng thái đang chạy để demo trực quan
    const snap = trackingStore.getSnapshot();
    const busesToActivate = snap.buses.filter((b) =>
      targetBusId
        ? b.id === targetBusId
        : b.routeId !== null && b.status !== 'maintenance'
    );

    for (const bus of busesToActivate) {
      if (!this.simTripIds.has(bus.id)) {
        this.simTripIds.set(bus.id, generateTripId(bus.id));
      }

      if (bus.tripStatus !== 'in_progress') {
        const route = snap.routes.find((r) => r.id === bus.routeId);
        const startPt = route?.waypoints[0];
        trackingStore.updateBusTelemetry(bus.id, {
          status: 'running',
          tripStatus: 'in_progress',
          routeProgress: bus.tripStatus === 'completed' ? 0 : bus.routeProgress,
          currentStopIndex:
            bus.tripStatus === 'completed' ? 0 : bus.currentStopIndex,
          currentLat:
            bus.tripStatus === 'completed' && startPt
              ? startPt.lat
              : bus.currentLat,
          currentLng:
            bus.tripStatus === 'completed' && startPt
              ? startPt.lng
              : bus.currentLng,
          speedKmh: 28,
        });
      }
    }

    if (this.timer) {
      clearInterval(this.timer);
    }
    this.running = true;
    this.notify();

    // Gửi nhịp đầu tiên ngay để người dùng thấy phản hồi tức thì
    this.tick(true);

    this.timer = setInterval(() => {
      this.tick(false);
    }, 1000);
  }

  public stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
    this.targetBusId = null;
    this.dwellTicks.clear();
    this.notify();
  }

  public resetAll() {
    this.stop();
    this.anomalyModes.clear();
    this.telemetryLogs = [];
    this.simTripIds.clear();
    this.notify();
  }

  public toggle(targetBusId: string | null = null) {
    if (this.running && this.targetBusId === targetBusId) {
      this.stop();
    } else {
      this.start(targetBusId);
    }
  }

  /**
   * Chuyển kịch bản mô phỏng bất thường cho một xe cụ thể:
   * - normal: Chạy bám sát tuyến đường bình thường
   * - off_route: Giả lập xe rẽ lệch khỏi tuyến ~380m để kiểm tra cảnh báo lệch tuyến trên Server & Bản đồ
   * - disconnected: Giả lập mất kết nối GPS / mất sóng 4G (đóng băng gói tin + đánh dấu offline ngay lập tức)
   */
  public setBusSimMode(
    busId: string,
    mode: BusSimAnomalyMode,
    options?: { autoStartIfIdle?: boolean }
  ) {
    const snap = trackingStore.getSnapshot();
    const bus = snap.buses.find((b) => b.id === busId);
    if (!bus) return;

    const busCode = toLiveBusCode(bus.id);
    const route = snap.routes.find((r) => r.id === bus.routeId) ?? null;
    const stops = snap.stops
      .filter((s) => s.routeId === bus.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const waypoints: GeoPoint[] =
      route && route.waypoints.length >= 2
        ? route.waypoints
        : stops.map((s) => ({ lat: s.lat, lng: s.lng }));

    if (!this.simTripIds.has(bus.id)) {
      this.simTripIds.set(bus.id, generateTripId(bus.id));
    }
    const tripId = this.simTripIds.get(bus.id)!;

    this.anomalyModes.set(busId, mode);
    this.dwellTicks.delete(busId);

    if (mode === 'disconnected') {
      // Đóng băng thiết bị GPS & phát gói đánh dấu mất kết nối cách đây 45s để cảnh báo hiện tức thời
      const staleTs = Date.now() - 45_000;
      trackingStore.updateBusTelemetry(bus.id, {
        status: 'delayed',
        speedKmh: 0,
        lastUpdatedAt: new Date(staleTs).toISOString(),
      });
      void liveGpsService.publishLiveGps(
        {
          busId: busCode,
          tripId,
          lat: bus.currentLat,
          lng: bus.currentLng,
          speedKmh: 0,
          heading: bus.heading,
          accuracy: 25,
          status: 'offline',
          updatedAt: staleTs,
        },
        false
      );

      this.pushTelemetryLog({
        id: `pkt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        busId: bus.id,
        busCode,
        plateNumber: bus.plateNumber,
        lat: bus.currentLat,
        lng: bus.currentLng,
        speedKmh: 0,
        heading: bus.heading,
        timestamp: staleTs,
        mode: 'disconnected',
        serverOk: false,
        httpStatus: 0,
        serverLatencyMs: null,
        deviationMeters: null,
        isOffRoute: false,
        note: 'Giả lập mất sóng 4G/GPS — Thiết bị ngừng truyền gói về server',
      });
      return;
    }

    // Chế độ 'off_route' hoặc quay về 'normal': tính ngay tọa độ mới & gửi gói lên server tức thì
    const { point: basePoint, heading } =
      waypoints.length >= 2
        ? interpolateAlongPolyline(waypoints, bus.routeProgress)
        : {
            point: { lat: bus.currentLat, lng: bus.currentLng },
            heading: bus.heading || 90,
          };

    const targetPoint =
      mode === 'off_route'
        ? computeOffRoutePoint(basePoint, heading, 380)
        : basePoint;

    const lat = Number(targetPoint.lat.toFixed(6));
    const lng = Number(targetPoint.lng.toFixed(6));
    const speedKmh =
      mode === 'overspeed'
        ? 74.5
        : mode === 'unexpected_stop'
          ? 0
          : mode === 'off_route'
            ? 31.5
            : Math.max(24, bus.speedKmh || 28);
    const roundedHeading = Math.round(heading);
    const nowTs = Date.now();

    trackingStore.updateBusTelemetry(bus.id, {
      status:
        mode === 'off_route' || mode === 'unexpected_stop' || mode === 'overspeed'
          ? 'delayed'
          : 'running',
      tripStatus: 'in_progress',
      currentLat: lat,
      currentLng: lng,
      heading: roundedHeading,
      speedKmh: Math.round(speedKmh),
      lastUpdatedAt: new Date(nowTs).toISOString(),
    });

    void liveGpsService.publishLiveGps(
      {
        busId: busCode,
        tripId,
        lat,
        lng,
        speedKmh,
        heading: roundedHeading,
        accuracy: 9,
        status: 'running',
        updatedAt: nowTs,
      },
      true
    );

    const localEval = evaluateRouteDeviation(
      { lat, lng },
      route,
      stops
    );

    void this.dispatchToServerAndLog({
      busId: bus.id,
      busCode,
      plateNumber: bus.plateNumber,
      tripId,
      lat,
      lng,
      speedKmh,
      heading: roundedHeading,
      accuracy: 9,
      status: 'running',
      timestamp: nowTs,
      mode,
      routeWaypoints: waypoints,
      alternativePaths: route?.alternativePaths?.map((a) => ({
        id: a.id,
        waypoints: a.waypoints,
      })),
      fallbackDeviationMeters: localEval.deviationMeters,
      fallbackIsOffRoute: localEval.isOffRoute,
    });

    if (
      (mode === 'off_route' || mode === 'overspeed' || mode === 'unexpected_stop') &&
      !this.running &&
      options?.autoStartIfIdle
    ) {
      this.start(busId);
      return;
    }

    this.notify();
  }

  private async dispatchToServerAndLog(params: {
    busId: string;
    busCode: string;
    plateNumber: string;
    tripId: string;
    lat: number;
    lng: number;
    speedKmh: number;
    heading: number;
    accuracy: number;
    status: 'running' | 'stopped' | 'completed' | 'offline';
    timestamp: number;
    mode: BusSimAnomalyMode;
    routeWaypoints: GeoPoint[];
    alternativePaths?: Array<{ id?: string; waypoints: GeoPoint[] }>;
    fallbackDeviationMeters: number;
    fallbackIsOffRoute: boolean;
  }) {
    const res = await postTelemetryToServer({
      busId: params.busId,
      busCode: params.busCode,
      plateNumber: params.plateNumber,
      tripId: params.tripId,
      lat: params.lat,
      lng: params.lng,
      speedKmh: params.speedKmh,
      heading: params.heading,
      accuracy: params.accuracy,
      status: params.status,
      timestamp: params.timestamp,
      routeWaypoints: params.routeWaypoints,
      alternativePaths: params.alternativePaths,
    });

    const evalData = res.data?.evaluation;
    this.pushTelemetryLog({
      id: `pkt-${params.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
      busId: params.busId,
      busCode: params.busCode,
      plateNumber: params.plateNumber,
      lat: params.lat,
      lng: params.lng,
      speedKmh: params.speedKmh,
      heading: params.heading,
      timestamp: params.timestamp,
      mode: params.mode,
      serverOk: res.ok,
      httpStatus: res.httpStatus,
      serverLatencyMs: res.latencyMs,
      deviationMeters:
        evalData?.deviationMeters ?? params.fallbackDeviationMeters,
      isOffRoute: evalData?.isOffRoute ?? params.fallbackIsOffRoute,
      note:
        evalData?.isOffRoute
          ? `Server phát hiện lệch tuyến +${evalData.deviationMeters}m`
          : undefined,
    });
  }

  private tick(forceServerPush = false) {
    this.tickCounter += 1;
    const snap = trackingStore.getSnapshot();
    const activeBuses = snap.buses.filter((bus) => {
      if (!bus.routeId || bus.status === 'maintenance') return false;
      if (this.targetBusId && bus.id !== this.targetBusId) return false;
      return bus.tripStatus === 'in_progress';
    });

    if (activeBuses.length === 0) {
      return;
    }

    for (let idx = 0; idx < activeBuses.length; idx++) {
      const bus = activeBuses[idx];
      const mode = this.anomalyModes.get(bus.id) ?? 'normal';

      // Xe đang ở kịch bản "Mất kết nối": ngừng gửi mọi gói GPS mới
      if (mode === 'disconnected') {
        continue;
      }

      // Xe đang ở kịch bản "Dừng bất chợt giữa đường": giữ nguyên tọa độ, tốc độ 0 km/h nhưng vẫn phát nhịp GPS trực tuyến
      if (mode === 'unexpected_stop') {
        const nowTs = Date.now();
        const stopBusCode = toLiveBusCode(bus.id);
        const stopTripId =
          this.simTripIds.get(bus.id) ??
          (() => {
            const id = generateTripId(bus.id);
            this.simTripIds.set(bus.id, id);
            return id;
          })();
        trackingStore.updateBusTelemetry(bus.id, {
          status: 'delayed',
          tripStatus: 'in_progress',
          speedKmh: 0,
          lastUpdatedAt: new Date(nowTs).toISOString(),
        });
        void liveGpsService.publishLiveGps(
          {
            busId: stopBusCode,
            tripId: stopTripId,
            lat: bus.currentLat,
            lng: bus.currentLng,
            speedKmh: 0,
            heading: bus.heading,
            accuracy: 8,
            status: 'running',
            updatedAt: nowTs,
          },
          true
        );
        continue;
      }

      const route = snap.routes.find((r) => r.id === bus.routeId) ?? null;
      const stops = snap.stops
        .filter((s) => s.routeId === bus.routeId)
        .sort((a, b) => a.orderIndex - b.orderIndex);

      const waypoints =
        route && route.waypoints.length >= 2
          ? route.waypoints
          : stops.map((s) => ({ lat: s.lat, lng: s.lng }));

      if (waypoints.length < 2) continue;

      const tripId =
        this.simTripIds.get(bus.id) ??
        (() => {
          const id = generateTripId(bus.id);
          this.simTripIds.set(bus.id, id);
          return id;
        })();

      // Dừng ngắn tại trạm để mô phỏng đón học sinh (chỉ khi đang chạy bình thường)
      const remainingDwell = this.dwellTicks.get(bus.id) ?? 0;
      if (remainingDwell > 0 && mode === 'normal') {
        this.dwellTicks.set(bus.id, remainingDwell - 1);
        const nowTs = Date.now();
        trackingStore.updateBusTelemetry(bus.id, {
          speedKmh: 0,
        });
        void liveGpsService.publishLiveGps(
          {
            busId: toLiveBusCode(bus.id),
            tripId,
            lat: bus.currentLat,
            lng: bus.currentLng,
            speedKmh: 0,
            heading: bus.heading,
            accuracy: 8,
            status: 'stopped',
            updatedAt: nowTs,
          },
          false
        );
        continue;
      }

      const totalLenKm = Math.max(0.5, getPolylineLengthKm(waypoints));
      const baseSpeedKmh =
        mode === 'overspeed'
          ? 72 + Math.random() * 8
          : bus.status === 'delayed' && mode === 'normal'
            ? 16 + Math.random() * 6
            : 26 + Math.random() * 12;

      const distStepKm = (baseSpeedKmh / 3600) * this.speed * 3.8;
      let nextProgress = bus.routeProgress + distStepKm / totalLenKm;

      if (nextProgress >= 1) {
        // Tự động lưu bản ghi hành trình vừa hoàn thành vào Lịch sử chuyến đi
        const finishedBusCode = toLiveBusCode(bus.id);
        const finishedTrail = liveGpsService.getLocalTrail(
          finishedBusCode,
          tripId
        );
        if (finishedTrail.length >= 2) {
          const completedRecord = buildCompletedTripRecord({
            bus: { ...bus, routeProgress: 1 },
            route,
            stops,
            students: snap.students,
            trailPoints: finishedTrail,
            source: 'simulated',
            tripId,
            endedAt: Date.now(),
          });
          void tripHistoryService.saveTrip(completedRecord);
        }

        nextProgress = 0;
        this.dwellTicks.set(bus.id, 2);
        this.simTripIds.set(bus.id, generateTripId(bus.id));
      }

      const { point: routePoint, heading } = interpolateAlongPolyline(
        waypoints,
        nextProgress
      );
      const nextStopIdx = computeCurrentStopIndex(
        waypoints,
        stops,
        nextProgress
      );

      if (
        mode === 'normal' &&
        nextStopIdx !== bus.currentStopIndex &&
        nextProgress > 0.05
      ) {
        this.dwellTicks.set(bus.id, 2);
      }

      // Nếu đang ở kịch bản "Lệch tuyến", dịch chuyển xe lệch ~380m ra khỏi hành lang tuyến
      const emittedPoint =
        mode === 'off_route'
          ? computeOffRoutePoint(routePoint, heading, 380)
          : routePoint;

      const lat = Number(emittedPoint.lat.toFixed(6));
      const lng = Number(emittedPoint.lng.toFixed(6));
      const roundedHeading = Math.round(heading);
      const roundedSpeed = Number(baseSpeedKmh.toFixed(1));
      const accuracy = Math.round(6 + Math.random() * 7);
      const nowTs = Date.now();
      const busCode = toLiveBusCode(bus.id);
      const activeTripId = this.simTripIds.get(bus.id) ?? tripId;

      trackingStore.updateBusTelemetry(bus.id, {
        currentLat: lat,
        currentLng: lng,
        heading: roundedHeading,
        speedKmh: Math.round(roundedSpeed),
        routeProgress: Number(nextProgress.toFixed(4)),
        currentStopIndex: nextStopIdx,
        status: mode === 'off_route' ? 'delayed' : 'running',
        lastUpdatedAt: new Date(nowTs).toISOString(),
      });

      // 1. Đồng bộ realtime lên Firebase RTDB / LiveGpsService (buses/{busId}/live & history)
      void liveGpsService.publishLiveGps(
        {
          busId: busCode,
          tripId: activeTripId,
          lat,
          lng,
          speedKmh: roundedSpeed,
          heading: roundedHeading,
          accuracy,
          status: 'running',
          updatedAt: nowTs,
        },
        true
      );

      // 2. Truyền gói tin (vị trí + thời gian) qua HTTP POST về Server (/api/gps/telemetry)
      const shouldPushServer =
        forceServerPush ||
        mode === 'off_route' ||
        this.targetBusId !== null ||
        (this.tickCounter + idx) % 2 === 0;

      if (shouldPushServer) {
        const localEval = evaluateRouteDeviation({ lat, lng }, route, stops);
        void this.dispatchToServerAndLog({
          busId: bus.id,
          busCode,
          plateNumber: bus.plateNumber,
          tripId: activeTripId,
          lat,
          lng,
          speedKmh: roundedSpeed,
          heading: roundedHeading,
          accuracy,
          status: 'running',
          timestamp: nowTs,
          mode,
          routeWaypoints: waypoints,
          alternativePaths: route?.alternativePaths?.map((a) => ({
            id: a.id,
            waypoints: a.waypoints,
          })),
          fallbackDeviationMeters: localEval.deviationMeters,
          fallbackIsOffRoute: localEval.isOffRoute,
        });
      }
    }
  }
}

export const gpsSimulator = new GpsSimulator();
