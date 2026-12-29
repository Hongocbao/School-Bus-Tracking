import { onValue, ref, set } from 'firebase/database';
import { createInitialSnapshot, SCHOOL_INFO } from '@/data/mock';
import {
  canTransitionAttendance,
  getInvalidAttendanceTransitionReason,
} from '@/lib/attendanceRules';
import { getFirebaseDatabase, isFirebaseConfigured, stripUndefinedDeep } from '@/lib/firebase';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { generateId } from '@/lib/utils';
import {
  AttendanceLog,
  AttendanceStatus,
  BackendMode,
  Bus,
  BusFormInput,
  BusRoute,
  GeoPoint,
  IncidentAlert,
  IncidentFormInput,
  RouteAlternativePath,
  RouteFormInput,
  Stop,
  StopFormInput,
  Student,
  StudentFormInput,
  TrackingSnapshot,
} from '@/types';
import { haversineDistanceKm } from './geoService';
import { fetchRoadRouteOptions } from './roadRoutingService';
import {
  mapAttendanceLogFromDb,
  mapAttendanceLogToDb,
  mapBusFromDb,
  mapBusToDb,
  mapIncidentFromDb,
  mapIncidentToDb,
  mapRouteFromDb,
  mapRouteToDb,
  mapStopFromDb,
  mapStopToDb,
  mapStudentFromDb,
  mapStudentToDb,
} from './supabaseMapper';

const STORAGE_KEY = 'school_bus_tracking_snapshot_v1';
const BROADCAST_CHANNEL = 'school_bus_tracking_realtime_v1';

type SnapshotListener = (snapshot: TrackingSnapshot) => void;

class TrackingStore {
  private snapshot: TrackingSnapshot = createInitialSnapshot();
  private listeners = new Set<SnapshotListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private mode: BackendMode = isSupabaseConfigured ? 'supabase' : 'demo_local';
  private lastSupabaseGpsPush = new Map<string, number>();
  private lastFirebaseSyncMs = 0;
  private lastServerPutMs = 0;
  private lastWrittenRev = '';
  private firebaseReady = false;
  private serverSnapshotLoaded = false;

  public getMode(): BackendMode {
    return this.mode;
  }

  public getSnapshot(): TrackingSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(
    broadcast = true,
    syncFirebaseNow = true,
    pushToFirebase = true
  ) {
    this.snapshot = {
      ...this.snapshot,
      lastUpdatedAt: new Date().toISOString(),
    };
    this.saveToLocalStorage();
    if (broadcast && this.channel) {
      try {
        this.channel.postMessage({
          type: 'SNAPSHOT_SYNC',
          payload: this.snapshot,
        });
      } catch {
        // Bỏ qua nếu trình duyệt đóng channel
      }
    }
    if (
      broadcast &&
      pushToFirebase &&
      isFirebaseConfigured &&
      !isSupabaseConfigured
    ) {
      this.pushSnapshotToFirebase(syncFirebaseNow);
    }
    this.listeners.forEach((fn) => fn(this.snapshot));
  }

  private buildSnapshotPayload(): TrackingSnapshot & { _rev: string } {
    const now = Date.now();
    const rev = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    this.lastWrittenRev = rev;
    return stripUndefinedDeep({
      ...this.snapshot,
      _rev: rev,
    });
  }

