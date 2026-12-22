'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  buildCompletedTripRecord,
  gpsSimulator,
  liveGpsService,
  SimulationSpeed,
  toLiveBusCode,
  trackingStore,
  tripHistoryService,
} from '@/services';
import {
  AttendanceStatus,
  BackendMode,
  BusFormInput,
  CompletedTripRecord,
  GpsTrailPoint,
  IncidentFormInput,
  RouteFormInput,
  StopFormInput,
  StudentFormInput,
  ToastMessage,
  TrackingSnapshot,
  TripRecordSource,
} from '@/types';
import { generateId } from '@/lib/utils';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface TrackingContextValue {
  snapshot: TrackingSnapshot;
  backendMode: BackendMode;
  ready: boolean;
  // GPS Simulator
  simRunning: boolean;
  simSpeed: SimulationSpeed;
  simTargetBusId: string | null;
  startSimulation: (busId?: string | null) => void;
  stopSimulation: () => void;
  toggleSimulation: (busId?: string | null) => void;
  setSimSpeed: (speed: SimulationSpeed) => void;
  // CRUD & Actions
  createBus: (input: BusFormInput) => Promise<void>;
  updateBus: (id: string, input: BusFormInput) => Promise<void>;
  deleteBus: (id: string) => Promise<void>;
  createRoute: (input: RouteFormInput) => Promise<void>;
  updateRoute: (id: string, input: RouteFormInput) => Promise<void>;
  deleteRoute: (id: string) => Promise<void>;
  createStop: (input: StopFormInput) => Promise<void>;
  updateStop: (id: string, input: StopFormInput) => Promise<void>;
  deleteStop: (id: string) => Promise<void>;
  createStudent: (input: StudentFormInput) => Promise<void>;
  updateStudent: (id: string, input: StudentFormInput) => Promise<void>;
  deleteStudent: (id: string) => Promise<void>;
  startTrip: (busId: string) => Promise<void>;
  endTrip: (
    busId: string,
    options?: {
      tripId?: string;
      trailPoints?: GpsTrailPoint[];
      source?: TripRecordSource;
    }
  ) => Promise<void>;
  // Lịch sử chuyến đi (Trip History & Replay)
  tripRecords: CompletedTripRecord[];
  saveTripSnapshot: (params: {
    busId: string;
    tripId?: string;
    trailPoints?: GpsTrailPoint[];
    source?: TripRecordSource;
  }) => Promise<CompletedTripRecord | null>;
  deleteTripRecord: (tripId: string) => Promise<void>;
  markAttendance: (params: {
    studentId: string;
    busId: string;
    status: AttendanceStatus;
    recordedBy: string;
    note?: string;
  }) => Promise<void>;
  reportIncident: (input: IncidentFormInput) => Promise<void>;
  resolveIncident: (id: string) => Promise<void>;
  updateBusGps: (busId: string, lat: number, lng: number, speedKmh?: number) => void;
  resetDemoData: () => Promise<void>;
  // Toasts
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  // PWA
  canInstallPwa: boolean;
  isStandalonePwa: boolean;
  installPwa: () => Promise<void>;
  isOnline: boolean;
}

const TrackingContext = createContext<TrackingContextValue | null>(null);

