'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus as BusIcon,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Crosshair,
  Gauge,
  Map as MapIcon,
  MapPin,
  Navigation,
  Pause,
  Phone,
  Play,
  School,
  Search,
  Send,
  Square,
  UserCheck,
  UserMinus,
  UserX,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import {
  AttendanceStatus,
  IncidentSeverity,
  IncidentType,
} from '@/types';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  cn,
  formatPhone,
  formatRelativeMinutes,
  formatTime,
  INCIDENT_SEVERITY_META,
  INCIDENT_TYPE_META,
  TRIP_STATUS_META,
} from '@/lib/utils';
import { extractFieldErrors, incidentFormSchema } from '@/lib/validators';
import { BusMap } from '@/components/map/BusMap';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SimulationSpeed } from '@/services';

type DriverTab = 'trip' | 'attendance' | 'map' | 'incident';

const QUICK_INCIDENTS: {
  type: IncidentType;
  label: string;
  defaultTitle: string;
  defaultSeverity: IncidentSeverity;
}[] = [
  {
    type: 'traffic_jam',
    label: 'Kẹt xe',
    defaultTitle: 'Kẹt xe kéo dài trên tuyến đường đón học sinh',
    defaultSeverity: 'medium',
  },
  {
    type: 'breakdown',
    label: 'Hỏng xe',
    defaultTitle: 'Xe gặp sự cố kỹ thuật cần hỗ trợ ngay',
    defaultSeverity: 'critical',
  },
  {
    type: 'weather',
    label: 'Mưa ngập',
    defaultTitle: 'Thời tiết mưa lớn, đường ngập di chuyển chậm',
    defaultSeverity: 'medium',
  },
  {
    type: 'medical',
    label: 'Y tế HS',
    defaultTitle: 'Học sinh có dấu hiệu mệt / cần hỗ trợ y tế',
    defaultSeverity: 'critical',
  },
  {
    type: 'other',
    label: 'Sự cố khác',
    defaultTitle: 'Thông báo sự cố phát sinh trên chuyến đi',
    defaultSeverity: 'low',
  },
];