  private async putSnapshotViaApi(
    payload: TrackingSnapshot & { _rev: string }
  ): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      this.lastServerPutMs = Date.now();
      const res = await fetch('/api/snapshot', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      return Boolean(data?.ok);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Kéo snapshot nghiệp vụ (xe, tuyến, trạm, học sinh, điểm danh, sự cố) qua Cloudflare Worker /api/snapshot */
  public async syncFromServerSnapshot(): Promise<boolean> {
    if (typeof window === 'undefined' || !isFirebaseConfigured || isSupabaseConfigured) {
      return false;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch('/api/snapshot', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json()) as {
        ok?: boolean;
        snapshot?: (TrackingSnapshot & { _rev?: string }) | null;
      };
      if (!data?.ok) return false;
      this.serverSnapshotLoaded = true;
      this.firebaseReady = true;
      if (data.snapshot) {
        this.applyRemoteSnapshot(data.snapshot, 'api');
      }
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Ghi chắc chắn snapshot hiện tại lên Firebase RTDB qua Worker API (dùng sau khi duyệt hồ sơ tạo xe/học sinh mới) */
  public async flushSnapshotToServer(): Promise<boolean> {
    if (!isFirebaseConfigured || isSupabaseConfigured) return true;
    const payload = this.buildSnapshotPayload();
    const db = getFirebaseDatabase();
    if (db) {
      void set(ref(db, 'appState/snapshot'), payload).catch(() => undefined);
    }
    const apiOk = await this.putSnapshotViaApi(payload);
    if (apiOk) return true;
    if (db) {
      try {
        await set(ref(db, 'appState/snapshot'), payload);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private pushSnapshotToFirebase(immediate: boolean) {
    const canPush = this.firebaseReady || this.serverSnapshotLoaded;
    if (!canPush) return;
    const now = Date.now();
    if (!immediate && now - this.lastFirebaseSyncMs < 2500) {
      return;
    }
    this.lastFirebaseSyncMs = now;
    const payload = this.buildSnapshotPayload();

    const db = getFirebaseDatabase();
    if (db) {
      void set(ref(db, 'appState/snapshot'), payload).catch(() => {
        // Giữ optimistic state nếu mạng trực tiếp Firebase chập chờn
      });
    }

    // Mọi thao tác nghiệp vụ quan trọng (CRUD, duyệt hồ sơ, bắt đầu/kết thúc chuyến, điểm danh, sự cố)
    // luôn đẩy song song qua Cloudflare Worker /api/snapshot để không bao giờ bị rơi do nhà mạng chặn Firebase
    if (immediate) {
      void this.putSnapshotViaApi(payload);
    }
  }

  private applyRemoteSnapshot(
    val: (TrackingSnapshot & { _rev?: string }) | null,
    source: 'api' | 'ws'
  ): boolean {
    if (!val || !Array.isArray(val.buses) || val.buses.length === 0) {
      return false;
    }
    if (val._rev && val._rev === this.lastWrittenRev) {
      return true;
    }
    // Tránh gói WebSocket cũ đến trễ đè lên thao tác PUT vừa gửi qua Worker API
    if (source === 'ws' && Date.now() - this.lastServerPutMs < 6000) {
      return true;
    }
    const normalized: TrackingSnapshot = {
      buses: Array.isArray(val.buses) ? val.buses : this.snapshot.buses,
      routes: Array.isArray(val.routes) ? val.routes : this.snapshot.routes,
      stops: Array.isArray(val.stops) ? val.stops : this.snapshot.stops,
      students: Array.isArray(val.students)
        ? val.students
        : this.snapshot.students,
      attendanceLogs: Array.isArray(val.attendanceLogs)
        ? val.attendanceLogs
        : [],
      incidents: Array.isArray(val.incidents) ? val.incidents : [],
      lastUpdatedAt: val.lastUpdatedAt ?? new Date().toISOString(),
    };
    this.snapshot = normalized;
    this.saveToLocalStorage();
    this.listeners.forEach((fn) => fn(this.snapshot));
    return true;
  }

  private saveToLocalStorage() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot));
    } catch {
      // Bỏ qua lỗi quota
    }
  }

  public async init(): Promise<void> {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    // 1. Phục hồi dữ liệu local nếu có
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as TrackingSnapshot;
        if (
          parsed &&
          Array.isArray(parsed.buses) &&
          Array.isArray(parsed.routes) &&
          parsed.buses.length > 0
        ) {
          this.snapshot = parsed;
        }
      }
    } catch {
      this.snapshot = createInitialSnapshot();
    }

    // 2. Đồng bộ đa tab qua BroadcastChannel (hữu ích khi demo 3 vai trò trên 3 tab)
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(BROADCAST_CHANNEL);
      this.channel.onmessage = (event) => {
        if (event.data?.type === 'SNAPSHOT_SYNC' && event.data.payload) {
          this.snapshot = event.data.payload as TrackingSnapshot;
          this.listeners.forEach((fn) => fn(this.snapshot));
        }
      };
    }

    // 3. Nếu đã cấu hình Supabase, tải dữ liệu và bật Realtime subscription
    const supabase = getSupabaseClient();
    if (supabase) {
      const loaded = await this.loadFromSupabase();
      if (loaded) {
        this.mode = 'supabase';
        this.subscribeSupabaseRealtime();
      } else {
        this.mode = 'demo_local';
      }
    } else if (isFirebaseConfigured) {
      // 4. Đồng bộ trạng thái nghiệp vụ qua Cloudflare Worker /api/snapshot + Firebase RTDB WebSocket
      this.subscribeFirebaseAppState();
      await this.syncFromServerSnapshot();
    }

