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
import { trackingStore } from './trackingStore';
import {
  buildCompletedTripRecord,
  tripHistoryService,
} from './tripHistoryService';

export type SimulationSpeed = 1 | 2 | 5;

type SimListener = (state: {
  running: boolean;
  speed: SimulationSpeed;
  targetBusId: string | null;
}) => void;

class GpsSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private speed: SimulationSpeed = 2;
  private targetBusId: string | null = null;
  private listeners = new Set<SimListener>();
  private dwellTicks = new Map<string, number>();
  private simTripIds = new Map<string, string>();

  public getState() {
    return {
      running: this.running,
      speed: this.speed,
      targetBusId: this.targetBusId,
    };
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

    this.timer = setInterval(() => {
      this.tick();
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

  public toggle(targetBusId: string | null = null) {
    if (this.running && this.targetBusId === targetBusId) {
      this.stop();
    } else {
      this.start(targetBusId);
    }
  }

  private tick() {
    const snap = trackingStore.getSnapshot();
    const activeBuses = snap.buses.filter((bus) => {
      if (!bus.routeId || bus.status === 'maintenance') return false;
      if (this.targetBusId && bus.id !== this.targetBusId) return false;
      return bus.tripStatus === 'in_progress';
    });

    if (activeBuses.length === 0) {
      return;
    }

    for (const bus of activeBuses) {
      const route = snap.routes.find((r) => r.id === bus.routeId);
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

      // Dừng ngắn tại trạm để mô phỏng đón học sinh
      const remainingDwell = this.dwellTicks.get(bus.id) ?? 0;
      if (remainingDwell > 0) {
        this.dwellTicks.set(bus.id, remainingDwell - 1);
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
            updatedAt: Date.now(),
          },
          false
        );
        continue;
      }

      const totalLenKm = Math.max(0.5, getPolylineLengthKm(waypoints));
      const baseSpeedKmh =
        bus.status === 'delayed'
          ? 16 + Math.random() * 6
          : 26 + Math.random() * 12;

      const distStepKm = (baseSpeedKmh / 3600) * this.speed * 3.8;
      let nextProgress = bus.routeProgress + distStepKm / totalLenKm;

      if (nextProgress >= 1) {
        // Tự động lưu bản ghi hành trình vừa hoàn thành vào Lịch sử chuyến đi
        const finishedBusCode = toLiveBusCode(bus.id);
        const finishedTrail = liveGpsService.getLocalTrail(finishedBusCode, tripId);
        if (finishedTrail.length >= 2) {
          const completedRecord = buildCompletedTripRecord({
            bus: { ...bus, routeProgress: 1 },
            route: route ?? null,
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
        // Khởi tạo tripId mới cho vòng lặp mới để vệt đường sạch đẹp
        this.simTripIds.set(bus.id, generateTripId(bus.id));
      }

      const { point, heading } = interpolateAlongPolyline(
        waypoints,
        nextProgress
      );
      const nextStopIdx = computeCurrentStopIndex(
        waypoints,
        stops,
        nextProgress
      );

      if (nextStopIdx !== bus.currentStopIndex && nextProgress > 0.05) {
        this.dwellTicks.set(bus.id, 2);
      }

      const lat = Number(point.lat.toFixed(6));
      const lng = Number(point.lng.toFixed(6));
      const roundedHeading = Math.round(heading);
      const roundedSpeed = Number(baseSpeedKmh.toFixed(1));

      trackingStore.updateBusTelemetry(bus.id, {
        currentLat: lat,
        currentLng: lng,
        heading: roundedHeading,
        speedKmh: Math.round(roundedSpeed),
        routeProgress: Number(nextProgress.toFixed(4)),
        currentStopIndex: nextStopIdx,
      });

      // Đồng bộ đồng thời vào Firebase RTDB / LiveGpsService (buses/{busId}/live & history)
      void liveGpsService.publishLiveGps(
        {
          busId: toLiveBusCode(bus.id),
          tripId: this.simTripIds.get(bus.id) ?? tripId,
          lat,
          lng,
          speedKmh: roundedSpeed,
          heading: roundedHeading,
          accuracy: Math.round(6 + Math.random() * 7),
          status: 'running',
          updatedAt: Date.now(),
        },
        true
      );
    }
  }
}

export const gpsSimulator = new GpsSimulator();