export function DriverApp() {
  const {
    snapshot,
    simRunning,
    simSpeed,
    simTargetBusId,
    toggleSimulation,
    setSimSpeed,
    startTrip,
    endTrip,
    markAttendance,
    reportIncident,
    updateBusGps,
    pushToast,
  } = useTracking();

  const [selectedBusId, setSelectedBusId] = useState<string>(
    snapshot.buses[0]?.id ?? ''
  );
  const [activeTab, setActiveTab] = useState<DriverTab>('trip');
  const [confirmEndTrip, setConfirmEndTrip] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Attendance filter
  const [studentSearch, setStudentSearch] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState<'all' | AttendanceStatus>('all');

  // Incident form state
  const [incType, setIncType] = useState<IncidentType>('traffic_jam');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('medium');
  const [incTitle, setIncTitle] = useState(QUICK_INCIDENTS[0].defaultTitle);
  const [incLocation, setIncLocation] = useState('');
  const [incDescription, setIncDescription] = useState('');
  const [incErrors, setIncErrors] = useState<Record<string, string>>({});
  const [sendingInc, setSendingInc] = useState(false);

  const bus =
    snapshot.buses.find((b) => b.id === selectedBusId) ?? snapshot.buses[0];

  const route = snapshot.routes.find((r) => r.id === bus?.routeId);
  const routeStops = useMemo(() => {
    if (!bus?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === bus.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, bus?.routeId]);

  const routeStudents = useMemo(() => {
    if (!bus?.routeId) return [];
    return snapshot.students.filter((s) => s.routeId === bus.routeId);
  }, [snapshot.students, bus?.routeId]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return routeStudents.filter((s) => {
      if (attendanceFilter !== 'all' && s.attendanceStatus !== attendanceFilter) {
        return false;
      }
      if (!q) return true;
      const stop = routeStops.find((st) => st.id === s.stopId);
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.grade.toLowerCase().includes(q) ||
        (stop?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [routeStudents, attendanceFilter, studentSearch, routeStops]);

  const busIncidents = useMemo(
    () => snapshot.incidents.filter((i) => i.busId === bus?.id),
    [snapshot.incidents, bus?.id]
  );

  const currentStop = routeStops[bus?.currentStopIndex ?? 0];
  const isThisBusSimulating =
    simRunning && (simTargetBusId === null || simTargetBusId === bus?.id);

  if (!bus) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 text-center text-sm text-slate-500">
        Hiện chưa có xe buýt nào trong hệ thống. Vui lòng thêm xe tại trang Quản trị viên.
      </div>
    );
  }

  const busStatusMeta = BUS_STATUS_META[bus.status];
  const tripStatusMeta = TRIP_STATUS_META[bus.tripStatus];

  const countWaiting = routeStudents.filter(
    (s) => s.attendanceStatus === 'waiting'
  ).length;
  const countBoarded = routeStudents.filter(
    (s) => s.attendanceStatus === 'boarded'
  ).length;
  const countDropped = routeStudents.filter(
    (s) => s.attendanceStatus === 'dropped_off'
  ).length;
  const countAbsent = routeStudents.filter(
    (s) => s.attendanceStatus === 'absent'
  ).length;

  const handleUseRealGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      pushToast({
        type: 'error',
        title: 'Trình duyệt không hỗ trợ GPS',
        description: 'Vui lòng dùng nút Mô phỏng xe chạy (Simulate GPS) để thử nghiệm.',
      });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const speedKmh = pos.coords.speed
          ? Math.max(0, Math.round(pos.coords.speed * 3.6))
          : 20;
        updateBusGps(bus.id, pos.coords.latitude, pos.coords.longitude, speedKmh);
        pushToast({
          type: 'success',
          title: 'Đã cập nhật tọa độ GPS thiết bị thật',
          description: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`,
        });
      },
      () => {
        setLocatingGps(false);
        pushToast({
          type: 'error',
          title: 'Không thể truy cập vị trí GPS',
          description:
            'Hãy cấp quyền vị trí trên trình duyệt hoặc dùng nút Mô phỏng xe chạy.',
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleIncidentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const locationText =
      incLocation.trim() ||
      (currentStop
        ? `Gần trạm ${currentStop.name}`
        : `${bus.currentLat.toFixed(4)}, ${bus.currentLng.toFixed(4)}`);

    const parsed = incidentFormSchema.safeParse({
      busId: bus.id,
      type: incType,
      severity: incSeverity,
      title: incTitle,
      description: incDescription,
      locationName: locationText,
    });

    if (!parsed.success) {
      setIncErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Chưa thể gửi cảnh báo sự cố',
        description: 'Vui lòng kiểm tra lại tiêu đề và nội dung mô tả.',
      });
      return;
    }

    setSendingInc(true);
    try {
      await reportIncident(parsed.data);
      setIncDescription('');
      setIncErrors({});
    } finally {
      setSendingInc(false);
    }
  };

  return (
    <div className="mx-auto min-h-[calc(100vh-4.5rem)] max-w-lg px-3 pt-4 pb-24 sm:px-4">
      {/* Header chọn tài xế / xe buýt */}
      <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Ứng dụng Tài xế • Mobile-First
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
              busStatusMeta.bg,
              busStatusMeta.text,
              busStatusMeta.border
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', busStatusMeta.dot)} />
            {busStatusMeta.label}
          </span>
        </div>

        <div className="mt-2.5">
          <label
            htmlFor="driver-bus-select"
            className="mb-1 block text-xs font-semibold text-slate-600"
          >
            Chọn ca làm việc / Xe phụ trách
          </label>
          <select
            id="driver-bus-select"
            value={bus.id}
            onChange={(e) => setSelectedBusId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
          >
            {snapshot.buses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.plateNumber} — TX. {b.driverName}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
          <span className="truncate font-medium">
            {route?.name ?? 'Chưa phân tuyến'}
          </span>
          <span className="shrink-0 font-mono font-bold text-slate-800">
            {route?.startTime} – {route?.endTime}
          </span>
        </div>
      </div>

      {/* TAB 1: ĐIỀU KHIỂN CHUYẾN ĐI */}
      {activeTab === 'trip' && (
        <div className="space-y-4">
          {/* Card điều khiển Bắt đầu / Kết thúc chuyến */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-md">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span
                  className={cn(
                    'inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                    tripStatusMeta.bg,
                    tripStatusMeta.text,
                    tripStatusMeta.border
                  )}
                >
                  {tripStatusMeta.label}
                </span>
                <h1 className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-white">
                  {bus.plateNumber}
                </h1>
                <p className="text-xs text-slate-300">{bus.name}</p>
              </div>
              <div className="rounded-xl bg-slate-800 px-3 py-2 text-right">
                <p className="text-[10px] font-semibold uppercase text-slate-400">
                  Tốc độ
                </p>
                <p className="font-mono text-lg font-extrabold text-amber-400">
                  {bus.speedKmh} <span className="text-xs font-normal">km/h</span>
                </p>
              </div>
            </div>

            {/* Chỉ số nhanh */}
            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-800/80 p-3 text-center">
              <div>
                <p className="text-[11px] text-slate-400">Trên xe</p>
                <p className="text-lg font-extrabold text-emerald-400">
                  {countBoarded}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Chờ đón</p>
                <p className="text-lg font-extrabold text-amber-400">
                  {countWaiting}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Tiến độ</p>
                <p className="font-mono text-lg font-extrabold text-white">
                  {Math.round(bus.routeProgress * 100)}%
                </p>
              </div>
            </div>

            {/* Nút hành động chính (lớn, dễ chạm bằng ngón cái) */}
            <div className="mt-4 grid grid-cols-1 gap-2.5">
              {bus.tripStatus !== 'in_progress' ? (
                <button
                  type="button"
                  onClick={() => void startTrip(bus.id)}
                  className="flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3.5 text-base font-extrabold text-slate-950 shadow-sm transition hover:bg-emerald-400 active:scale-[0.99]"
                >
                  <Play className="h-5 w-5 fill-current" />
                  <span>
                    {bus.tripStatus === 'completed'
                      ? 'Khởi động chuyến mới'
                      : 'Bắt đầu chuyến xe'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmEndTrip(true)}
                  className="flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3.5 text-base font-extrabold text-white shadow-sm transition hover:bg-rose-500 active:scale-[0.99]"
                >
                  <Square className="h-5 w-5 fill-current" />
                  <span>Kết thúc chuyến tại trường</span>
                </button>
              )}

              {/* Điều khiển GPS Mô phỏng & GPS thật */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => toggleSimulation(bus.id)}
                  className={cn(
                    'flex min-h-12 items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-bold transition',
                    isThisBusSimulating
                      ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                      : 'bg-slate-800 text-amber-300 ring-1 ring-amber-400/40 hover:bg-slate-700'
                  )}
                >
                  {isThisBusSimulating ? (
                    <>
                      <Pause className="h-4 w-4" />
                      <span>Dừng mô phỏng GPS</span>
                    </>
                  ) : (
                    <>
                      <Navigation className="h-4 w-4" />
                      <span>Mô phỏng xe chạy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleUseRealGps}
                  disabled={locatingGps}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800 px-3.5 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-60"
                >
                  <Crosshair className="h-4 w-4 text-sky-400" />
                  <span>
                    {locatingGps ? 'Đang định vị...' : 'Lấy GPS thiết bị'}
                  </span>
                </button>
              </div>

              {isThisBusSimulating && (
                <div className="flex items-center justify-between rounded-xl bg-slate-800/90 px-3.5 py-2 text-xs">
                  <span className="text-slate-300">Tốc độ mô phỏng GPS:</span>
                  <div className="flex gap-1">
                    {([1, 2, 5] as SimulationSpeed[]).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setSimSpeed(spd)}
                        className={cn(
                          'rounded-lg px-2.5 py-1 font-bold',
                          simSpeed === spd
                            ? 'bg-amber-500 text-slate-950'
                            : 'text-slate-300 hover:bg-slate-700'
                        )}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Danh sách trạm trên hành trình */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Lộ trình các trạm dừng ({routeStops.length})
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('attendance')}
                className="text-xs font-bold text-amber-700 hover:underline"
              >
                Mở điểm danh →
              </button>
            </div>

            <div className="space-y-3">
              {routeStops.map((stop, idx) => {
                const isPassed = idx < bus.currentStopIndex;
                const isCurrent =
                  idx === bus.currentStopIndex &&
                  bus.tripStatus === 'in_progress';
                const stopStudents = routeStudents.filter(
                  (s) => s.stopId === stop.id
                );

                return (
                  <div
                    key={stop.id}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border p-3 transition',
                      isCurrent
                        ? 'border-amber-400 bg-amber-50/70'
                        : isPassed
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-100 bg-slate-50/50'
                    )}
                  >
                    <div
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                        stop.isSchool
                          ? 'bg-slate-900 text-amber-400'
                          : isPassed
                            ? 'bg-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-200 text-slate-700'
                      )}
                    >
                      {stop.isSchool ? (
                        <School className="h-4 w-4" />
                      ) : isPassed ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        stop.orderIndex
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {stop.name}
                        </p>
                        <span className="shrink-0 font-mono text-xs font-semibold text-slate-500">
                          {stop.scheduledTime}
                        </span>
                      </div>
                      <p className="truncate text-xs text-slate-500">
                        {stop.address}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                        {isCurrent && (
                          <span className="rounded-full bg-amber-200 px-2 py-0.5 font-bold text-amber-900">
                            Trạm kế tiếp
                          </span>
                        )}
                        {isPassed && (
                          <span className="font-semibold text-emerald-700">
                            Đã đi qua
                          </span>
                        )}
                        {!stop.isSchool && (
                          <span className="font-semibold text-slate-600">
                            {stopStudents.length} học sinh tại trạm
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ĐIỂM DANH HỌC SINH LÊN / XUỐNG XE */}
      {activeTab === 'attendance' && (
        <div className="space-y-4">
          {/* Bộ đếm nhanh */}
          <div className="grid grid-cols-4 gap-2">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-amber-800">
                {countWaiting}
              </p>
              <p className="text-[11px] font-semibold text-amber-900">
                Chờ đón
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-emerald-700">
                {countBoarded}
              </p>
              <p className="text-[11px] font-semibold text-emerald-800">
                Lên xe
              </p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-2.5 text-center">
              <p className="text-lg font-extrabold text-blue-700">
                {countDropped}
              </p>
              <p className="text-[11px] font-semibold text-blue-800">
                Xuống xe
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-100 p-2.5 text-center">
              <p className="text-lg font-extrabold text-slate-700">
                {countAbsent}
              </p>
              <p className="text-[11px] font-semibold text-slate-600">Vắng</p>
            </div>
          </div>

          {/* Tìm kiếm & Lọc trạng thái */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Tìm tên học sinh, lớp hoặc trạm đón..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-9 text-sm outline-none focus:border-amber-500 focus:bg-white"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'waiting', label: 'Chờ đón' },
                  { id: 'boarded', label: 'Trên xe' },
                  { id: 'dropped_off', label: 'Đã xuống' },
                  { id: 'absent', label: 'Vắng' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAttendanceFilter(tab.id)}
                  className={cn(
                    'shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition',
                    attendanceFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Danh sách thẻ học sinh dễ chạm 1 tay */}
          <div className="space-y-3">
            {filteredStudents.map((stu) => {
              const stop = routeStops.find((s) => s.id === stu.stopId);
              const meta = ATTENDANCE_STATUS_META[stu.attendanceStatus];

              return (
                <div
                  key={stu.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">
                          {stu.fullName}
                        </h3>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {stu.grade}
                        </span>
                      </div>
                      <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          Trạm: <strong>{stop?.name ?? 'Chưa gắn trạm'}</strong>
                        </span>
                      </p>
                      <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                        <span>PH: {stu.parentName}</span>
                        <a
                          href={`tel:${stu.parentPhone}`}
                          className="inline-flex items-center gap-1 font-semibold text-blue-700"
                        >
                          <Phone className="h-3 w-3" />
                          {formatPhone(stu.parentPhone)}
                        </a>
                      </div>
                      {stu.notes && (
                        <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
                          Lưu ý: {stu.notes}
                        </p>
                      )}
                    </div>

                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold',
                        meta.bg,
                        meta.text,
                        meta.border
                      )}
                    >
                      {meta.shortLabel}
                    </span>
                  </div>

                  {/* 3 nút điểm danh chạm nhanh >= 44px */}
                  <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() =>
                        void markAttendance({
                          studentId: stu.id,
                          busId: bus.id,
                          status: 'boarded',
                          recordedBy: bus.driverName,
                          note: 'Tài xế xác nhận đã lên xe',
                        })
                      }
                      className={cn(
                        'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition active:scale-95',
                        stu.attendanceStatus === 'boarded'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      )}
                    >
                      <UserCheck className="h-4 w-4" />
                      <span>Lên xe</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void markAttendance({
                          studentId: stu.id,
                          busId: bus.id,
                          status: 'dropped_off',
                          recordedBy: bus.driverName,
                          note: 'Tài xế xác nhận đã xuống xe an toàn',
                        })
                      }
                      className={cn(
                        'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition active:scale-95',
                        stu.attendanceStatus === 'dropped_off'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                      )}
                    >
                      <UserMinus className="h-4 w-4" />
                      <span>Xuống xe</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void markAttendance({
                          studentId: stu.id,
                          busId: bus.id,
                          status: 'absent',
                          recordedBy: bus.driverName,
                          note: 'Học sinh không có mặt tại trạm đón',
                        })
                      }
                      className={cn(
                        'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition active:scale-95',
                        stu.attendanceStatus === 'absent'
                          ? 'bg-slate-700 text-white shadow-xs'
                          : 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      )}
                    >
                      <UserX className="h-4 w-4" />
                      <span>Vắng</span>
                    </button>
                  </div>

                  {(stu.boardedAt || stu.droppedOffAt) && (
                    <p className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {stu.boardedAt && (
                        <span>Lên xe lúc {formatTime(stu.boardedAt)}</span>
                      )}
                      {stu.droppedOffAt && (
                        <span>• Xuống xe lúc {formatTime(stu.droppedOffAt)}</span>
                      )}
                    </p>
                  )}
                </div>
              );
            })}

            {filteredStudents.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                Không có học sinh nào khớp với bộ lọc.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: BẢN ĐỒ DẪN ĐƯỜNG */}
      {activeTab === 'map' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <Gauge className="h-4 w-4 text-amber-600" />
              <span>
                Tốc độ: <strong className="font-mono">{bus.speedKmh} km/h</strong>
              </span>
              <span className="text-slate-300">|</span>
              <span className="truncate font-semibold text-slate-800">
                Đích kế: {currentStop?.name ?? '--'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => toggleSimulation(bus.id)}
              className={cn(
                'rounded-xl px-3 py-1.5 text-xs font-bold transition',
                isThisBusSimulating
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-500 text-slate-950'
              )}
            >
              {isThisBusSimulating ? 'Dừng GPS' : 'Mô phỏng GPS'}
            </button>
          </div>

          <BusMap
            buses={[bus]}
            routes={route ? [route] : []}
            stops={routeStops}
            students={routeStudents}
            incidents={busIncidents}
            selectedBusId={bus.id}
            followSelectedBus
            heightClassName="h-[460px]"
          />
        </div>
      )}

      {/* TAB 4: GỬI CẢNH BÁO SỰ CỐ */}
      {activeTab === 'incident' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleIncidentSubmit(e)}
            className="space-y-4 rounded-2xl border border-rose-200 bg-white p-5 shadow-2xs"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Báo cáo sự cố khẩn cấp
                </h2>
                <p className="text-xs text-slate-500">
                  Thông báo sẽ gửi ngay đến Quản trị viên & Phụ huynh tuyến {route?.code}.
                </p>
              </div>
            </div>

            {/* Loại sự cố chạm nhanh */}
            <div>
              <label className="mb-2 block text-xs font-bold text-slate-700">
                Loại sự cố
              </label>
              <div className="flex flex-wrap gap-2">
                {QUICK_INCIDENTS.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setIncType(item.type);
                      setIncTitle(item.defaultTitle);
                      setIncSeverity(item.defaultSeverity);
                      setIncErrors((p) => ({ ...p, title: '' }));
                    }}
                    className={cn(
                      'rounded-xl border px-3 py-2 text-xs font-bold transition',
                      incType === item.type
                        ? 'border-rose-500 bg-rose-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Mức độ nghiêm trọng */}
            <div>
              <label className="mb-2 block text-xs font-bold text-slate-700">
                Mức độ khẩn cấp
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'low', label: 'Thấp' },
                    { id: 'medium', label: 'Cần lưu ý' },
                    { id: 'critical', label: 'Khẩn cấp' },
                  ] as const
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setIncSeverity(lvl.id)}
                    className={cn(
                      'min-h-10 rounded-xl border text-xs font-bold transition',
                      incSeverity === lvl.id
                        ? lvl.id === 'critical'
                          ? 'border-rose-600 bg-rose-600 text-white'
                          : lvl.id === 'medium'
                            ? 'border-amber-500 bg-amber-500 text-slate-950'
                            : 'border-sky-600 bg-sky-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    )}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tiêu đề cảnh báo <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={incTitle}
                onChange={(e) => {
                  setIncTitle(e.target.value);
                  setIncErrors((p) => ({ ...p, title: '' }));
                }}
                placeholder="VD: Kẹt xe tại Ngã tư Hàng Xanh"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
              {incErrors.title && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {incErrors.title}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Vị trí xảy ra sự cố
              </label>
              <input
                type="text"
                value={incLocation}
                onChange={(e) => setIncLocation(e.target.value)}
                placeholder={
                  currentStop
                    ? `Mặc định: Gần trạm ${currentStop.name}`
                    : 'Nhập tên đường hoặc giao lộ...'
                }
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Mô tả chi tiết tình huống <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={incDescription}
                onChange={(e) => {
                  setIncDescription(e.target.value);
                  setIncErrors((p) => ({ ...p, description: '' }));
                }}
                placeholder="Mô tả nguyên nhân, thời gian dự kiến trễ và tình trạng an toàn của học sinh..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200"
              />
              {incErrors.description && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {incErrors.description}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={sendingInc}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>
                {sendingInc ? 'Đang gửi cảnh báo...' : 'Gửi cảnh báo sự cố ngay'}
              </span>
            </button>
          </form>

          {/* Lịch sử cảnh báo của xe này */}
          {busIncidents.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                Lịch sử cảnh báo của xe {bus.plateNumber}
              </h3>
              <div className="space-y-2.5">
                {busIncidents.map((inc) => {
                  const sev = INCIDENT_SEVERITY_META[inc.severity];
                  return (
                    <div
                      key={inc.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                            sev.bg,
                            sev.text,
                            sev.border
                          )}
                        >
                          {INCIDENT_TYPE_META[inc.type].label}
                        </span>
                        <span className="text-slate-400">
                          {formatRelativeMinutes(inc.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 font-bold text-slate-900">
                        {inc.title}
                      </p>
                      <p className="mt-0.5 text-slate-600">{inc.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Thanh điều hướng dưới cùng kiểu Mobile App */}
      <nav
        aria-label="Điều hướng ứng dụng tài xế"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1 px-2 py-1.5">
          {[
            { id: 'trip', label: 'Chuyến đi', icon: BusIcon },
            {
              id: 'attendance',
              label: 'Điểm danh',
              icon: ClipboardCheck,
              badge: countWaiting,
            },
            { id: 'map', label: 'Bản đồ', icon: MapIcon },
            { id: 'incident', label: 'Sự cố', icon: AlertTriangle },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id as DriverTab)}
                className={cn(
                  'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold transition',
                  active
                    ? 'bg-slate-900 text-amber-400'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                )}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="absolute top-1 right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-slate-950">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <ConfirmDialog
        open={confirmEndTrip}
        onClose={() => setConfirmEndTrip(false)}
        onConfirm={() => void endTrip(bus.id)}
        title="Kết thúc chuyến xe tại trường?"
        description={`Tất cả ${countBoarded} học sinh đang ở trạng thái "Đã lên xe" trên xe ${bus.plateNumber} sẽ được tự động xác nhận "Đã xuống xe an toàn" tại trường.`}
        confirmLabel="Xác nhận kết thúc chuyến"
        variant="primary"
      />
    </div>
  );
}
