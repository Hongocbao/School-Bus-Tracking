import {
  AttendanceLog,
  Bus,
  BusRoute,
  GeoPoint,
  IncidentAlert,
  Stop,
  Student,
} from '@/types';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function mapRouteFromDb(row: any): BusRoute {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description ?? '',
    color: row.color ?? '#2563EB',
    shift: row.shift ?? 'morning',
    startTime: row.start_time ?? '06:30',
    endTime: row.end_time ?? '07:20',
    waypoints: Array.isArray(row.waypoints) ? (row.waypoints as GeoPoint[]) : [],
    isActive: Boolean(row.is_active),
  };
}

export function mapRouteToDb(route: BusRoute) {
  return {
    id: route.id,
    code: route.code,
    name: route.name,
    description: route.description,
    color: route.color,
    shift: route.shift,
    start_time: route.startTime,
    end_time: route.endTime,
    waypoints: route.waypoints,
    is_active: route.isActive,
  };
}

export function mapStopFromDb(row: any): Stop {
  return {
    id: row.id,
    routeId: row.route_id,
    name: row.name,
    address: row.address ?? '',
    lat: Number(row.lat),
    lng: Number(row.lng),
    orderIndex: Number(row.order_index ?? 1),
    scheduledTime: row.scheduled_time ?? '06:30',
    isSchool: Boolean(row.is_school),
  };
}

export function mapStopToDb(stop: Stop) {
  return {
    id: stop.id,
    route_id: stop.routeId,
    name: stop.name,
    address: stop.address,
    lat: stop.lat,
    lng: stop.lng,
    order_index: stop.orderIndex,
    scheduled_time: stop.scheduledTime,
    is_school: Boolean(stop.isSchool),
  };
}

export function mapBusFromDb(row: any): Bus {
  return {
    id: row.id,
    plateNumber: row.plate_number,
    name: row.name,
    capacity: Number(row.capacity ?? 16),
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    routeId: row.route_id ?? null,
    status: row.status ?? 'idle',
    tripStatus: row.trip_status ?? 'not_started',
    currentLat: Number(row.current_lat ?? 10.7881),
    currentLng: Number(row.current_lng ?? 106.7026),
    speedKmh: Number(row.speed_kmh ?? 0),
    heading: Number(row.heading ?? 0),
    currentStopIndex: Number(row.current_stop_index ?? 0),
    routeProgress: Number(row.route_progress ?? 0),
    tripStartedAt: row.trip_started_at ?? null,
    lastUpdatedAt: row.last_updated_at ?? new Date().toISOString(),
  };
}

export function mapBusToDb(bus: Bus) {
  return {
    id: bus.id,
    plate_number: bus.plateNumber,
    name: bus.name,
    capacity: bus.capacity,
    driver_name: bus.driverName,
    driver_phone: bus.driverPhone,
    route_id: bus.routeId,
    status: bus.status,
    trip_status: bus.tripStatus,
    current_lat: bus.currentLat,
    current_lng: bus.currentLng,
    speed_kmh: bus.speedKmh,
    heading: bus.heading,
    current_stop_index: bus.currentStopIndex,
    route_progress: bus.routeProgress,
    trip_started_at: bus.tripStartedAt,
    last_updated_at: bus.lastUpdatedAt,
  };
}

export function mapStudentFromDb(row: any): Student {
  return {
    id: row.id,
    studentCode: row.student_code,
    fullName: row.full_name,
    grade: row.grade,
    parentName: row.parent_name,
    parentPhone: row.parent_phone,
    routeId: row.route_id,
    stopId: row.stop_id,
    attendanceStatus: row.attendance_status ?? 'waiting',
    boardedAt: row.boarded_at ?? null,
    droppedOffAt: row.dropped_off_at ?? null,
    notes: row.notes ?? '',
  };
}

export function mapStudentToDb(student: Student) {
  return {
    id: student.id,
    student_code: student.studentCode,
    full_name: student.fullName,
    grade: student.grade,
    parent_name: student.parentName,
    parent_phone: student.parentPhone,
    route_id: student.routeId,
    stop_id: student.stopId,
    attendance_status: student.attendanceStatus,
    boarded_at: student.boardedAt,
    dropped_off_at: student.droppedOffAt,
    notes: student.notes ?? '',
  };
}

export function mapAttendanceLogFromDb(row: any): AttendanceLog {
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name,
    busId: row.bus_id,
    busPlate: row.bus_plate,
    status: row.status,
    timestamp: row.timestamp,
    stopName: row.stop_name ?? '',
    note: row.note ?? '',
    recordedBy: row.recorded_by ?? '',
  };
}

export function mapAttendanceLogToDb(log: AttendanceLog) {
  return {
    id: log.id,
    student_id: log.studentId,
    student_name: log.studentName,
    bus_id: log.busId,
    bus_plate: log.busPlate,
    status: log.status,
    timestamp: log.timestamp,
    stop_name: log.stopName,
    note: log.note ?? '',
    recorded_by: log.recordedBy,
  };
}

export function mapIncidentFromDb(row: any): IncidentAlert {
  return {
    id: row.id,
    busId: row.bus_id,
    busPlate: row.bus_plate,
    routeId: row.route_id ?? null,
    routeName: row.route_name ?? '',
    driverName: row.driver_name,
    type: row.type,
    severity: row.severity,
    title: row.title,
    description: row.description,
    lat: Number(row.lat),
    lng: Number(row.lng),
    locationName: row.location_name ?? '',
    status: row.status ?? 'open',
    createdAt: row.created_at,
    resolvedAt: row.resolved_at ?? null,
  };
}

export function mapIncidentToDb(incident: IncidentAlert) {
  return {
    id: incident.id,
    bus_id: incident.busId,
    bus_plate: incident.busPlate,
    route_id: incident.routeId,
    route_name: incident.routeName,
    driver_name: incident.driverName,
    type: incident.type,
    severity: incident.severity,
    title: incident.title,
    description: incident.description,
    lat: incident.lat,
    lng: incident.lng,
    location_name: incident.locationName,
    status: incident.status,
    created_at: incident.createdAt,
    resolved_at: incident.resolvedAt,
  };
}
