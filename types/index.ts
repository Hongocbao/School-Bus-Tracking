export type UserRole = 'admin' | 'driver' | 'parent';

export type BusStatus = 'running' | 'idle' | 'maintenance' | 'delayed';

export type TripStatus = 'not_started' | 'in_progress' | 'completed';

export type AttendanceStatus = 'waiting' | 'boarded' | 'dropped_off' | 'absent';

export type IncidentType =
  | 'traffic_jam'
  | 'breakdown'
  | 'weather'
  | 'medical'
  | 'off_route'
  | 'signal_lost'
  | 'overspeed'
  | 'unexpected_stop'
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
  /** True nếu điểm này do OSRM Gap-Bridging tự động nội suy bám đường khi xe bị mất sóng GPS tạm thời */
  interpolated?: boolean;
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

/** Chế độ kịch bản mô phỏng của Client thiết bị GPS trên xe */
export type BusSimAnomalyMode =
  | 'normal'
  | 'off_route'
  | 'disconnected'
  | 'overspeed'
  | 'unexpected_stop';

/** Thông tin đoạn đường thật & biển tốc độ cho phép (OpenStreetMap Overpass + Nominatim + TT38/2024 VN) */
export interface RoadSegmentInfo {
  roadName: string;
  address: string;
  highwayType: string;
  highwayLabel: string;
  speedLimitKmh: number;
  minSpeedKmh: number | null;
  slowTrafficKmh: number;
  speedLimitSource: 'osm_maxspeed' | 'vn_tt38_rule' | 'admin_zone';
  sourceLabel: string;
  /** Tên vùng giới hạn tốc độ riêng do Admin cấu hình (nếu xe đang ở trong vùng đó) */
  customZoneName?: string;
  lat: number;
  lng: number;
}

/** Vùng giới hạn tốc độ riêng do Quản trị viên cấu hình (VD: cổng trường 30 km/h) — ưu tiên cao hơn OSM */
export interface CustomSpeedZone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  speedLimitKmh: number;
  note?: string;
  isActive: boolean;
  createdAt: string;
}

export type SafetyEventType = 'overspeed' | 'unexpected_stop' | 'off_route';

/** Nhật ký sự kiện an toàn (vượt tốc độ / dừng bất chợt / lệch tuyến) phục vụ thống kê & xuất báo cáo */
export interface SafetyTelemetryEvent {
  id: string;
  type: SafetyEventType;
  busId: string;
  busCode: string;
  busPlate: string;
  driverName: string;
  routeName: string;
  lat: number;
  lng: number;
  roadName: string;
  address: string;
  speedKmh: number;
  speedLimitKmh: number;
  excessKmh: number;
  dwellDurationSec?: number;
  deviationMeters?: number;
  zoneName?: string;
  source: 'real_gps' | 'simulated';
  occurredAt: number;
}

export type SpeedComplianceState =
  | 'normal'
  | 'warning_overspeed'
  | 'overspeed'
  | 'underspeed_highway'
  | 'slow_traffic'
  | 'unexpected_stop'
  | 'stopped_at_stop'
  | 'idle';

export interface SpeedComplianceResult {
  state: SpeedComplianceState;
  speedKmh: number;
  limitKmh: number;
  deltaKmh: number;
  label: string;
  detail: string;
  severity: 'ok' | 'info' | 'warning' | 'danger';
}

export interface DetectedTripStop {
  id: string;
  startIndex: number;
  endIndex: number;
  lat: number;
  lng: number;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  kind: 'scheduled_stop' | 'unexpected_stop';
  matchedStopName: string | null;
  distanceToStopMeters: number | null;
}

/** Trạng thái kết nối GPS từ xe về server */
export type ConnectionHealthState = 'waiting' | 'online' | 'weak' | 'lost';

/** Kết quả đánh giá xe có đang bám tuyến hay lệch khỏi hành lang tuyến quy định */
export interface RouteDeviationResult {
  isOffRoute: boolean;
  deviationMeters: number;
  thresholdMeters: number;
  nearestPointOnRoute: GeoPoint | null;
  matchedCorridor: 'primary' | 'alternative' | 'none';
}

/** Kết quả đánh giá trạng thái kết nối & tín hiệu GPS gần nhất */
export interface ConnectionHealthResult {
  state: ConnectionHealthState;
  secondsAgo: number | null;
  isLost: boolean;
  label: string;
  lastUpdatedMs: number | null;
}

