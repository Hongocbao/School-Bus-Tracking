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
  accountService,
  buildCompletedTripRecord,
  gpsSimulator,
  liveGpsService,
  mergeTrailPoints,
  SimulationSpeed,
  supportService,
  toLiveBusCode,
  trackingStore,
  tripHistoryService,
} from '@/services';
import {
  AccountApprovalStatus,
  AttendanceStatus,
  BackendMode,
  Bus,
  BusFormInput,
  BusRoute,
  BusSimAnomalyMode,
  CompletedTripRecord,
  GeoPoint,
  GpsTrailPoint,
  IncidentFormInput,
  RegisteredAccount,
  RouteAlternativePath,
  RouteFormInput,
  Stop,
  StopFormInput,
  StudentFormInput,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  SupportTicketTarget,
  TelemetryPacketLog,
  ToastMessage,
  TrackingSnapshot,
  TripRecordSource,
  UserRole,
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
  busSimModes: Record<string, BusSimAnomalyMode>;
  telemetryLogs: TelemetryPacketLog[];
  startSimulation: (busId?: string | null) => void;
  stopSimulation: () => void;
  toggleSimulation: (busId?: string | null) => void;
  setSimSpeed: (speed: SimulationSpeed) => void;
  setBusSimMode: (
    busId: string,
    mode: BusSimAnomalyMode,
    options?: { autoStartIfIdle?: boolean }
  ) => void;
  clearTelemetryLogs: () => void;
  // CRUD & Actions
  createBus: (input: BusFormInput) => Promise<Bus>;
  updateBus: (id: string, input: BusFormInput) => Promise<void>;
  deleteBus: (id: string) => Promise<void>;
  createRoute: (
    input: RouteFormInput,
    options?: {
      initialStops?: Omit<StopFormInput, 'routeId'>[];
      waypoints?: GeoPoint[];
      alternativePaths?: RouteAlternativePath[];
    }
  ) => Promise<BusRoute>;
  updateRoute: (id: string, input: RouteFormInput) => Promise<void>;
  updateRouteWaypoints: (
    routeId: string,
    waypoints: GeoPoint[],
    alternativePaths?: RouteAlternativePath[]
  ) => Promise<void>;
  deleteRoute: (id: string) => Promise<void>;
  createStop: (input: StopFormInput) => Promise<Stop>;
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
  stitchTripRecords: (tripIds: string[]) => Promise<CompletedTripRecord | null>;
  deleteTripRecord: (tripId: string) => Promise<void>;
  // Đăng ký & Phê duyệt tài khoản (Phụ huynh / Tài xế -> Admin)
  registeredAccounts: RegisteredAccount[];
  pendingAccountsCount: number;
  approveRegisteredAccount: (params: {
    accountId: string;
    reviewedBy: string;
    routeIdOverride?: string;
    stopIdOverride?: string;
    assignBusId?: string;
    createNewBus?: boolean;
    newBusRouteId?: string | null;
  }) => Promise<boolean>;
  rejectRegisteredAccount: (
    accountId: string,
    reason: string,
    reviewedBy: string
  ) => Promise<void>;
  setRegisteredAccountStatus: (
    accountId: string,
    status: AccountApprovalStatus,
    reviewedBy: string
  ) => Promise<void>;
  deleteRegisteredAccount: (accountId: string) => Promise<void>;
  // Liên hệ, Hỗ trợ & Tư vấn
  supportTickets: SupportTicket[];
  openSupportCount: number;
  createSupportTicket: (input: {
    senderRole: UserRole | 'guest';
    senderName: string;
    senderPhone: string;
    senderEmail?: string;
    target: SupportTicketTarget;
    busId?: string | null;
    busPlate?: string;
    studentId?: string;
    studentName?: string;
    category: SupportTicketCategory;
    subject: string;
    message: string;
  }) => Promise<SupportTicket>;
  replySupportTicket: (params: {
    ticketId: string;
    senderName: string;
    senderRole: UserRole | 'guest';
    message: string;
    nextStatus?: SupportTicketStatus;
  }) => Promise<void>;
  updateSupportTicketStatus: (
    ticketId: string,
    status: SupportTicketStatus
  ) => Promise<void>;
  deleteSupportTicket: (ticketId: string) => Promise<void>;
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
  const [registeredAccounts, setRegisteredAccounts] = useState<
    RegisteredAccount[]
  >(() => accountService.getAccounts());
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>(() =>
    supportService.getTickets()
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
    const unsubAccounts = accountService.subscribe((next) => {
      setRegisteredAccounts(next);
    });
    const unsubTickets = supportService.subscribe((next) => {
      setSupportTickets(next);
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
      unsubAccounts();
      unsubTickets();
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

  const setBusSimMode = useCallback(
    (
      busId: string,
      mode: BusSimAnomalyMode,
      options?: { autoStartIfIdle?: boolean }
    ) => {
      const targetBus = trackingStore
        .getSnapshot()
        .buses.find((b) => b.id === busId);
      gpsSimulator.setBusSimMode(busId, mode, options);
      if (mode === 'off_route') {
        pushToast({
          type: 'warning',
          title: `Đang mô phỏng LỆCH TUYẾN (${targetBus?.plateNumber ?? busId})`,
          description:
            'Thiết bị GPS giả lập đã gửi tọa độ lệch ~380m ra khỏi hành lang tuyến để kích hoạt cảnh báo server.',
        });
      } else if (mode === 'disconnected') {
        pushToast({
          type: 'error',
          title: `Đang mô phỏng MẤT KẾT NỐI (${targetBus?.plateNumber ?? busId})`,
          description:
            'Thiết bị GPS trên xe đã ngừng truyền gói tọa độ về server — cảnh báo mất kết nối đã kích hoạt.',
        });
      } else {
        pushToast({
          type: 'success',
          title: `Đã khôi phục chạy đúng tuyến (${targetBus?.plateNumber ?? busId})`,
          description:
            'Xe đã quay lại hành lang tuyến quy định và tiếp tục phát tín hiệu bình thường.',
        });
      }
    },
    [pushToast]
  );

  const clearTelemetryLogs = useCallback(() => {
    gpsSimulator.clearTelemetryLogs();
  }, []);

  const installPwa = useCallback(async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      pushToast({
        type: 'success',
        title: 'Cài đặt ứng dụng thành công',
        description: 'Bạn có thể mở School Bus từ màn hình chính.',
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
      busSimModes: simState.anomalyModes,
      telemetryLogs: simState.telemetryLogs,
      startSimulation,
      stopSimulation,
      toggleSimulation,
      setSimSpeed,
      setBusSimMode,
      clearTelemetryLogs,
      createBus: async (input) => {
        const created = await trackingStore.createBus(input);
        pushToast({
          type: 'success',
          title: 'Thêm xe buýt thành công',
          description: `Xe ${created.plateNumber} (${toLiveBusCode(created.id)}) đã được lưu vào hệ thống.`,
        });
        return created;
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
      createRoute: async (input, options) => {
        const created = await trackingStore.createRoute(input, options);
        const stopCount = options?.initialStops?.length ?? 1;
        pushToast({
          type: 'success',
          title: 'Tạo tuyến đường thành công',
          description: `Tuyến ${created.code} — ${created.name} (${stopCount} điểm dừng) đã sẵn sàng hoạt động.`,
        });
        return created;
      },
      updateRoute: async (id, input) => {
        await trackingStore.updateRoute(id, input);
        pushToast({
          type: 'success',
          title: 'Cập nhật tuyến đường thành công',
        });
      },
      updateRouteWaypoints: async (routeId, waypoints, alternativePaths) => {
        const updated = await trackingStore.updateRouteWaypoints(
          routeId,
          waypoints,
          alternativePaths
        );
        if (updated) {
          pushToast({
            type: 'success',
            title: 'Đã cập nhật lộ trình bám đường phố cho tuyến',
            description: `Tuyến ${updated.code} đã lưu ${updated.waypoints.length} tọa độ đường chính${
              alternativePaths && alternativePaths.length > 0
                ? ` & ${alternativePaths.length} tuyến phụ dự phòng`
                : ''
            }.`,
          });
        }
      },
      deleteRoute: async (id) => {
        await trackingStore.deleteRoute(id);
        pushToast({
          type: 'success',
          title: 'Đã xóa tuyến đường và các trạm liên quan',
        });
      },
      createStop: async (input) => {
        const created = await trackingStore.createStop(input);
        pushToast({
          type: 'success',
          title: input.isSchool
            ? 'Đã lưu Điểm đích đến của tuyến'
            : 'Thêm trạm dừng thành công',
          description: `"${created.name}" đã được cập nhật lên tuyến.`,
        });
        return created;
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

        // Luôn kéo & gộp toàn bộ vệt GPS trên Firebase RTDB với cục bộ (không bị mất điểm khi reload hoặc chạy nền)
        const remoteTrail = resolvedTripId
          ? await liveGpsService.fetchRemoteHistory(busCode, resolvedTripId)
          : [];
        const localTrail = resolvedTripId
          ? liveGpsService.getLocalTrail(busCode, resolvedTripId)
          : [];
        const rawPassed = (options?.trailPoints ?? []).filter(
          (p) => !p?.interpolated
        );
        const resolvedTrail = mergeTrailPoints(
          rawPassed,
          mergeTrailPoints(remoteTrail, localTrail)
        );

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
            description: `Đã lưu ${record.totalDistanceKm} km • ${record.pointsCount} điểm (TB ${record.avgSpeedKmh} km/h). Xem lại tại Lịch sử chuyến đi.`,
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
        const remoteTrail = resolvedTripId
          ? await liveGpsService.fetchRemoteHistory(busCode, resolvedTripId)
          : [];
        const localTrail = resolvedTripId
          ? liveGpsService.getLocalTrail(busCode, resolvedTripId)
          : [];
        const rawPassed = (trailPoints ?? []).filter((p) => !p?.interpolated);
        const resolvedTrail = mergeTrailPoints(
          rawPassed,
          mergeTrailPoints(remoteTrail, localTrail)
        );
        const route = snap.routes.find((r) => r.id === bus.routeId) ?? null;
        const stops = snap.stops.filter((s) => s.routeId === bus.routeId);
        const record = buildCompletedTripRecord({
          bus,
          route,
          stops,
          students: snap.students,
          trailPoints: resolvedTrail,
          source: source ?? (gpsSimulator.getState().running ? 'simulated' : 'real_gps'),
          tripId: resolvedTripId || undefined,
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
      stitchTripRecords: async (tripIds) => {
        const snap = trackingStore.getSnapshot();
        const merged = await tripHistoryService.stitchTrips({
          tripIds,
          buses: snap.buses,
          routes: snap.routes,
          stops: snap.stops,
          students: snap.students,
        });
        if (merged) {
          pushToast({
            type: 'success',
            title: `Đã gộp ${tripIds.length} đoạn thành 1 hành trình liền mạch`,
            description: `${merged.busPlate} • ${merged.totalDistanceKm} km • Tự nối ${merged.gpsStats?.bridgedSegmentsCount ?? 0} đoạn mất GPS theo mặt đường thật.`,
          });
        } else {
          pushToast({
            type: 'error',
            title: 'Không thể gộp các chuyến đã chọn',
            description: 'Vui lòng chọn ít nhất 2 đoạn chuyến của cùng 1 xe buýt.',
          });
        }
        return merged;
      },
      deleteTripRecord: async (tripId) => {
        await tripHistoryService.deleteTrip(tripId);
        pushToast({
          type: 'info',
          title: 'Đã xóa bản ghi chuyến đi khỏi lịch sử',
        });
      },
      registeredAccounts,
      pendingAccountsCount: registeredAccounts.filter(
        (a) => a.status === 'pending'
      ).length,
      approveRegisteredAccount: async ({
        accountId,
        reviewedBy,
        routeIdOverride,
        stopIdOverride,
        assignBusId,
        createNewBus,
        newBusRouteId,
      }) => {
        const acc = accountService
          .getAccounts()
          .find((a) => a.id === accountId);
        if (!acc) return false;

        if (acc.role === 'parent') {
          const prof = acc.parentProfile;
          const snap = trackingStore.getSnapshot();
          const chosenRouteId =
            routeIdOverride ||
            prof?.preferredRouteId ||
            snap.routes[0]?.id ||
            'route-01';
          const stopsOnRoute = snap.stops.filter(
            (s) => s.routeId === chosenRouteId
          );
          const chosenStopId =
            stopIdOverride ||
            (stopsOnRoute.some((s) => s.id === prof?.preferredStopId)
              ? prof?.preferredStopId
              : stopsOnRoute[0]?.id) ||
            snap.stops[0]?.id ||
            'stop-101';

          const existingLinked = acc.studentIds?.filter((sid) =>
            snap.students.some((s) => s.id === sid)
          );
          let studentIds = existingLinked ?? [];

          if (studentIds.length === 0 && prof) {
            const normPhone = acc.phone.replace(/\D/g, '');
            const existingStudent = snap.students.find(
              (s) =>
                s.parentPhone.replace(/\D/g, '') === normPhone &&
                s.fullName.trim().toLowerCase() ===
                  prof.studentFullName.trim().toLowerCase()
            );
            if (existingStudent) {
              studentIds = [existingStudent.id];
            } else {
              const generatedCode =
                prof.studentCode?.trim() ||
                `HS2026-${String(snap.students.length + 11).padStart(2, '0')}`;
              const createdStudent = await trackingStore.createStudent({
                studentCode: generatedCode,
                fullName: prof.studentFullName,
                grade: prof.studentGrade,
                parentName: acc.displayName,
                parentPhone: acc.phone,
                routeId: chosenRouteId,
                stopId: chosenStopId,
                attendanceStatus: 'waiting',
                notes: prof.notes || `Địa chỉ đón: ${prof.address}`,
              });
                studentIds = [createdStudent.id];
              }
            }

            await trackingStore.flushSnapshotToServer();

            const approved = await accountService.approveAccount({
              id: acc.id,
              reviewedBy,
              studentIds,
              routeIdOverride: chosenRouteId,
              stopIdOverride: chosenStopId,
            });

            if (!approved) {
              pushToast({
                type: 'error',
                title: 'Chưa đồng bộ được phê duyệt lên máy chủ',
                description:
                  'Không kết nối được cơ sở dữ liệu Firebase. Vui lòng bấm Phê duyệt lại.',
              });
              return false;
            }

            pushToast({
              type: 'success',
              title: `Đã phê duyệt Phụ huynh ${acc.displayName}`,
              description: prof
                ? `Đã liên kết hồ sơ bé ${prof.studentFullName} (${prof.studentGrade}) vào tuyến xe. Phụ huynh có thể đăng nhập bằng ${acc.email} hoặc ${acc.phone}.`
                : 'Tài khoản phụ huynh đã được kích hoạt trên máy chủ.',
            });
            return true;
          }

        // Phê duyệt Tài xế & phân công xe buýt
        const snap = trackingStore.getSnapshot();
        let targetBusId = assignBusId || acc.busId;
        let assignedPlate = '';

        if (createNewBus && acc.driverProfile?.proposedPlateNumber) {
          const plate = acc.driverProfile.proposedPlateNumber.trim().toUpperCase();
          const normPlate = plate.replace(/[^A-Z0-9]/g, '');
          const normDriverPhone = acc.phone.replace(/\D/g, '');
          const existingSameBus = snap.buses.find(
            (b) =>
              b.plateNumber.replace(/[^A-Z0-9]/g, '') === normPlate &&
              b.driverPhone.replace(/\D/g, '') === normDriverPhone
          );
          if (existingSameBus) {
            targetBusId = existingSameBus.id;
            assignedPlate = existingSameBus.plateNumber;
            await trackingStore.updateBus(existingSameBus.id, {
              plateNumber: existingSameBus.plateNumber,
              name: existingSameBus.name,
              capacity: existingSameBus.capacity,
              driverName: acc.displayName,
              driverPhone: acc.phone,
              routeId: newBusRouteId ?? existingSameBus.routeId ?? snap.routes[0]?.id ?? null,
              status: existingSameBus.status,
            });
          } else {
            const createdBus = await trackingStore.createBus({
              plateNumber: plate,
              name: `Xe Buýt ${String(snap.buses.length + 1).padStart(2, '0')}`,
              capacity: acc.driverProfile.licenseClass === 'E' ? 29 : 16,
              driverName: acc.displayName,
              driverPhone: acc.phone,
              routeId: newBusRouteId ?? snap.routes[0]?.id ?? null,
              status: 'idle',
            });
            targetBusId = createdBus.id;
            assignedPlate = createdBus.plateNumber;
          }
        } else if (targetBusId) {
          const bus = snap.buses.find((b) => b.id === targetBusId);
          if (bus) {
            assignedPlate = bus.plateNumber;
            await trackingStore.updateBus(bus.id, {
              plateNumber: bus.plateNumber,
              name: bus.name,
              capacity: bus.capacity,
              driverName: acc.displayName,
              driverPhone: acc.phone,
              routeId: bus.routeId,
              status: bus.status,
            });
          }
        } else if (snap.buses[0]) {
          targetBusId = snap.buses[0].id;
          assignedPlate = snap.buses[0].plateNumber;
        }

        await trackingStore.flushSnapshotToServer();

        const approved = await accountService.approveAccount({
          id: acc.id,
          reviewedBy,
          busId: targetBusId,
        });

        if (!approved) {
          pushToast({
            type: 'error',
            title: 'Chưa đồng bộ được phê duyệt Tài xế lên máy chủ',
            description:
              'Không kết nối được cơ sở dữ liệu Firebase. Vui lòng bấm Phê duyệt lại.',
          });
          return false;
        }

        pushToast({
          type: 'success',
          title: `Đã phê duyệt Tài xế ${acc.displayName}`,
          description: assignedPlate
            ? `Đã phân công xe ${assignedPlate} cho tài xế. Tài xế có thể đăng nhập /driver ngay bằng ${acc.email} hoặc ${acc.phone}.`
            : 'Tài khoản tài xế đã được kích hoạt trên máy chủ.',
        });
        return true;
      },
      rejectRegisteredAccount: async (accountId, reason, reviewedBy) => {
        const res = await accountService.rejectAccount(
          accountId,
          reason,
          reviewedBy
        );
        if (res) {
          pushToast({
            type: 'warning',
            title: `Đã từ chối hồ sơ ${res.displayName}`,
            description: res.rejectionReason ?? undefined,
          });
        } else {
          pushToast({
            type: 'error',
            title: 'Chưa lưu được trạng thái từ chối lên máy chủ',
            description: 'Vui lòng kiểm tra kết nối và thử lại.',
          });
        }
      },
      setRegisteredAccountStatus: async (accountId, status, reviewedBy) => {
        const res = await accountService.setAccountStatus(
          accountId,
          status,
          reviewedBy
        );
        if (res) {
          pushToast({
            type: 'info',
            title:
              status === 'suspended'
                ? `Đã tạm khóa tài khoản ${res.displayName}`
                : `Đã kích hoạt lại tài khoản ${res.displayName}`,
          });
        } else {
          pushToast({
            type: 'error',
            title: 'Chưa cập nhật được trạng thái tài khoản trên máy chủ',
            description: 'Vui lòng thử lại.',
          });
        }
      },
      deleteRegisteredAccount: async (accountId) => {
        await accountService.deleteAccount(accountId);
        pushToast({
          type: 'info',
          title: 'Đã xóa hồ sơ tài khoản khỏi danh sách',
        });
      },
      supportTickets,
      openSupportCount: supportTickets.filter((t) => t.status !== 'resolved')
        .length,
      createSupportTicket: async (input) => {
        const created = await supportService.createTicket(input);
        pushToast({
          type: 'success',
          title: 'Đã gửi yêu cầu hỗ trợ thành công',
          description:
            input.target === 'driver'
              ? 'Tin nhắn đã gửi trực tiếp đến Tài xế phụ trách và đồng bộ tới Quản trị viên.'
              : 'Văn phòng điều hành (Admin) đã tiếp nhận và sẽ phản hồi sớm nhất.',
        });
        return created;
      },
      replySupportTicket: async (params) => {
        const updated = await supportService.addReply(params);
        if (updated) {
          pushToast({
            type: 'success',
            title: 'Đã gửi phản hồi tư vấn thành công',
          });
        }
      },
      updateSupportTicketStatus: async (ticketId, status) => {
        await supportService.updateStatus(ticketId, status);
        pushToast({
          type: 'success',
          title:
            status === 'resolved'
              ? 'Đã đánh dấu hoàn tất yêu cầu hỗ trợ'
              : 'Đã cập nhật trạng thái xử lý yêu cầu',
        });
      },
      deleteSupportTicket: async (ticketId) => {
        await supportService.deleteTicket(ticketId);
        pushToast({
          type: 'info',
          title: 'Đã xóa phiếu yêu cầu hỗ trợ',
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
        gpsSimulator.resetAll();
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
      registeredAccounts,
      supportTickets,
      startSimulation,
      stopSimulation,
      toggleSimulation,
      setSimSpeed,
      setBusSimMode,
      clearTelemetryLogs,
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
