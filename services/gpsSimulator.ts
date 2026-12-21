import {
  computeCurrentStopIndex,
  getPolylineLengthKm,
  interpolateAlongPolyline,
} from './geoService';
import { trackingStore } from './trackingStore';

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
      targetBusId ? b.id === targetBusId : b.routeId !== null && b.status !== 'maintenance'
    );

    for (const bus of busesToActivate) {
      if (bus.tripStatus !== 'in_progress') {
        const route = snap.routes.find((r) => r.id === bus.routeId);
        const startPt = route?.waypoints[0];
        trackingStore.updateBusTelemetry(bus.id, {
          status: 'running',
          tripStatus: 'in_progress',
          routeProgress: bus.tripStatus === 'completed' ? 0 : bus.routeProgress,
          currentStopIndex: bus.tripStatus === 'completed' ? 0 : bus.currentStopIndex,
          currentLat:
            bus.tripStatus === 'completed' && startPt ? startPt.lat : bus.currentLat,
          currentLng:
            bus.tripStatus === 'completed' && startPt ? startPt.lng : bus.currentLng,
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

      // Dừng ngắn tại trạm để mô phỏng đón học sinh
      const remainingDwell = this.dwellTicks.get(bus.id) ?? 0;
      if (remainingDwell > 0) {
        this.dwellTicks.set(bus.id, remainingDwell - 1);
        trackingStore.updateBusTelemetry(bus.id, {
          speedKmh: 0,
        });
        continue;
      }

      const totalLenKm = Math.max(0.5, getPolylineLengthKm(waypoints));
      // Tốc độ mô phỏng thực tế 24 - 38 km/h nhân hệ số tốc độ demo
      const baseSpeedKmh =
        bus.status === 'delayed'
          ? 16 + Math.random() * 6
          : 26 + Math.random() * 12;

      // Quãng đường di chuyển trong 1 giây (km) * hệ số tốc độ * 3.2 để demo rõ nét trên bản đồ
      const distStepKm = (baseSpeedKmh / 3600) * this.speed * 3.8;
      let nextProgress = bus.routeProgress + distStepKm / totalLenKm;

      if (nextProgress >= 1) {
        // Vòng lại đầu tuyến sau 2 giây dừng ở trường để người xem demo có thể quan sát liên tục
        nextProgress = 0;
        this.dwellTicks.set(bus.id, 2);
      }

      const { point, heading } = interpolateAlongPolyline(waypoints, nextProgress);
      const nextStopIdx = computeCurrentStopIndex(waypoints, stops, nextProgress);

      // Khi vừa chạm trạm mới, cho xe dừng 2 nhịp đón học sinh
      if (nextStopIdx !== bus.currentStopIndex && nextProgress > 0.05) {
        this.dwellTicks.set(bus.id, 2);
      }

      trackingStore.updateBusTelemetry(bus.id, {
        currentLat: Number(point.lat.toFixed(6)),
        currentLng: Number(point.lng.toFixed(6)),
        heading: Math.round(heading),
        speedKmh: Math.round(baseSpeedKmh),
        routeProgress: Number(nextProgress.toFixed(4)),
        currentStopIndex: nextStopIdx,
      });
    }
  }
}

export const gpsSimulator = new GpsSimulator();