    this.listeners.forEach((fn) => fn(this.snapshot));
  }

  private subscribeFirebaseAppState() {
    const db = getFirebaseDatabase();
    if (!db) return;

    const appRef = ref(db, 'appState/snapshot');
    onValue(
      appRef,
      (snap) => {
        const val = snap.val() as (TrackingSnapshot & { _rev?: string }) | null;
        this.firebaseReady = true;
        if (!val || !Array.isArray(val.buses) || val.buses.length === 0) {
          // Khởi tạo dữ liệu mẫu lần đầu lên Firebase RTDB
          this.pushSnapshotToFirebase(true);
          return;
        }
        this.applyRemoteSnapshot(val, 'ws');
      },
      () => {
        this.firebaseReady = false;
      }
    );
  }

  private async loadFromSupabase(): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (!supabase) return false;

    try {
      const [routesRes, stopsRes, busesRes, studentsRes, logsRes, incidentsRes] =
        await Promise.all([
          supabase.from('routes').select('*').order('code'),
          supabase.from('stops').select('*').order('order_index'),
          supabase.from('buses').select('*').order('plate_number'),
          supabase.from('students').select('*').order('student_code'),
          supabase
            .from('attendance_logs')
            .select('*')
            .order('timestamp', { ascending: false })
            .limit(80),
          supabase
            .from('incidents')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50),
        ]);

      if (
        routesRes.error ||
        stopsRes.error ||
        busesRes.error ||
        studentsRes.error
      ) {
        return false;
      }

      // Nếu DB Supabase còn trống, tự động nạp dữ liệu mẫu ban đầu
      if ((routesRes.data?.length ?? 0) === 0) {
        await this.seedSupabaseWithMock();
        return true;
      }

      this.snapshot = {
        routes: (routesRes.data ?? []).map(mapRouteFromDb),
        stops: (stopsRes.data ?? []).map(mapStopFromDb),
        buses: (busesRes.data ?? []).map(mapBusFromDb),
        students: (studentsRes.data ?? []).map(mapStudentFromDb),
        attendanceLogs: (logsRes.data ?? []).map(mapAttendanceLogFromDb),
        incidents: (incidentsRes.data ?? []).map(mapIncidentFromDb),
        lastUpdatedAt: new Date().toISOString(),
      };
      this.saveToLocalStorage();
      return true;
    } catch {
      return false;
    }
  }

  private async seedSupabaseWithMock() {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const seed = createInitialSnapshot();
    await supabase.from('routes').upsert(seed.routes.map(mapRouteToDb));
    await supabase.from('stops').upsert(seed.stops.map(mapStopToDb));
    await supabase.from('buses').upsert(seed.buses.map(mapBusToDb));
    await supabase.from('students').upsert(seed.students.map(mapStudentToDb));
    await supabase
      .from('attendance_logs')
      .upsert(seed.attendanceLogs.map(mapAttendanceLogToDb));
    await supabase.from('incidents').upsert(seed.incidents.map(mapIncidentToDb));
    this.snapshot = seed;
  }

  private subscribeSupabaseRealtime() {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    supabase
      .channel('school-bus-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'buses' },
        () => {
          void this.loadFromSupabase().then(() => this.emit(false));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'students' },
        () => {
          void this.loadFromSupabase().then(() => this.emit(false));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'incidents' },
        () => {
          void this.loadFromSupabase().then(() => this.emit(false));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_logs' },
        () => {
          void this.loadFromSupabase().then(() => this.emit(false));
        }
      )
      .subscribe();
  }

  private async syncToSupabase(task: () => Promise<unknown>) {
    if (this.mode !== 'supabase') return;
    try {
      await task();
    } catch {
      // Giữ trạng thái optimistic để không làm gián đoạn trải nghiệm
    }
  }

  // ==========================================================================
  // RESET DỮ LIỆU MẪU
  // ==========================================================================
  public async resetDemoData(): Promise<void> {
    this.snapshot = createInitialSnapshot();
    this.emit(true);
    if (this.mode === 'supabase') {
      await this.seedSupabaseWithMock();
    }
  }

  // ==========================================================================
  // QUẢN LÝ XE BUÝT (BUS CRUD)
  // ==========================================================================
  public async createBus(input: BusFormInput): Promise<Bus> {
    const route = this.snapshot.routes.find((r) => r.id === input.routeId);
    const firstPoint = route?.waypoints[0] ?? {
      lat: SCHOOL_INFO.lat,
      lng: SCHOOL_INFO.lng,
    };

    // Tạo mã tuần tự bus-04, bus-05... để không bao giờ trùng mã phát GPS live BUS-01/02/03
    const existingNums = this.snapshot.buses
      .map((b) => {
        const m = b.id.match(/^bus-(\d+)$/i);
        return m ? Number(m[1]) : 0;
      })
      .filter((n) => Number.isFinite(n));
    const nextNum = Math.max(0, ...existingNums) + 1;
    const sequentialId = `bus-${String(nextNum).padStart(2, '0')}`;

    const newBus: Bus = {
      id: this.snapshot.buses.some((b) => b.id === sequentialId)
        ? generateId('bus')
        : sequentialId,
      plateNumber: input.plateNumber.toUpperCase(),
      name: input.name,
      capacity: input.capacity,
      driverName: input.driverName,
      driverPhone: input.driverPhone,
      routeId: input.routeId || null,
      status: input.status,
      tripStatus: input.status === 'running' ? 'in_progress' : 'not_started',
      currentLat: firstPoint.lat,
      currentLng: firstPoint.lng,
      speedKmh: input.status === 'running' ? 25 : 0,
      heading: 0,
      currentStopIndex: 0,
      routeProgress: 0,
      tripStartedAt: input.status === 'running' ? new Date().toISOString() : null,
      lastUpdatedAt: new Date().toISOString(),
    };

    this.snapshot = {
      ...this.snapshot,
      buses: [...this.snapshot.buses, newBus],
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('buses').insert(mapBusToDb(newBus));
      });
    }
    return newBus;
  }

  public async updateBus(id: string, input: BusFormInput): Promise<Bus | null> {
    const existing = this.snapshot.buses.find((b) => b.id === id);
    if (!existing) return null;

    const routeChanged = existing.routeId !== (input.routeId || null);
    const newRoute = this.snapshot.routes.find((r) => r.id === input.routeId);
    const firstPoint = routeChanged ? newRoute?.waypoints[0] : undefined;

    const updated: Bus = {
      ...existing,
      plateNumber: input.plateNumber.toUpperCase(),
      name: input.name,
      capacity: input.capacity,
      driverName: input.driverName,
      driverPhone: input.driverPhone,
      routeId: input.routeId || null,
      status: input.status,
      currentLat: firstPoint?.lat ?? existing.currentLat,
      currentLng: firstPoint?.lng ?? existing.currentLng,
      routeProgress: routeChanged ? 0 : existing.routeProgress,
      currentStopIndex: routeChanged ? 0 : existing.currentStopIndex,
      lastUpdatedAt: new Date().toISOString(),
    };

    this.snapshot = {
      ...this.snapshot,
      buses: this.snapshot.buses.map((b) => (b.id === id ? updated : b)),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('buses').update(mapBusToDb(updated)).eq('id', id);
      });
    }
    return updated;
  }

  public async deleteBus(id: string): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      buses: this.snapshot.buses.filter((b) => b.id !== id),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('buses').delete().eq('id', id);
      });
    }
  }

  // ==========================================================================
  // QUẢN LÝ TUYẾN ĐƯỜNG (ROUTE CRUD)
  // ==========================================================================
  public async createRoute(
    input: RouteFormInput,
    options?: {
      initialStops?: Omit<StopFormInput, 'routeId'>[];
      waypoints?: GeoPoint[];
      alternativePaths?: RouteAlternativePath[];
    }
  ): Promise<BusRoute> {
    const routeId = generateId('route');
    const providedStops = options?.initialStops ?? [];

    const createdStops: Stop[] =
      providedStops.length > 0
        ? providedStops
            .slice()
            .sort((a, b) => a.orderIndex - b.orderIndex)
            .map((st, idx) => ({
              id: generateId('stop'),
              routeId,
              name: st.name.trim(),
              address: st.address.trim(),
              lat: st.lat,
              lng: st.lng,
              orderIndex: idx + 1,
              scheduledTime: st.scheduledTime || input.startTime,
              isOrigin: Boolean(st.isOrigin),
              isSchool: Boolean(st.isSchool),
            }))
        : [];

    const waypoints: GeoPoint[] =
      options?.waypoints && options.waypoints.length >= 2
        ? options.waypoints
        : createdStops.length >= 2
          ? createdStops.map((s) => ({ lat: s.lat, lng: s.lng }))
          : [];

    const newRoute: BusRoute = {
      id: routeId,
      code: input.code.toUpperCase(),
      name: input.name,
      description: input.description,
      color: input.color,
      shift: input.shift,
      startTime: input.startTime,
      endTime: input.endTime,
      isActive: input.isActive,
      waypoints,
      ...(options?.alternativePaths && options.alternativePaths.length > 0
        ? { alternativePaths: options.alternativePaths }
        : {}),
    };

    this.snapshot = {
      ...this.snapshot,
      routes: [...this.snapshot.routes, newRoute],
      stops: [...this.snapshot.stops, ...createdStops],
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('routes').insert(mapRouteToDb(newRoute));
        await supabase.from('stops').insert(createdStops.map(mapStopToDb));
      });
    }
    return newRoute;
  }

  /** Lọc bỏ các điểm trùng lặp và điểm nhảy zig-zag bật qua lại bất thường trước khi lưu lộ trình tuyến */
  private sanitizePolylinePoints(points: GeoPoint[]): GeoPoint[] {
    const deduped: GeoPoint[] = [];
    for (const p of points) {
      if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lng)) continue;
      const clean = {
        lat: Number(p.lat.toFixed(6)),
        lng: Number(p.lng.toFixed(6)),
      };
      const prev = deduped[deduped.length - 1];
      if (!prev || haversineDistanceKm(prev, clean) > 0.002) {
        deduped.push(clean);
      }
    }
    if (deduped.length < 3) return deduped;

    // Loại bỏ tối đa 3 lượt các điểm nhảy khứ hồi > 220m (prev -> curr -> next quay lại gần prev)
    let current = deduped;
    for (let pass = 0; pass < 3; pass++) {
      let removed = false;
      const nextList: GeoPoint[] = [current[0]];
      for (let i = 1; i < current.length - 1; i++) {
        const prev = nextList[nextList.length - 1];
        const curr = current[i];
        const next = current[i + 1];
        const dPrevCurr = haversineDistanceKm(prev, curr);
        const dCurrNext = haversineDistanceKm(curr, next);
        const dPrevNext = haversineDistanceKm(prev, next);
        if (
          dPrevCurr > 0.22 &&
          dCurrNext > 0.22 &&
          dPrevNext < Math.min(dPrevCurr, dCurrNext) * 0.55
        ) {
          removed = true;
          continue;
        }
        nextList.push(curr);
      }
      nextList.push(current[current.length - 1]);
      current = nextList;
      if (!removed) break;
    }
    return current;
  }

  /** Cập nhật lộ trình polyline chuẩn của tuyến từ đường bám phố OSRM hoặc vệt GPS thực tế */
  public async updateRouteWaypoints(
    routeId: string,
    waypoints: GeoPoint[],
    alternativePaths?: RouteAlternativePath[]
  ): Promise<BusRoute | null> {
    const cleanedInput = this.sanitizePolylinePoints(waypoints);
    if (cleanedInput.length < 2) return null;
    const existing = this.snapshot.routes.find((r) => r.id === routeId);
    if (!existing) return null;

    // Giảm mật độ tối đa ~200 điểm để giữ mượt từng khúc cua đường phố mà đồng bộ Firebase nhanh
    const maxPts = 200;
    const stride =
      cleanedInput.length > maxPts ? Math.ceil(cleanedInput.length / maxPts) : 1;
    const compact: GeoPoint[] = [];
    for (let i = 0; i < cleanedInput.length; i += stride) {
      compact.push(cleanedInput[i]);
    }
    const last = cleanedInput[cleanedInput.length - 1];
    const lastCompact = compact[compact.length - 1];
    if (
      !lastCompact ||
      lastCompact.lat !== last.lat ||
      lastCompact.lng !== last.lng
    ) {
      compact.push(last);
    }

    const updated: BusRoute = {
      ...existing,
      waypoints: compact,
      ...(alternativePaths !== undefined ? { alternativePaths } : {}),
    };
    this.snapshot = {
      ...this.snapshot,
      routes: this.snapshot.routes.map((r) => (r.id === routeId ? updated : r)),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase
          .from('routes')
          .update({ waypoints: compact })
          .eq('id', routeId);
      });
    }
    return updated;
  }

  public async updateRoute(
    id: string,
    input: RouteFormInput
  ): Promise<BusRoute | null> {
    const existing = this.snapshot.routes.find((r) => r.id === id);
    if (!existing) return null;

    const updated: BusRoute = {
      ...existing,
      code: input.code.toUpperCase(),
      name: input.name,
      description: input.description,
      color: input.color,
      shift: input.shift,
      startTime: input.startTime,
      endTime: input.endTime,
      isActive: input.isActive,
    };

    this.snapshot = {
      ...this.snapshot,
      routes: this.snapshot.routes.map((r) => (r.id === id ? updated : r)),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase
          .from('routes')
          .update(mapRouteToDb(updated))
          .eq('id', id);
      });
    }
    return updated;
  }

  public async deleteRoute(id: string): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      routes: this.snapshot.routes.filter((r) => r.id !== id),
      stops: this.snapshot.stops.filter((s) => s.routeId !== id),
      buses: this.snapshot.buses.map((b) =>
        b.routeId === id ? { ...b, routeId: null } : b
      ),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('routes').delete().eq('id', id);
      });
    }
  }

  private normalizeRouteStopOrder(routeId: string) {
    const routeStops = this.snapshot.stops.filter((s) => s.routeId === routeId);
    if (routeStops.length === 0) return;

    const pickups = routeStops
      .filter((s) => !s.isSchool)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const schools = routeStops
      .filter((s) => s.isSchool)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const ordered = [...pickups, ...schools];
    const orderMap = new Map<string, number>();
    ordered.forEach((s, idx) => orderMap.set(s.id, idx + 1));

    this.snapshot = {
      ...this.snapshot,
      stops: this.snapshot.stops.map((s) => {
        const nextIdx = orderMap.get(s.id);
        return nextIdx !== undefined ? { ...s, orderIndex: nextIdx } : s;
      }),
    };
  }

  private rebuildRouteWaypoints(routeId: string) {
    this.normalizeRouteStopOrder(routeId);
    const routeStops = this.snapshot.stops
      .filter((s) => s.routeId === routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);

    if (routeStops.length < 2) return;

    this.snapshot = {
      ...this.snapshot,
      routes: this.snapshot.routes.map((r) => {
        if (r.id !== routeId) return r;
        return {
          ...r,
          waypoints: routeStops.map((s) => ({ lat: s.lat, lng: s.lng })),
        };
      }),
    };

    // Tự động dò đường bám phố OSRM chạy ngầm để đường kẻ tuyến không bị thẳng cắt ngang nhà/sông
    if (typeof window !== 'undefined') {
      const stopCoords = routeStops.map((s) => ({ lat: s.lat, lng: s.lng }));
      void fetchRoadRouteOptions(stopCoords)
        .then((opts) => {
          const primary = opts[0];
          if (primary && primary.source === 'osrm' && primary.waypoints.length >= 2) {
            const alts: RouteAlternativePath[] = opts.slice(1).map((o) => ({
              id: o.id,
              label: o.label,
              summary: o.summary,
              distanceKm: o.distanceKm,
              durationMin: o.durationMin,
              waypoints: o.waypoints,
            }));
            void this.updateRouteWaypoints(routeId, primary.waypoints, alts);
          }
        })
        .catch(() => undefined);
    }
  }

  // ==========================================================================
  // QUẢN LÝ TRẠM DỪNG (STOP CRUD)
  // ==========================================================================
  public async createStop(input: StopFormInput): Promise<Stop> {
    const newStop: Stop = {
      id: generateId('stop'),
      routeId: input.routeId,
      name: input.name,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      orderIndex: input.orderIndex,
      scheduledTime: input.scheduledTime,
      isOrigin: Boolean(input.isOrigin),
      isSchool: Boolean(input.isSchool),
    };

    this.snapshot = {
      ...this.snapshot,
      stops: [...this.snapshot.stops, newStop],
    };
    this.rebuildRouteWaypoints(input.routeId);
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      const updatedRoute = this.snapshot.routes.find(
        (r) => r.id === input.routeId
      );
      await this.syncToSupabase(async () => {
        await supabase.from('stops').insert(mapStopToDb(newStop));
        if (updatedRoute) {
          await supabase
            .from('routes')
            .update({ waypoints: updatedRoute.waypoints })
            .eq('id', updatedRoute.id);
        }
      });
    }
    return newStop;
  }

  public async updateStop(
    id: string,
    input: StopFormInput
  ): Promise<Stop | null> {
    const existing = this.snapshot.stops.find((s) => s.id === id);
    if (!existing) return null;

    const updated: Stop = {
      ...existing,
      routeId: input.routeId,
      name: input.name,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      orderIndex: input.orderIndex,
      scheduledTime: input.scheduledTime,
      isOrigin: Boolean(input.isOrigin),
      isSchool: Boolean(input.isSchool),
    };

    this.snapshot = {
      ...this.snapshot,
      stops: this.snapshot.stops.map((s) => (s.id === id ? updated : s)),
    };
    this.rebuildRouteWaypoints(input.routeId);
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('stops').update(mapStopToDb(updated)).eq('id', id);
      });
    }
    return updated;
  }

  public async deleteStop(id: string): Promise<void> {
    const target = this.snapshot.stops.find((s) => s.id === id);
    this.snapshot = {
      ...this.snapshot,
      stops: this.snapshot.stops.filter((s) => s.id !== id),
    };
    if (target) {
      this.rebuildRouteWaypoints(target.routeId);
    }
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('stops').delete().eq('id', id);
      });
    }
  }

  // ==========================================================================
  // QUẢN LÝ HỌC SINH & ĐIỂM DANH
  // ==========================================================================
  public async createStudent(input: StudentFormInput): Promise<Student> {
    const newStudent: Student = {
      id: generateId('stu'),
      studentCode: input.studentCode.toUpperCase(),
      fullName: input.fullName,
      grade: input.grade,
      parentName: input.parentName,
      parentPhone: input.parentPhone,
      routeId: input.routeId,
      stopId: input.stopId,
      attendanceStatus: input.attendanceStatus,
      boardedAt:
        input.attendanceStatus === 'boarded' ? new Date().toISOString() : null,
      droppedOffAt:
        input.attendanceStatus === 'dropped_off'
          ? new Date().toISOString()
          : null,
      notes: input.notes ?? '',
    };

    this.snapshot = {
      ...this.snapshot,
      students: [...this.snapshot.students, newStudent],
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('students').insert(mapStudentToDb(newStudent));
      });
    }
    return newStudent;
  }

  public async updateStudent(
    id: string,
    input: StudentFormInput
  ): Promise<Student | null> {
    const existing = this.snapshot.students.find((s) => s.id === id);
    if (!existing) return null;

    const updated: Student = {
      ...existing,
      studentCode: input.studentCode.toUpperCase(),
      fullName: input.fullName,
      grade: input.grade,
      parentName: input.parentName,
      parentPhone: input.parentPhone,
      routeId: input.routeId,
      stopId: input.stopId,
      attendanceStatus: input.attendanceStatus,
      notes: input.notes ?? '',
    };

    this.snapshot = {
      ...this.snapshot,
      students: this.snapshot.students.map((s) => (s.id === id ? updated : s)),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase
          .from('students')
          .update(mapStudentToDb(updated))
          .eq('id', id);
      });
    }
    return updated;
  }

  public async deleteStudent(id: string): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      students: this.snapshot.students.filter((s) => s.id !== id),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('students').delete().eq('id', id);
      });
    }
  }

  public async markStudentAttendance(params: {
    studentId: string;
    busId: string;
    status: AttendanceStatus;
    recordedBy: string;
    note?: string;
  }): Promise<{ log: AttendanceLog | null; error?: string }> {
    const student = this.snapshot.students.find(
      (s) => s.id === params.studentId
    );
    const bus = this.snapshot.buses.find((b) => b.id === params.busId);
    if (!student || !bus) {
      return { log: null, error: 'Không tìm thấy học sinh hoặc xe buýt tương ứng.' };
    }

    // Kiểm tra quy trình chuyển trạng thái điểm danh hợp lệ
    if (!canTransitionAttendance(student.attendanceStatus, params.status)) {
      return {
        log: null,
        error: getInvalidAttendanceTransitionReason(
          student.attendanceStatus,
          params.status
        ),
      };
    }

    const stop = this.snapshot.stops.find((s) => s.id === student.stopId);
    const now = new Date().toISOString();

    const updatedStudent: Student = {
      ...student,
      attendanceStatus: params.status,
      boardedAt:
        params.status === 'boarded'
          ? now
          : params.status === 'waiting'
            ? null
            : student.boardedAt,
      droppedOffAt:
        params.status === 'dropped_off'
          ? now
          : params.status === 'waiting' || params.status === 'boarded'
            ? null
            : student.droppedOffAt,
    };

    const log: AttendanceLog = {
      id: generateId('log'),
      studentId: student.id,
      studentName: student.fullName,
      busId: bus.id,
      busPlate: bus.plateNumber,
      status: params.status,
      timestamp: now,
      stopName:
        params.status === 'dropped_off'
          ? SCHOOL_INFO.shortName
          : stop?.name ?? 'Trạm đón',
      note: params.note ?? '',
      recordedBy: params.recordedBy,
    };

    this.snapshot = {
      ...this.snapshot,
      students: this.snapshot.students.map((s) =>
        s.id === student.id ? updatedStudent : s
      ),
      attendanceLogs: [log, ...this.snapshot.attendanceLogs].slice(0, 120),
    };
    this.emit(true, true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase
          .from('students')
          .update(mapStudentToDb(updatedStudent))
          .eq('id', student.id);
        await supabase
          .from('attendance_logs')
          .insert(mapAttendanceLogToDb(log));
      });
    }
    return { log };
  }

  // ==========================================================================
  // VẬN HÀNH CHUYẾN XE & GPS REALTIME
  // ==========================================================================
  public async startTrip(busId: string): Promise<Bus | null> {
    const bus = this.snapshot.buses.find((b) => b.id === busId);
    if (!bus) return null;

    const route = this.snapshot.routes.find((r) => r.id === bus.routeId);
    const startPt = route?.waypoints[0] ?? {
      lat: bus.currentLat,
      lng: bus.currentLng,
    };
    const isRestart = bus.tripStatus === 'completed';

    const updated: Bus = {
      ...bus,
      status: 'running',
      tripStatus: 'in_progress',
      tripStartedAt: new Date().toISOString(),
      currentLat: isRestart ? startPt.lat : bus.currentLat,
      currentLng: isRestart ? startPt.lng : bus.currentLng,
      routeProgress: isRestart ? 0 : bus.routeProgress,
      currentStopIndex: isRestart ? 0 : bus.currentStopIndex,
      speedKmh: 26,
      lastUpdatedAt: new Date().toISOString(),
    };

    // Nếu khởi động lại chuyến mới, đặt lại trạng thái học sinh trên tuyến về "chờ đón"
    const updatedStudents = isRestart
      ? this.snapshot.students.map((s) =>
          s.routeId === bus.routeId
            ? {
                ...s,
                attendanceStatus: 'waiting' as AttendanceStatus,
                boardedAt: null,
                droppedOffAt: null,
              }
            : s
        )
      : this.snapshot.students;

    this.snapshot = {
      ...this.snapshot,
      buses: this.snapshot.buses.map((b) => (b.id === busId ? updated : b)),
      students: updatedStudents,
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('buses').update(mapBusToDb(updated)).eq('id', busId);
      });
    }
    return updated;
  }

  public async endTrip(busId: string): Promise<Bus | null> {
    const bus = this.snapshot.buses.find((b) => b.id === busId);
    if (!bus) return null;

    const routeStops = this.snapshot.stops
      .filter((s) => s.routeId === bus.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const lastStop = routeStops[routeStops.length - 1];
    const now = new Date().toISOString();

    const updated: Bus = {
      ...bus,
      status: 'idle',
      tripStatus: 'completed',
      speedKmh: 0,
      routeProgress: 1,
      currentStopIndex: Math.max(0, routeStops.length - 1),
      currentLat: lastStop?.lat ?? SCHOOL_INFO.lat,
      currentLng: lastStop?.lng ?? SCHOOL_INFO.lng,
      lastUpdatedAt: now,
    };

    // Tự động chuyển các em đang trên xe thành đã xuống xe an toàn tại trường
    const newLogs: AttendanceLog[] = [];
    const updatedStudents = this.snapshot.students.map((s) => {
      if (s.routeId === bus.routeId && s.attendanceStatus === 'boarded') {
        newLogs.push({
          id: generateId('log'),
          studentId: s.id,
          studentName: s.fullName,
          busId: bus.id,
          busPlate: bus.plateNumber,
          status: 'dropped_off',
          timestamp: now,
          stopName: lastStop?.name ?? SCHOOL_INFO.shortName,
          note: 'Kết thúc chuyến — Học sinh xuống xe tại trường',
          recordedBy: bus.driverName,
        });
        return {
          ...s,
          attendanceStatus: 'dropped_off' as AttendanceStatus,
          droppedOffAt: now,
        };
      }
      return s;
    });

    this.snapshot = {
      ...this.snapshot,
      buses: this.snapshot.buses.map((b) => (b.id === busId ? updated : b)),
      students: updatedStudents,
      attendanceLogs: [...newLogs, ...this.snapshot.attendanceLogs].slice(0, 120),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('buses').update(mapBusToDb(updated)).eq('id', busId);
        if (newLogs.length > 0) {
          await supabase
            .from('attendance_logs')
            .insert(newLogs.map(mapAttendanceLogToDb));
        }
      });
    }
    return updated;
  }

  public updateBusTelemetry(
    busId: string,
    patch: Partial<
      Pick<
        Bus,
        | 'currentLat'
        | 'currentLng'
        | 'speedKmh'
        | 'heading'
        | 'currentStopIndex'
        | 'routeProgress'
        | 'status'
        | 'tripStatus'
        | 'lastUpdatedAt'
      >
    >
  ) {
    const now = new Date().toISOString();
    let updatedBus: Bus | null = null;

    this.snapshot = {
      ...this.snapshot,
      buses: this.snapshot.buses.map((b) => {
        if (b.id !== busId) return b;
        updatedBus = {
          ...b,
          ...patch,
          lastUpdatedAt: patch.lastUpdatedAt ?? now,
        };
        return updatedBus;
      }),
    };
    // Không ghi đè toàn bộ appState/snapshot khi chỉ cập nhật GPS live (tránh ghi đè tuyến/trạm mới tạo từ thiết bị khác;
    // tọa độ GPS realtime giữa các thiết bị đã đồng bộ qua nhánh riêng buses/{busCode}/live)
    this.emit(true, false, false);

    // Giảm tần suất ghi DB Supabase (tối đa 1 lần mỗi 3 giây/xe) để tối ưu băng thông
    if (this.mode === 'supabase' && updatedBus) {
      const lastPush = this.lastSupabaseGpsPush.get(busId) ?? 0;
      if (Date.now() - lastPush > 3000) {
        this.lastSupabaseGpsPush.set(busId, Date.now());
        const target = updatedBus;
        const supabase = getSupabaseClient();
        if (supabase) {
          void this.syncToSupabase(async () => {
            await supabase
              .from('buses')
              .update(mapBusToDb(target))
              .eq('id', busId);
          });
        }
      }
    }
  }

  // ==========================================================================
  // CẢNH BÁO SỰ CỐ (INCIDENTS)
  // ==========================================================================
  public async reportIncident(input: IncidentFormInput): Promise<IncidentAlert | null> {
    const bus = this.snapshot.buses.find((b) => b.id === input.busId);
    if (!bus) return null;

    const route = this.snapshot.routes.find((r) => r.id === bus.routeId);
    const now = new Date().toISOString();

    const alert: IncidentAlert = {
      id: generateId('inc'),
      busId: bus.id,
      busPlate: bus.plateNumber,
      routeId: bus.routeId,
      routeName: route?.name ?? 'Chưa gắn tuyến',
      driverName: bus.driverName,
      type: input.type,
      severity: input.severity,
      title: input.title,
      description: input.description,
      lat: bus.currentLat,
      lng: bus.currentLng,
      locationName: input.locationName,
      status: 'open',
      createdAt: now,
      resolvedAt: null,
    };

    const nextBusStatus =
      input.severity === 'critical' || input.type === 'traffic_jam'
        ? 'delayed'
        : bus.status;

    this.snapshot = {
      ...this.snapshot,
      incidents: [alert, ...this.snapshot.incidents],
      buses: this.snapshot.buses.map((b) =>
        b.id === bus.id ? { ...b, status: nextBusStatus, lastUpdatedAt: now } : b
      ),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase.from('incidents').insert(mapIncidentToDb(alert));
        await supabase
          .from('buses')
          .update({ status: nextBusStatus, last_updated_at: now })
          .eq('id', bus.id);
      });
    }
    return alert;
  }

  public async resolveIncident(id: string): Promise<void> {
    const target = this.snapshot.incidents.find((i) => i.id === id);
    if (!target) return;
    const now = new Date().toISOString();

    this.snapshot = {
      ...this.snapshot,
      incidents: this.snapshot.incidents.map((i) =>
        i.id === id ? { ...i, status: 'resolved', resolvedAt: now } : i
      ),
      buses: this.snapshot.buses.map((b) =>
        b.id === target.busId && b.status === 'delayed'
          ? {
              ...b,
              status: b.tripStatus === 'in_progress' ? 'running' : 'idle',
              lastUpdatedAt: now,
            }
          : b
      ),
    };
    this.emit(true);

    const supabase = getSupabaseClient();
    if (supabase) {
      await this.syncToSupabase(async () => {
        await supabase
          .from('incidents')
          .update({ status: 'resolved', resolved_at: now })
          .eq('id', id);
      });
    }
  }
}

export const trackingStore = new TrackingStore();