/** Nhật ký gói tin GPS Client thiết bị trên xe -> Server (/api/gps/telemetry) */
export interface TelemetryPacketLog {
  id: string;
  busId: string;
  busCode: string;
  plateNumber: string;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  timestamp: number;
  mode: BusSimAnomalyMode;
  serverOk: boolean;
  httpStatus: number | null;
  serverLatencyMs: number | null;
  deviationMeters: number | null;
  isOffRoute: boolean;
  note?: string;
}

export interface RouteAlternativePath {
  id: string;
  label: string;
  summary: string;
  distanceKm: number;
  durationMin: number;
  waypoints: GeoPoint[];
}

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
  /** Các phương án tuyến đường phụ / dự phòng (nét nhạt kiểu Google Maps) */
  alternativePaths?: RouteAlternativePath[];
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
  /** Điểm bắt đầu xuất bến của chuyến xe */
  isOrigin?: boolean;
  /** Điểm đích đến cuối tuyến (trường học / điểm trả cuối) */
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

export interface TripGpsQualityStats {
  /** Tỷ lệ % quãng đường có tín hiệu GPS thực tế (0 - 100) */
  gpsCoveragePct: number;
  /** Số khoảng mất sóng GPS đã được phát hiện & tự động nối bám đường */
  bridgedSegmentsCount: number;
  /** Tổng quãng đường (km) thuộc các đoạn mất GPS được tự động nối bù */
  bridgedDistanceKm: number;
  /** Thời gian mất tín hiệu GPS dài nhất (giây) trong chuyến */
  maxGapSec: number;
}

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
  /** Chỉ số chất lượng & tự động nối đoạn mất GPS của chuyến đi */
  gpsStats?: TripGpsQualityStats;
  /** Danh sách ID các đoạn chuyến gốc nếu chuyến này được gộp từ nhiều đoạn bị gián đoạn */
  stitchedFromIds?: string[];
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
  isOrigin?: boolean;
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

// ============================================================================
// ĐĂNG KÝ TÀI KHOẢN & DUYỆT HỒ SƠ (Phụ huynh / Tài xế -> Admin duyệt)
// ============================================================================
export type AccountApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type DriverLicenseClass = 'B2' | 'C' | 'D' | 'E';

export interface ParentRegistrationProfile {
  address: string;
  studentFullName: string;
  studentGrade: string;
  studentCode?: string;
  preferredRouteId: string;
  preferredStopId: string;
  notes?: string;
}

export interface DriverRegistrationProfile {
  nationalId: string; // CCCD 12 số
  licenseNumber: string; // Số GPLX
  licenseClass: DriverLicenseClass;
  yearsExperience: number;
  proposedPlateNumber?: string;
  address: string;
  notes?: string;
}

export interface RegisteredAccount {
  id: string;
  username: string;
  email: string;
  password: string;
  displayName: string;
  phone: string;
  role: 'driver' | 'parent';
  status: AccountApprovalStatus;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectionReason: string | null;
  /** ID xe được Admin phân công khi phê duyệt Tài xế */
  busId?: string;
  /** Danh sách ID học sinh gắn với Phụ huynh sau khi Admin phê duyệt */
  studentIds?: string[];
  parentProfile?: ParentRegistrationProfile;
  driverProfile?: DriverRegistrationProfile;
}

// ============================================================================
// LIÊN HỆ, HỖ TRỢ & TƯ VẤN TRỰC TUYẾN (Phụ huynh / Tài xế / Khách <-> Admin / Tài xế)
// ============================================================================
export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved';
export type SupportTicketTarget = 'admin' | 'driver';
export type SupportTicketCategory =
  | 'leave_request'
  | 'pickup_change'
  | 'route_consult'
  | 'driver_support'
  | 'registration_help'
  | 'feedback_urgent';

export interface SupportReply {
  id: string;
  senderName: string;
  senderRole: UserRole | 'guest';
  message: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  senderRole: UserRole | 'guest';
  senderName: string;
  senderPhone: string;
  senderEmail?: string;
  target: SupportTicketTarget;
  busId: string | null;
  busPlate?: string;
  studentId?: string;
  studentName?: string;
  category: SupportTicketCategory;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
  replies: SupportReply[];
}
