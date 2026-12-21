'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  Gauge,
  GraduationCap,
  MapPin,
  Navigation,
  Pause,
  Phone,
  Play,
  School,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { calculateEtaToStop } from '@/services';
import { SCHOOL_INFO } from '@/data/mock';
import { BusMap } from '@/components/map/BusMap';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  cn,
  formatPhone,
  formatRelativeMinutes,
  formatTime,
  INCIDENT_SEVERITY_META,
} from '@/lib/utils';

export function ParentApp() {
  const {
    snapshot,
    simRunning,
    simTargetBusId,
    toggleSimulation,
  } = useTracking();

  // Mặc định chọn bé Trần Minh Anh (đang chờ đón trên tuyến 01) để phụ huynh thấy ngay ETA trực quan!
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    snapshot.students.find((s) => s.id === 'stu-02')?.id ??
      snapshot.students[0]?.id ??
      ''
  );

  const student =
    snapshot.students.find((s) => s.id === selectedStudentId) ??
    snapshot.students[0];

  const route = snapshot.routes.find((r) => r.id === student?.routeId);
  const bus = snapshot.buses.find((b) => b.routeId === student?.routeId);

  const routeStops = useMemo(() => {
    if (!student?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === student.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, student?.routeId]);

  const pickupStop = routeStops.find((s) => s.id === student?.stopId);
  const schoolStop = routeStops.find((s) => s.isSchool) ?? routeStops[routeStops.length - 1];

  const etaToPickup = useMemo(
    () => calculateEtaToStop(bus, route, routeStops, pickupStop),
    [bus, route, routeStops, pickupStop]
  );

  const etaToSchool = useMemo(
    () => calculateEtaToStop(bus, route, routeStops, schoolStop),
    [bus, route, routeStops, schoolStop]
  );

  const childLogs = useMemo(
    () =>
      snapshot.attendanceLogs.filter((l) => l.studentId === student?.id),
    [snapshot.attendanceLogs, student?.id]
  );

  const activeBusIncidents = useMemo(
    () =>
      snapshot.incidents.filter(
        (i) => i.busId === bus?.id && i.status === 'open'
      ),
    [snapshot.incidents, bus?.id]
  );

  if (!student) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 text-center text-sm text-slate-500">
        Chưa có hồ sơ học sinh trong hệ thống.
      </div>
    );
  }

  const attMeta = ATTENDANCE_STATUS_META[student.attendanceStatus];
  const busStatusMeta = bus ? BUS_STATUS_META[bus.status] : null;
  const isTrackingBusSimulating =
    simRunning && (simTargetBusId === null || simTargetBusId === bus?.id);

  // Xác định mục tiêu ETA hiển thị chính
  const trackingSchoolDestination = student.attendanceStatus === 'boarded';
  const primaryEta = trackingSchoolDestination ? etaToSchool : etaToPickup;

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      {/* Thanh chọn học sinh (dành cho gia đình có nhiều bé hoặc chuyển hồ sơ demo) */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <GraduationCap className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Cổng thông tin Phụ huynh
            </p>
            <h1 className="text-base font-extrabold text-slate-900 sm:text-lg">
              Phụ huynh: {student.parentName}
            </h1>
          </div>
        </div>

        <div className="w-full sm:w-80">
          <label
            htmlFor="parent-student-select"
            className="mb-1 block text-[11px] font-bold text-slate-500"
          >
            Chọn hồ sơ con đang theo dõi
          </label>
          <select
            id="parent-student-select"
            value={student.id}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
          >
            {snapshot.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName} ({s.grade}) —{' '}
                {ATTENDANCE_STATUS_META[s.attendanceStatus].shortLabel}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Cảnh báo sự cố tuyến (nếu tài xế báo sự cố) */}
      {activeBusIncidents.length > 0 && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
          {activeBusIncidents.map((inc) => {
            const sev = INCIDENT_SEVERITY_META[inc.severity];
            return (
              <div
                key={inc.id}
                className="flex items-start gap-3"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold uppercase text-rose-700">
                      Thông báo từ xe {inc.busPlate}
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                        sev.bg,
                        sev.text,
                        sev.border
                      )}
                    >
                      {sev.label}
                    </span>
                    <span className="text-xs text-rose-600/80">
                      {formatRelativeMinutes(inc.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-bold text-rose-950">
                    {inc.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-rose-900/85">
                    {inc.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Hero Trạng thái Điểm danh & ETA */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Card trạng thái điểm danh của con */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-slate-400">
                Trạng thái của bé hôm nay
              </span>
              <h2 className="mt-0.5 text-xl font-extrabold text-slate-900">
                {student.fullName}
              </h2>
              <p className="text-xs font-medium text-slate-500">
                {student.grade} • Mã HS: {student.studentCode}
              </p>
            </div>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold',
                attMeta.bg,
                attMeta.text,
                attMeta.border
              )}
            >
              <UserCheck className="h-3.5 w-3.5" />
              {attMeta.shortLabel}
            </span>
          </div>

          <div
            className={cn(
              'mt-4 rounded-xl border p-3.5',
              attMeta.bg,
              attMeta.border
            )}
          >
            <p className={cn('text-sm font-bold', attMeta.text)}>
              {attMeta.label}
            </p>
            <p className="mt-1 text-xs text-slate-700">
              {student.attendanceStatus === 'waiting' &&
                `Vui lòng cho bé có mặt tại trạm "${pickupStop?.name ?? '--'}" trước giờ dự kiến ${pickupStop?.scheduledTime ?? '--'}.`}
              {student.attendanceStatus === 'boarded' &&
                `Bé đã được tài xế điểm danh lên xe lúc ${formatTime(student.boardedAt)} và đang trên đường đến ${SCHOOL_INFO.shortName}.`}
              {student.attendanceStatus === 'dropped_off' &&
                `Bé đã xuống xe an toàn tại trường lúc ${formatTime(student.droppedOffAt)}. Chúc bé một ngày học vui!`}
              {student.attendanceStatus === 'absent' &&
                'Hồ sơ ghi nhận bé nghỉ học / không đi xe buýt trong chuyến hôm nay.'}
            </p>
          </div>

          {/* Thông tin trạm đón cố định */}
          <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-slate-50 p-3 text-xs">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold text-slate-800">
                Trạm đón của bé: {pickupStop?.name ?? '--'}
              </p>
              <p className="text-slate-500">
                {pickupStop?.address} • Giờ lịch: {pickupStop?.scheduledTime}
              </p>
            </div>
          </div>
        </div>

        {/* Card ETA trực tiếp */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                  <Navigation className="h-3 w-3" />
                  {trackingSchoolDestination
                    ? 'ETA ĐẾN TRƯỜNG HỌC'
                    : 'ETA ĐẾN TRẠM ĐÓN CỦA CON'}
                </span>
                {busStatusMeta && (
                  <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                    {busStatusMeta.label}
                  </span>
                )}
              </div>
              <h3 className="mt-2.5 text-lg font-bold text-white">
                {trackingSchoolDestination
                  ? SCHOOL_INFO.name
                  : pickupStop?.name ?? 'Trạm đón'}
              </h3>
              <p className="text-xs text-slate-400">
                {route?.name ?? 'Chưa phân tuyến'}
              </p>
            </div>

            {bus && (
              <button
                type="button"
                onClick={() => toggleSimulation(bus.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition',
                  isTrackingBusSimulating
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                )}
              >
                {isTrackingBusSimulating ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>Đang mô phỏng GPS</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>Mô phỏng xe chạy</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="my-5 grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-800/90 p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Thời gian dự kiến
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-amber-400 sm:text-3xl">
                {primaryEta.arrived
                  ? 'Đến nơi'
                  : primaryEta.passed
                    ? 'Đã qua'
                    : `${primaryEta.etaMinutes} phút`}
              </p>
            </div>
            <div className="rounded-xl bg-slate-800/90 p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Khoảng cách còn lại
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-white sm:text-3xl">
                {primaryEta.distanceKm.toFixed(1)}{' '}
                <span className="text-sm font-semibold text-slate-400">km</span>
              </p>
            </div>
            <div className="rounded-xl bg-slate-800/90 p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Tốc độ xe hiện tại
              </p>
              <p className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-extrabold text-emerald-400 sm:text-3xl">
                {bus?.speedKmh ?? 0}
                <span className="text-xs font-semibold text-slate-400">
                  km/h
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>{primaryEta.statusLabel}</span>
            </span>
            {bus && (
              <span className="flex items-center gap-1 text-slate-400">
                <Clock className="h-3.5 w-3.5" />
                GPS cập nhật: {formatRelativeMinutes(bus.lastUpdatedAt)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Bản đồ theo dõi trực tiếp + Timeline trạm & Thông tin xe */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <BusIcon className="h-4 w-4 text-amber-600" />
                <span>Vị trí xe buýt trực tiếp (OpenStreetMap)</span>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-500">
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                  Trạm của con
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-900" />
                  Trường học
                </span>
              </div>
            </div>

            <BusMap
              buses={bus ? [bus] : []}
              routes={route ? [route] : []}
              stops={routeStops}
              students={[student]}
              incidents={activeBusIncidents}
              selectedBusId={bus?.id ?? null}
              highlightedStopId={pickupStop?.id ?? null}
              followSelectedBus={isTrackingBusSimulating}
              heightClassName="h-[420px] sm:h-[460px]"
            />
          </div>

          {/* Nhật ký điểm danh của bé hôm nay */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Nhật ký điểm danh hôm nay của bé {student.fullName}
            </h3>
            {childLogs.length > 0 ? (
              <div className="space-y-2.5">
                {childLogs.map((log) => {
                  const meta = ATTENDANCE_STATUS_META[log.status];
                  return (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 font-bold',
                            meta.bg,
                            meta.text,
                            meta.border
                          )}
                        >
                          {meta.shortLabel}
                        </span>
                        <div>
                          <p className="font-semibold text-slate-800">
                            {log.stopName}
                          </p>
                          <p className="text-slate-500">
                            {log.note || `Ghi nhận bởi TX. ${log.recordedBy}`}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono font-bold text-slate-600">
                        {formatTime(log.timestamp)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Chưa có bản ghi điểm danh mới trong hôm nay. Khi tài xế xác nhận bé lên/xuống xe, thông tin sẽ hiển thị tức thời tại đây.
              </p>
            )}
          </div>
        </div>

        {/* Cột phải: Thông tin xe & tài xế + Lộ trình trạm */}
        <div className="space-y-4 lg:col-span-4">
          {bus && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Thông tin xe & Tài xế
              </h3>
              <div className="mt-3 flex items-center justify-between">
                <div>
                  <p className="font-mono text-lg font-extrabold text-slate-900">
                    {bus.plateNumber}
                  </p>
                  <p className="text-xs text-slate-500">{bus.name}</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Gauge className="h-5 w-5" />
                </div>
              </div>

              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Tài xế phụ trách</span>
                  <span className="font-bold text-slate-900">
                    {bus.driverName}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Hotline nhà trường</span>
                  <span className="font-semibold text-slate-800">
                    {SCHOOL_INFO.hotline}
                  </span>
                </div>
              </div>

              <a
                href={`tel:${bus.driverPhone}`}
                className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
              >
                <Phone className="h-4 w-4" />
                <span>Gọi tài xế ({formatPhone(bus.driverPhone)})</span>
              </a>
            </div>
          )}

          {/* Timeline các trạm dừng */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Tiến trình lộ trình tuyến {route?.code}
            </h3>
            <div className="space-y-3">
              {routeStops.map((stop, idx) => {
                const isChildStop = stop.id === pickupStop?.id;
                const isPassed = bus ? idx < bus.currentStopIndex : false;
                const isNext =
                  bus &&
                  bus.tripStatus === 'in_progress' &&
                  idx === bus.currentStopIndex;

                return (
                  <div
                    key={stop.id}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border p-3 transition',
                      isChildStop
                        ? 'border-amber-400 bg-amber-50/80'
                        : isPassed
                          ? 'border-emerald-200/80 bg-emerald-50/40'
                          : 'border-slate-100 bg-slate-50/50'
                    )}
                  >
                    <div
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                        stop.isSchool
                          ? 'bg-slate-900 text-amber-400'
                          : isChildStop
                            ? 'bg-amber-500 text-slate-950'
                            : isPassed
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                      )}
                    >
                      {stop.isSchool ? (
                        <School className="h-3.5 w-3.5" />
                      ) : isPassed ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        stop.orderIndex
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-bold text-slate-900">
                          {stop.name}
                        </p>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {stop.scheduledTime}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[10.5px]">
                        {isChildStop && (
                          <span className="rounded-full bg-amber-200 px-2 py-0.5 font-extrabold text-amber-950">
                            Trạm đón của con
                          </span>
                        )}
                        {isNext && (
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-800">
                            Xe đang hướng tới
                          </span>
                        )}
                        {isPassed && (
                          <span className="font-semibold text-emerald-700">
                            Xe đã đi qua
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
      </div>
    </div>
  );
}
