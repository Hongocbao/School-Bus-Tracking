export type UserRole = 'admin' | 'driver' | 'parent';

export type BusStatus = 'running' | 'idle' | 'maintenance' | 'delayed';

export type TripStatus = 'not_started' | 'in_progress' | 'completed';

export type AttendanceStatus = 'waiting' | 'boarded' | 'dropped_off' | 'absent';

export type IncidentType =
  | 'traffic_jam'
  | 'breakdown'
  | 'weather'
  | 'medical'
  | 'other';

export type IncidentSeverity = 'low' | 'medium' | 'critical';

export type IncidentStatus = 'open' | 'resolved';

export type RouteShift = 'morning' | 'afternoon';

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Schema chuẩn phát tọa độ GPS trực tiếp theo Skill live-gps-bus-tracking */
export type LiveGpsStatus = 'running' | 'stopped' | 'completed' | 'offline';

export interface LiveGpsPayload {
  busId: string;
  tripId: string;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracy: number;
  status: LiveGpsStatus;
  updatedAt: number; // Unix timestamp ms
}

export interface GpsTrailPoint {
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracy: number;
  updatedAt: number;
}

export interface GpsFilterStats {
  totalReceived: number;
  acceptedCount: number;
  rejectedAccuracy: number;
  rejectedJitter: number;
  rejectedSpike: number;
  lastRejectReason: string | null;
}

export type LiveTransportMode = 'firebase' | 'demo_local';

export interface BusRoute {
  id: string;
  code: string;
  name: string;
  description: string;
  color: string;
  shift: RouteShift;
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  waypoints: GeoPoint[];
  isActive: boolean;
}

export interface Stop {
  id: string;
  routeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  orderIndex: number;
  scheduledTime: string; // HH:mm
  isSchool?: boolean;
}

export interface Bus {
  id: string;
  plateNumber: string;
  name: string;
  capacity: number;
  driverName: string;
  driverPhone: string;
  routeId: string | null;
  status: BusStatus;
  tripStatus: TripStatus;
  currentLat: number;
  currentLng: number;
  speedKmh: number;
  heading: number;
  currentStopIndex: number;
  /** Tiến độ dọc theo chuỗi tọa độ tuyến đường (0 -> 1) */
  routeProgress: number;
  tripStartedAt: string | null;
  lastUpdatedAt: string;
}

export interface Student {
  id: string;
  studentCode: string;
  fullName: string;
  grade: string;
  parentName: string;
  parentPhone: string;
  routeId: string;
  stopId: string;
  attendanceStatus: AttendanceStatus;
  boardedAt: string | null;
  droppedOffAt: string | null;
  notes?: string;
}

export interface AttendanceLog {
  id: string;
  studentId: string;
  studentName: string;
  busId: string;
  busPlate: string;
  status: AttendanceStatus;
  timestamp: string;
  stopName: string;
  note?: string;
  recordedBy: string;
}

export interface IncidentAlert {
  id: string;
  busId: string;
  busPlate: string;
  routeId: string | null;
  routeName: string;
  driverName: string;
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  description: string;
  lat: number;
  lng: number;
  locationName: string;
  status: IncidentStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface EtaInfo {
  distanceKm: number;
  etaMinutes: number;
  statusLabel: string;
  arrived: boolean;
  passed: boolean;
}

export interface TripStopArrival {
  stopId: string;
  stopName: string;
  orderIndex: number;
  scheduledTime: string;
  arrivedAt: number | null; // Unix timestamp ms khi xe đi qua trạm
  distanceMeters: number;
  speedKmhAtPass: number;
}

export type TripRecordSource = 'real_gps' | 'simulated' | 'sample';

export interface CompletedTripRecord {
  id: string;
  busId: string;
  busCode: string;
  busPlate: string;
  driverName: string;
  routeId: string | null;
  routeName: string;
  routeColor: string;
  shift: RouteShift;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  totalDistanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  pointsCount: number;
  source: TripRecordSource;
  attendanceSummary: {
    total: number;
    boarded: number;
    droppedOff: number;
    absent: number;
  };
  stopArrivals: TripStopArrival[];
  path: GpsTrailPoint[];
}

export interface CustomMapStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  orderIndex: number;
  createdAt: number;
}

export type EtaSpeedSource = 'live_gps' | 'trip_avg' | 'manual_estimate';

export interface StopEtaEstimate {
  stopId: string;
  stopName: string;
  orderIndex: number;
  lat: number;
  lng: number;
  isCustom?: boolean;
  isSchool?: boolean;
  scheduledTime?: string;
  distanceKm: number;
  distanceMeters: number;
  etaMinutes: number;
  estimatedArrivalTime: string; // HH:mm
  speedUsedKmh: number;
  speedSource: EtaSpeedSource;
  status: 'passed' | 'arriving' | 'upcoming';
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
}

export type BackendMode = 'supabase' | 'demo_local';

export interface TrackingSnapshot {
  buses: Bus[];
  routes: BusRoute[];
  stops: Stop[];
  students: Student[];
  attendanceLogs: AttendanceLog[];
  incidents: IncidentAlert[];
  lastUpdatedAt: string;
}

// Form payloads
export interface BusFormInput {
  plateNumber: string;
  name: string;
  capacity: number;
  driverName: string;
  driverPhone: string;
  routeId: string | null;
  status: BusStatus;
}

export interface RouteFormInput {
  code: string;
  name: string;
  description: string;
  color: string;
  shift: RouteShift;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export interface StopFormInput {
  routeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  orderIndex: number;
  scheduledTime: string;
  isSchool?: boolean;
}

export interface StudentFormInput {
  studentCode: string;
  fullName: string;
  grade: string;
  parentName: string;
  parentPhone: string;
  routeId: string;
  stopId: string;
  attendanceStatus: AttendanceStatus;
  notes?: string;
}

export interface IncidentFormInput {
  busId: string;
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  description: string;
  locationName: string;
}