export function TrackingProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<TrackingSnapshot>(() =>
    trackingStore.getSnapshot()
  );
  const [backendMode, setBackendMode] = useState<BackendMode>(() =>
    trackingStore.getMode()
  );
  const [ready, setReady] = useState(false);

  const [simState, setSimState] = useState(() => gpsSimulator.getState());
  const [tripRecords, setTripRecords] = useState<CompletedTripRecord[]>(() =>
    tripHistoryService.getTrips()
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState(false);
  const [isOnline, setIsOnline] = useState(true);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = generateId('toast');
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  useEffect(() => {
    const unsubStore = trackingStore.subscribe((next) => {
      setSnapshot(next);
      setBackendMode(trackingStore.getMode());
    });
    const unsubSim = gpsSimulator.subscribe((next) => {
      setSimState(next);
    });
    const unsubTrips = tripHistoryService.subscribe((next) => {
      setTripRecords(next);
    });

    if (typeof window !== 'undefined') {
      const navStandalone =
        (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true;
      const mqStandalone = window.matchMedia?.(
        '(display-mode: standalone)'
      ).matches;
      setIsStandalonePwa(Boolean(navStandalone || mqStandalone));
    }

    void trackingStore.init().then(() => {
      setSnapshot(trackingStore.getSnapshot());
      setBackendMode(trackingStore.getMode());
      setReady(true);
    });

    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const handleOnline = () => {
      setIsOnline(true);
      pushToast({
        type: 'success',
        title: 'Đã kết nối mạng trở lại',
        description: 'Dữ liệu giám sát đang tiếp tục đồng bộ.',
      });
    };
    const handleOffline = () => {
      setIsOnline(false);
      pushToast({
        type: 'warning',
        title: 'Đang hoạt động ngoại tuyến (Offline PWA)',
        description: 'Một số bản đồ đã lưu đệm vẫn có thể xem bình thường.',
      });
    };
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsStandalonePwa(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      unsubStore();
      unsubSim();
      unsubTrips();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [pushToast]);

  const startSimulation = useCallback(
    (busId: string | null = null) => {
      gpsSimulator.start(busId);
      pushToast({
        type: 'info',
        title: 'Đã bật mô phỏng GPS trực tiếp',
        description: busId
          ? 'Xe buýt được chọn đang di chuyển dọc theo tuyến đường.'
          : 'Tất cả xe buýt đang di chuyển trực tiếp trên bản đồ OpenStreetMap.',
      });
    },
    [pushToast]
  );

  const stopSimulation = useCallback(() => {
    gpsSimulator.stop();
    pushToast({
      type: 'info',
      title: 'Đã tạm dừng mô phỏng GPS',
    });
  }, [pushToast]);

  const toggleSimulation = useCallback(
    (busId: string | null = null) => {
      if (gpsSimulator.getState().running && gpsSimulator.getState().targetBusId === busId) {
        stopSimulation();
      } else {
        startSimulation(busId);
      }
    },
    [startSimulation, stopSimulation]
  );

  const setSimSpeed = useCallback((speed: SimulationSpeed) => {
    gpsSimulator.setSpeed(speed);
  }, []);

  const installPwa = useCallback(async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      pushToast({
        type: 'success',
        title: 'Cài đặt ứng dụng thành công',
        description: 'Bạn có thể mở Sao Mai Bus từ màn hình chính.',
      });
    }
    setDeferredPrompt(null);
  }, [deferredPrompt, pushToast]);

  const value = useMemo<TrackingContextValue>(
    () => ({
      snapshot,
      backendMode,
      ready,
      simRunning: simState.running,
      simSpeed: simState.speed,
      simTargetBusId: simState.targetBusId,
      startSimulation,
      stopSimulation,
      toggleSimulation,
      setSimSpeed,
      createBus: async (input) => {
        await trackingStore.createBus(input);
        pushToast({
          type: 'success',
          title: 'Thêm xe buýt thành công',
          description: `Xe ${input.plateNumber.toUpperCase()} đã được lưu vào hệ thống.`,
        });
      },
      updateBus: async (id, input) => {
        await trackingStore.updateBus(id, input);
        pushToast({
          type: 'success',
          title: 'Cập nhật xe buýt thành công',
          description: `Đã lưu thông tin xe ${input.plateNumber.toUpperCase()}.`,
        });
      },
      deleteBus: async (id) => {
        await trackingStore.deleteBus(id);
        pushToast({
          type: 'success',
          title: 'Đã xóa xe buýt khỏi danh sách',
        });
      },
      createRoute: async (input) => {
        await trackingStore.createRoute(input);
        pushToast({
          type: 'success',
          title: 'Tạo tuyến đường thành công',
          description: `Tuyến ${input.name} đã sẵn sàng thêm trạm dừng.`,
        });
      },
      updateRoute: async (id, input) => {
        await trackingStore.updateRoute(id, input);
        pushToast({
          type: 'success',
          title: 'Cập nhật tuyến đường thành công',
        });
      },
      deleteRoute: async (id) => {
        await trackingStore.deleteRoute(id);
        pushToast({
          type: 'success',
          title: 'Đã xóa tuyến đường và các trạm liên quan',
        });
      },
      createStop: async (input) => {
        await trackingStore.createStop(input);
        pushToast({
          type: 'success',
          title: 'Thêm trạm dừng thành công',
          description: `Trạm "${input.name}" đã được cập nhật lên tuyến.`,
        });
      },
      updateStop: async (id, input) => {
        await trackingStore.updateStop(id, input);
        pushToast({
          type: 'success',
          title: 'Cập nhật trạm dừng thành công',
        });
      },
      deleteStop: async (id) => {
        await trackingStore.deleteStop(id);
        pushToast({
          type: 'success',
          title: 'Đã xóa trạm dừng',
        });
      },
      createStudent: async (input) => {
        await trackingStore.createStudent(input);
        pushToast({
          type: 'success',
          title: 'Thêm học sinh thành công',
          description: `Học sinh ${input.fullName} (${input.grade}) đã được phân tuyến.`,
        });
      },
      updateStudent: async (id, input) => {
        await trackingStore.updateStudent(id, input);
        pushToast({
          type: 'success',
          title: 'Cập nhật hồ sơ học sinh thành công',
        });
      },
      deleteStudent: async (id) => {
        await trackingStore.deleteStudent(id);
        pushToast({
          type: 'success',
          title: 'Đã xóa học sinh khỏi danh sách',
        });
      },
      startTrip: async (busId) => {
        const bus = await trackingStore.startTrip(busId);
        if (bus) {
          pushToast({
            type: 'success',
            title: `Đã bắt đầu chuyến xe ${bus.plateNumber}`,
            description: 'Phụ huynh và quản trị viên có thể theo dõi vị trí trực tiếp.',
          });
        }
      },
      endTrip: async (busId, options) => {
        const currentSnap = trackingStore.getSnapshot();
        const busBefore = currentSnap.buses.find((b) => b.id === busId);
        const busCode = toLiveBusCode(busId);
        const livePayload = liveGpsService.getLocalLive(busCode);
        const resolvedTripId = options?.tripId || livePayload?.tripId || undefined;
        const resolvedTrail =
          options?.trailPoints && options.trailPoints.length >= 2
            ? options.trailPoints
            : resolvedTripId
              ? liveGpsService.getLocalTrail(busCode, resolvedTripId)
              : [];

        const sim = gpsSimulator.getState();
        const wasSimulating =
          sim.running && (sim.targetBusId === busId || sim.targetBusId === null);
        if (wasSimulating) {
          gpsSimulator.stop();
        }

        const bus = await trackingStore.endTrip(busId);
        if (bus) {
          const latestSnap = trackingStore.getSnapshot();
          const route =
            latestSnap.routes.find((r) => r.id === bus.routeId) ?? null;
          const stops = latestSnap.stops.filter((s) => s.routeId === bus.routeId);
          const record = buildCompletedTripRecord({
            bus: busBefore ?? bus,
            route,
            stops,
            students: latestSnap.students,
            trailPoints: resolvedTrail,
            source: options?.source ?? (wasSimulating ? 'simulated' : 'real_gps'),
            tripId: resolvedTripId,
            endedAt: Date.now(),
          });
          await tripHistoryService.saveTrip(record);

          pushToast({
            type: 'success',
            title: `Đã kết thúc & lưu hành trình xe ${bus.plateNumber}`,
            description: `Đã lưu ${record.totalDistanceKm} km (TB ${record.avgSpeedKmh} km/h). Xem lại tại Lịch sử chuyến đi.`,
          });
        }
      },
      tripRecords,
      saveTripSnapshot: async ({ busId, tripId, trailPoints, source }) => {
        const snap = trackingStore.getSnapshot();
        const bus = snap.buses.find((b) => b.id === busId);
        if (!bus) return null;
        const busCode = toLiveBusCode(bus.id);
        const live = liveGpsService.getLocalLive(busCode);
        const resolvedTripId = tripId || live?.tripId;
        const resolvedTrail =
          trailPoints && trailPoints.length >= 2
            ? trailPoints
            : resolvedTripId
              ? liveGpsService.getLocalTrail(busCode, resolvedTripId)
              : [];
        const route = snap.routes.find((r) => r.id === bus.routeId) ?? null;
        const stops = snap.stops.filter((s) => s.routeId === bus.routeId);
        const record = buildCompletedTripRecord({
          bus,
          route,
          stops,
          students: snap.students,
          trailPoints: resolvedTrail,
          source: source ?? (gpsSimulator.getState().running ? 'simulated' : 'real_gps'),
          tripId: resolvedTripId ? `${resolvedTripId}-snap` : undefined,
          endedAt: Date.now(),
        });
        await tripHistoryService.saveTrip(record);
        pushToast({
          type: 'success',
          title: `Đã lưu lịch sử hành trình ${bus.plateNumber}`,
          description: `${record.totalDistanceKm} km • Tốc độ TB ${record.avgSpeedKmh} km/h • ${record.pointsCount} điểm GPS.`,
        });
        return record;
      },
      deleteTripRecord: async (tripId) => {
        await tripHistoryService.deleteTrip(tripId);
        pushToast({
          type: 'info',
          title: 'Đã xóa bản ghi chuyến đi khỏi lịch sử',
        });
      },
      markAttendance: async (params) => {
        const { log, error } = await trackingStore.markStudentAttendance(params);
        if (error || !log) {
          pushToast({
            type: 'error',
            title: 'Không thể chuyển trạng thái điểm danh',
            description: error ?? 'Vui lòng kiểm tra đúng quy trình lên/xuống xe.',
          });
          return;
        }
        const statusLabels: Record<AttendanceStatus, string> = {
          waiting: 'Chờ đón',
          boarded: 'Đã lên xe',
          dropped_off: 'Đã xuống xe',
          absent: 'Vắng mặt',
        };
        pushToast({
          type: 'success',
          title: `Điểm danh: ${log.studentName}`,
          description: `Trạng thái mới: ${statusLabels[params.status]} (${log.stopName}).`,
        });
      },
      reportIncident: async (input) => {
        const alert = await trackingStore.reportIncident(input);
        if (alert) {
          pushToast({
            type: 'warning',
            title: 'Đã gửi cảnh báo sự cố thành công',
            description: 'Thông báo đã chuyển tức thời đến Quản trị viên và Phụ huynh trên tuyến.',
          });
        }
      },
      resolveIncident: async (id) => {
        await trackingStore.resolveIncident(id);
        pushToast({
          type: 'success',
          title: 'Đã đánh dấu sự cố là đã xử lý',
        });
      },
      updateBusGps: (busId, lat, lng, speedKmh = 25) => {
        trackingStore.updateBusTelemetry(busId, {
          currentLat: lat,
          currentLng: lng,
          speedKmh,
          status: 'running',
          tripStatus: 'in_progress',
        });
      },
      resetDemoData: async () => {
        gpsSimulator.stop();
        await trackingStore.resetDemoData();
        pushToast({
          type: 'info',
          title: 'Đã khôi phục dữ liệu mẫu ban đầu',
          description: 'Toàn bộ tuyến xe, học sinh và trạng thái đã được đặt lại.',
        });
      },
      toasts,
      pushToast,
      dismissToast,
      canInstallPwa: Boolean(deferredPrompt),
      isStandalonePwa,
      installPwa,
      isOnline,
    }),
    [
      snapshot,
      backendMode,
      ready,
      simState,
      tripRecords,
      startSimulation,
      stopSimulation,
      toggleSimulation,
      setSimSpeed,
      toasts,
      pushToast,
      dismissToast,
      deferredPrompt,
      isStandalonePwa,
      installPwa,
      isOnline,
    ]
  );

  return (
    <TrackingContext.Provider value={value}>
      {children}
    </TrackingContext.Provider>
  );
}

export function useTrackingContext(): TrackingContextValue {
  const ctx = useContext(TrackingContext);
  if (!ctx) {
    throw new Error('useTrackingContext phải được dùng bên trong TrackingProvider');
  }
  return ctx;
}
