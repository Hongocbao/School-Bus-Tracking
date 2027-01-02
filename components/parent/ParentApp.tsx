'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gauge,
  GraduationCap,
  History,
  MapPin,
  Navigation,
  Pause,
  Play,
  School,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { useIncrementalRoadTrail } from '@/hooks/useIncrementalRoadTrail';
import { useLiveRoadSpeed } from '@/hooks/useLiveRoadSpeed';
import {
  askAiAssistantPrompt,
  calculateEtaToStop,
  estimateMultiStopEtas,
  evaluateRouteDeviation,
  liveGpsService,
  toLiveBusCode,
  trackingStore,
  tripHistoryService,
} from '@/services';
import { SCHOOL_INFO } from '@/data/mock';
import { BusMap } from '@/components/map/BusMap';
import { SpeedLimitWidget } from '@/components/map/SpeedLimitWidget';
import { ContactSupportPanel } from '@/components/support/ContactSupportPanel';
import { QuickCallButton } from '@/components/call/QuickCallButton';
import { Bus, GpsTrailPoint, LiveGpsPayload } from '@/types';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  cn,
  formatRelativeMinutes,
  formatTime,
  INCIDENT_SEVERITY_META,
} from '@/lib/utils';

const STALE_WARNING_SEC = 15;
const SIGNAL_LOST_SEC = 30;
/** Sau 45 phút không có gói GPS mới, coi là xe đã kết ca / chờ chuyến tiếp theo thay vì treo cảnh báo đỏ */
const STALE_SHIFT_OFFLINE_SEC = 45 * 60;

export function ParentApp() {
  const { session } = useAuth();
  const {
    snapshot,
    supportTickets,
    tripRecords,
    simRunning,
    simTargetBusId,
    toggleSimulation,
    updateStudent,
    createSupportTicket,
    reportIncident,
    pushToast,
  } = useTracking();

  // BẢO MẬT DỮ LIỆU PHỤ HUYNH: Chỉ hiển thị đúng con của tài khoản phụ huynh đang đăng nhập
  const myChildren = useMemo(() => {
    if (!session || session.role !== 'parent') return [];
    const sessionPhone = session.parentPhone?.replace(/\D/g, '') ?? '';
    return snapshot.students.filter((s) => {
      const byId = Boolean(session.studentIds?.includes(s.id));
      const byPhone =
        Boolean(sessionPhone) &&
        s.parentPhone.replace(/\D/g, '') === sessionPhone;
      return byId || byPhone;
    });
  }, [snapshot.students, session]);

  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [editingPickupStop, setEditingPickupStop] = useState(false);
  const [draftStopId, setDraftStopId] = useState<string>('');
  const [savingPickupStop, setSavingPickupStop] = useState(false);
  const [sendingSosAdmin, setSendingSosAdmin] = useState(false);
  const [sendingDriverPing, setSendingDriverPing] = useState(false);
  const [livePayload, setLivePayload] = useState<LiveGpsPayload | null>(null);
  const [rawLiveTrail, setRawLiveTrail] = useState<GpsTrailPoint[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (
      myChildren.length > 0 &&
      !myChildren.some((c) => c.id === selectedStudentId)
    ) {
      setSelectedStudentId(myChildren[0].id);
    }
  }, [myChildren, selectedStudentId]);

  // Đồng hồ đếm từng giây + kéo lịch sử chuyến mới nhất từ Cloudflare Worker (/api/trips)
  useEffect(() => {
    void tripHistoryService.syncFromServerOnce();
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const student =
    myChildren.find((s) => s.id === selectedStudentId) ?? myChildren[0] ?? null;

  const route = snapshot.routes.find((r) => r.id === student?.routeId);
  const storeBus = snapshot.buses.find((b) => b.routeId === student?.routeId);
  const busCode = storeBus ? toLiveBusCode(storeBus.id) : null;

  // Lắng nghe tín hiệu GPS live từ Firebase RTDB / LiveGpsService cho đúng xe của con
  useEffect(() => {
    setLivePayload(null);
    setRawLiveTrail([]);
    if (!busCode) return;
    const unsub = liveGpsService.subscribeLive(busCode, (payload) => {
      setLivePayload(payload);
    });
    return () => unsub();
  }, [busCode]);

  // Lắng nghe vệt đi trực tiếp của xe con & bám đường thật theo từng đoạn di chuyển (không nối xuyên nhà)
  useEffect(() => {
    if (!busCode || !livePayload?.tripId) {
      setRawLiveTrail([]);
      return;
    }
    const unsub = liveGpsService.subscribeHistory(
      busCode,
      livePayload.tripId,
      (pts) => setRawLiveTrail(pts)
    );
    return () => unsub();
  }, [busCode, livePayload?.tripId]);

  const { roadTrail: snappedLiveTrail } = useIncrementalRoadTrail(
    rawLiveTrail,
    Boolean(busCode)
  );

  // Hợp nhất tọa độ & tốc độ trực tiếp từ Firebase RTDB vào dữ liệu xe của con
  const bus: Bus | undefined = useMemo(() => {
    if (!storeBus) return undefined;
    if (!livePayload) return storeBus;
    return {
      ...storeBus,
      currentLat: livePayload.lat,
      currentLng: livePayload.lng,
      speedKmh: livePayload.speedKmh,
      heading: livePayload.heading,
      status:
        livePayload.status === 'running'
          ? storeBus.status === 'delayed'
            ? 'delayed'
            : 'running'
          : storeBus.status,
      tripStatus:
        livePayload.status === 'completed'
          ? 'completed'
          : livePayload.status === 'running'
            ? 'in_progress'
            : storeBus.tripStatus,
      lastUpdatedAt: new Date(livePayload.updatedAt).toISOString(),
    };
  }, [storeBus, livePayload]);

  const secondsSinceLive = useMemo(() => {
    if (livePayload) {
      return Math.max(0, Math.floor((nowMs - livePayload.updatedAt) / 1000));
    }
    if (bus?.lastUpdatedAt) {
      const ts = new Date(bus.lastUpdatedAt).getTime();
      if (!Number.isNaN(ts)) {
        return Math.max(0, Math.floor((nowMs - ts) / 1000));
      }
    }
    return null;
  }, [livePayload, bus?.lastUpdatedAt, nowMs]);

  const isStaleFromOldShift = useMemo(() => {
    if (livePayload?.status === 'offline') return false;
    return (
      secondsSinceLive !== null && secondsSinceLive > STALE_SHIFT_OFFLINE_SEC
    );
  }, [livePayload?.status, secondsSinceLive]);

  const signalStatus = useMemo(() => {
    if (isStaleFromOldShift) {
      return {
        state: 'waiting' as const,
        label: 'Đã kết ca • Chờ chuyến tiếp theo',
        badgeClass: 'border-slate-600 bg-slate-800 text-slate-200',
        dotClass: 'bg-slate-400',
        isLost: false,
      };
    }
    if (bus?.tripStatus === 'completed') {
      return {
        state: 'online' as const,
        label: 'Đã hoàn thành chuyến gần nhất',
        badgeClass: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300',
        dotClass: 'bg-emerald-400',
        isLost: false,
      };
    }
    if (livePayload?.status === 'offline') {
      return {
        state: 'lost' as const,
        label: `Mất tín hiệu (${secondsSinceLive ?? 45}s)`,
        badgeClass: 'border-rose-400/50 bg-rose-500/25 text-rose-200',
        dotClass: 'bg-rose-400',
        isLost: true,
      };
    }
    if (secondsSinceLive === null || bus?.tripStatus === 'not_started') {
      return {
        state: 'waiting' as const,
        label: 'Chờ xe khởi hành',
        badgeClass: 'border-slate-600 bg-slate-800 text-slate-300',
        dotClass: 'bg-slate-400',
        isLost: false,
      };
    }
    if (secondsSinceLive > SIGNAL_LOST_SEC) {
      return {
        state: 'lost' as const,
        label: `Mất tín hiệu (${secondsSinceLive}s)`,
        badgeClass: 'border-rose-400/50 bg-rose-500/25 text-rose-200',
        dotClass: 'bg-rose-400',
        isLost: true,
      };
    }
    if (secondsSinceLive > STALE_WARNING_SEC) {
      return {
        state: 'weak' as const,
        label: `Tín hiệu chậm (${secondsSinceLive}s)`,
        badgeClass: 'border-amber-400/50 bg-amber-500/20 text-amber-200',
        dotClass: 'bg-amber-400',
        isLost: false,
      };
    }
    return {
      state: 'online' as const,
      label: `Trực tuyến (${secondsSinceLive}s trước)`,
      badgeClass: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-300',
      dotClass: 'bg-emerald-400 animate-pulse',
      isLost: false,
    };
  }, [bus?.tripStatus, isStaleFromOldShift, livePayload?.status, secondsSinceLive]);

  const routeStops = useMemo(() => {
    if (!student?.routeId) return [];
    return snapshot.stops
      .filter((s) => s.routeId === student.routeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, student?.routeId]);

  const busRouteDeviation = useMemo(() => {
    if (!bus) return null;
    return evaluateRouteDeviation(
      { lat: bus.currentLat, lng: bus.currentLng },
      route,
      routeStops
    );
  }, [bus, route, routeStops]);

  const parentDeviationLines = useMemo(() => {
    if (
      !bus ||
      !busRouteDeviation?.isOffRoute ||
      !busRouteDeviation.nearestPointOnRoute
    ) {
      return [];
    }
    return [
      {
        busId: bus.id,
        from: { lat: bus.currentLat, lng: bus.currentLng },
        to: busRouteDeviation.nearestPointOnRoute,
        meters: busRouteDeviation.deviationMeters,
      },
    ];
  }, [bus, busRouteDeviation]);

  const pickupStop = routeStops.find((s) => s.id === student?.stopId);
  const schoolStop =
    routeStops.find((s) => s.isSchool) ?? routeStops[routeStops.length - 1];

  const etaToPickup = useMemo(
    () => calculateEtaToStop(bus, route, routeStops, pickupStop),
    [bus, route, routeStops, pickupStop]
  );

  const etaToSchool = useMemo(
    () => calculateEtaToStop(bus, route, routeStops, schoolStop),
    [bus, route, routeStops, schoolStop]
  );

  const childLogs = useMemo(
    () => snapshot.attendanceLogs.filter((l) => l.studentId === student?.id),
    [snapshot.attendanceLogs, student?.id]
  );

  // Chỉ cảnh báo sự cố của đúng xe VÀ đúng tuyến hiện tại (tránh hiện sự cố cũ khi xe vừa đổi sang tuyến mới)
  const activeBusIncidents = useMemo(
    () =>
      snapshot.incidents.filter(
        (i) =>
          i.busId === bus?.id &&
          i.status === 'open' &&
          (!i.routeId || !route?.id || i.routeId === route.id)
      ),
    [snapshot.incidents, bus?.id, route?.id]
  );

  // Lịch sử các chuyến đi gần nhất của ĐÚNG xe đưa đón con phụ huynh (không lộ xe khác)
  const myBusTripRecords = useMemo(() => {
    if (!busCode) return [];
    return tripRecords.filter((t) => toLiveBusCode(t.busCode) === busCode);
  }, [tripRecords, busCode]);

  // Ước lượng ETA theo tốc độ đo thực tế cho từng trạm trên tuyến của con
  const stopEtaMap = useMemo(() => {
    if (!bus || routeStops.length === 0) return new Map();
    const { estimates } = estimateMultiStopEtas({
      busPos: { lat: bus.currentLat, lng: bus.currentLng },
      liveSpeedKmh: bus.speedKmh,
      stops: routeStops.map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        orderIndex: s.orderIndex,
        scheduledTime: s.scheduledTime,
        isSchool: s.isSchool,
      })),
      currentStopIndex: bus.currentStopIndex,
      busTripStatus: bus.tripStatus,
      manualFallbackSpeedKmh: 26,
      nowMs,
      sequentialChain: true,
    });
    return new Map(estimates.map((e) => [e.stopId, e]));
  }, [bus, routeStops, nowMs]);

  if (!student) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-2xs">
          <p className="text-base font-bold text-slate-900">
            Chưa có hồ sơ học sinh gắn với tài khoản phụ huynh này
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Vui lòng liên hệ văn phòng nhà trường ({SCHOOL_INFO.hotline}) để
            liên kết hồ sơ con của bạn.
          </p>
        </div>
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

  const isBusActivelyRunning =
    Boolean(bus) &&
    !isStaleFromOldShift &&
    (bus?.tripStatus === 'in_progress' || isTrackingBusSimulating);

  const roadSpeed = useLiveRoadSpeed({
    lat: bus?.currentLat,
    lng: bus?.currentLng,
    speedKmh: isStaleFromOldShift ? 0 : bus?.speedKmh ?? 0,
    isBusRunning: isBusActivelyRunning,
    routeStops,
    enabled: Boolean(bus),
  });

  // Hiển thị ngay phản hồi mới nhất từ Tài xế hoặc Điều hành cho phiếu của chính phụ huynh này (trong vòng 6 giờ)
  const latestDriverOrAdminReply = useMemo(() => {
    if (!student) return null;
    const phoneDigits = student.parentPhone.replace(/\D/g, '');
    const cutoff = Date.now() - 6 * 3600 * 1000;
    const matching = supportTickets.filter(
      (t) =>
        t.studentId === student.id ||
        (Boolean(phoneDigits) &&
          t.senderPhone.replace(/\D/g, '') === phoneDigits)
    );
    let best: {
      ticketSubject: string;
      senderName: string;
      message: string;
      createdAt: string;
      ms: number;
    } | null = null;
    for (const t of matching) {
      for (const r of t.replies ?? []) {
        if (r.senderRole !== 'driver' && r.senderRole !== 'admin') continue;
        const ms = new Date(r.createdAt).getTime();
        if (ms >= cutoff && (!best || ms > best.ms)) {
          best = {
            ticketSubject: t.subject,
            senderName: r.senderName,
            message: r.message,
            createdAt: r.createdAt,
            ms,
          };
        }
      }
    }
    return best;
  }, [supportTickets, student]);

  /** Phụ huynh báo khẩn cấp 1 chạm tới Điều hành Admin khi xe lệch tuyến / bất thường (an toàn hơn gọi trực tiếp làm tài xế mất tập trung) */
  const handleEscalateOffRouteToAdmin = async () => {
    if (!bus || !student || sendingSosAdmin) return;
    setSendingSosAdmin(true);
    try {
      const addr =
        roadSpeed.roadInfo?.address ??
        `${bus.currentLat.toFixed(5)}, ${bus.currentLng.toFixed(5)}`;
      const devMeters = busRouteDeviation?.deviationMeters ?? 0;
      await reportIncident({
        busId: bus.id,
        type: 'off_route',
        severity: 'critical',
        title: `Phụ huynh báo khẩn: Xe ${bus.plateNumber} lệch tuyến +${devMeters}m`,
        description: `Phụ huynh ${student.parentName} (bé ${student.fullName}) yêu cầu văn phòng kiểm tra ngay xe ${bus.plateNumber} đang cách tuyến ${route?.code ?? ''} +${devMeters}m tại ${addr}.`,
        locationName: addr,
      });
      await createSupportTicket({
        senderRole: 'parent',
        senderName: student.parentName,
        senderPhone: student.parentPhone,
        target: 'admin',
        busId: bus.id,
        busPlate: bus.plateNumber,
        studentId: student.id,
        studentName: student.fullName,
        category: 'feedback_urgent',
        subject: `[KHẨN] Kiểm tra xe ${bus.plateNumber} đi lệch tuyến +${devMeters}m`,
        message: `Xe chở bé ${student.fullName} đang lệch tuyến +${devMeters}m tại ${addr} (tọa độ ${bus.currentLat.toFixed(5)}, ${bus.currentLng.toFixed(5)}). Đề nghị điều hành liên hệ kiểm tra an toàn với tài xế ${bus.driverName}.`,
      });
      pushToast({
        type: 'success',
        title: 'Đã gửi báo khẩn tới Văn phòng Điều hành!',
        description:
          'Quản trị viên đã nhận tọa độ, tên đường và mức lệch để chủ động liên hệ kiểm tra tài xế an toàn.',
      });
    } finally {
      setSendingSosAdmin(false);
    }
  };

  /** Gửi yêu cầu nhanh để Tài xế chỉ cần chạm 1 nút báo lý do (không phải gõ hay nghe điện thoại lâu khi đang lái) */
  const handleRequestDriverReason = async () => {
    if (!bus || !student || sendingDriverPing) return;
    setSendingDriverPing(true);
    try {
      const addr =
        roadSpeed.roadInfo?.address ??
        `${bus.currentLat.toFixed(5)}, ${bus.currentLng.toFixed(5)}`;
      await createSupportTicket({
        senderRole: 'parent',
        senderName: student.parentName,
        senderPhone: student.parentPhone,
        target: 'driver',
        busId: bus.id,
        busPlate: bus.plateNumber,
        studentId: student.id,
        studentName: student.fullName,
        category: 'feedback_urgent',
        subject: `Yêu cầu xác nhận lý do xe ${bus.plateNumber} đổi hướng / lệch tuyến`,
        message: `Phụ huynh bé ${student.fullName} thấy xe đang đi lệch tại ${addr}. Khi dừng đèn đỏ an toàn, nhờ bác tài chọn phản hồi nhanh lý do (tránh kẹt xe / đường cấm / đang quay lại tuyến).`,
      });
      pushToast({
        type: 'success',
        title: 'Đã gửi yêu cầu xác nhận nhanh tới Tài xế',
        description: 'Tài xế sẽ chạm chọn lý do nhanh khi dừng an toàn.',
      });
    } finally {
      setSendingDriverPing(false);
    }
  };

  /** Chia sẻ link vị trí xe trực tiếp + địa chỉ thật cho người thân / giáo viên chủ nhiệm */
  const handleShareLiveBusLocation = async () => {
    if (!bus || !student || typeof window === 'undefined') return;
    const addr =
      roadSpeed.roadInfo?.address ??
      `${bus.currentLat.toFixed(5)}, ${bus.currentLng.toFixed(5)}`;
    const liveUrl = `${window.location.origin}/track?bus=${encodeURIComponent(
      busCode ?? 'BUS-01'
    )}`;
    const shareText = `Theo dõi xe buýt ${bus.plateNumber} chở bé ${student.fullName} tại ${addr}: ${liveUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Vị trí xe buýt ${bus.plateNumber}`,
          text: shareText,
          url: liveUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(shareText);
      pushToast({
        type: 'success',
        title: 'Đã sao chép vị trí xe & link theo dõi',
        description: 'Bạn có thể dán gửi ngay cho người thân hoặc giáo viên chủ nhiệm.',
      });
    } catch {
      pushToast({
        type: 'info',
        title: 'Link theo dõi trực tiếp',
        description: liveUrl,
      });
    }
  };

  return (
    <div
      data-ai-section="parent-dashboard"
      data-ai-title="Theo dõi xe & Điểm danh con"
      className="mx-auto max-w-6xl space-y-5 px-4 py-6 pb-24 sm:px-6 sm:pb-10"
    >
      {/* Header Phụ huynh — chỉ hiển thị con của chính phụ huynh đang đăng nhập */}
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

        {/* Nếu gia đình có nhiều hơn 1 bé mới hiển thị select (chỉ gồm các con của mình) */}
        {myChildren.length > 1 ? (
          <div className="w-full sm:w-80">
            <label
              htmlFor="parent-student-select"
              className="mb-1 block text-[11px] font-bold text-slate-500"
            >
              Chọn bé trong gia đình ({myChildren.length} bé)
            </label>
            <select
              id="parent-student-select"
              value={student.id}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
            >
              {myChildren.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.grade}) —{' '}
                  {ATTENDANCE_STATUS_META[s.attendanceStatus].shortLabel}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
              <span className="font-bold text-slate-900">
                Bé {student.fullName}
              </span>
              <span className="mx-1.5 text-slate-300">•</span>
              <span className="font-semibold text-slate-600">
                {student.grade}
              </span>
            </div>
            {busCode && (
              <Link
                href={`/track?bus=${encodeURIComponent(busCode)}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
              >
                <span>Bản đồ toàn màn hình</span>
                <ExternalLink className="h-3.5 w-3.5 text-amber-400" />
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Phản hồi nhanh mới nhất từ Tài xế / Văn phòng Điều hành */}
      {latestDriverOrAdminReply && (
        <div className="flex items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 shadow-2xs">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold text-emerald-900">
                Phản hồi mới từ {latestDriverOrAdminReply.senderName}
              </span>
              <span className="text-emerald-700">
                • {formatRelativeMinutes(latestDriverOrAdminReply.createdAt)}
              </span>
            </div>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {latestDriverOrAdminReply.message}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-800/80">
              Về yêu cầu: {latestDriverOrAdminReply.ticketSubject}
            </p>
          </div>
        </div>
      )}

      {/* Cảnh báo tự động: Vượt tốc độ hoặc Dừng bất chợt giữa đường */}
      {bus && isBusActivelyRunning && roadSpeed.compliance.state === 'overspeed' && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-rose-400 bg-rose-700 p-4 text-white shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3.5px] border-rose-200 bg-white font-mono text-sm font-black text-slate-950">
              {roadSpeed.compliance.limitKmh}
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Cảnh báo tốc độ: Xe chở bé {student.fullName} đang vượt giới hạn ({roadSpeed.compliance.speedKmh}/{roadSpeed.compliance.limitKmh} km/h)
              </p>
              <p className="mt-0.5 text-xs text-rose-100">
                Tại đoạn đường <strong>{roadSpeed.roadInfo?.address ?? 'đang xác định'}</strong>. Quản trị điều hành đã nhận tín hiệu giám sát tốc độ.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleEscalateOffRouteToAdmin()}
            disabled={sendingSosAdmin}
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
          >
            Báo điều hành nhắc tài xế
          </button>
        </div>
      )}

      {bus && isBusActivelyRunning && roadSpeed.compliance.state === 'unexpected_stop' && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-600 p-4 text-white shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20">
              <AlertTriangle className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Xe {bus.plateNumber} đang dừng bất chợt giữa đường ({roadSpeed.compliance.label})
              </p>
              <p className="mt-0.5 text-xs text-amber-50">
                Địa điểm: <strong>{roadSpeed.roadInfo?.address ?? `${bus.currentLat.toFixed(5)}, ${bus.currentLng.toFixed(5)}`}</strong>. Có thể đang kẹt xe hoặc sự cố kỹ thuật.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                askAiAssistantPrompt(
                  `Xe ${bus.plateNumber} chở bé ${student.fullName} đang dừng bất chợt tại ${roadSpeed.roadInfo?.address ?? 'vị trí hiện tại'} (${roadSpeed.compliance.label}). Hãy giúp tôi kiểm tra địa điểm và cách liên hệ phù hợp.`
                )
              }
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-amber-400 hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Hỏi AI địa điểm này</span>
            </button>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${bus.currentLat},${bus.currentLng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-amber-900 hover:bg-amber-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Google Maps</span>
            </a>
          </div>
        </div>
      )}

      {/* Cảnh báo tự động: chỉ hiện khi xe đang thực sự chạy chuyến */}
      {bus && isBusActivelyRunning && busRouteDeviation?.isOffRoute && (
        <div
          role="alert"
          data-alert-banner="true"
          className="space-y-3 rounded-2xl border-2 border-orange-400 bg-gradient-to-r from-orange-600 to-rose-600 p-4 text-white shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20">
                <AlertTriangle className="h-5 w-5 animate-pulse" />
              </div>
              <div>
                <p className="text-sm font-extrabold uppercase tracking-wide">
                  Cảnh báo: Xe chở bé {student.fullName} đang đi lệch tuyến!
                </p>
                <p className="mt-0.5 text-xs text-orange-50">
                  Xe {bus.plateNumber} hiện cách lộ trình tuyến{' '}
                  <strong>{route?.code ?? ''}</strong> khoảng{' '}
                  <strong className="font-mono text-white">
                    +{busRouteDeviation.deviationMeters}m
                  </strong>{' '}
                  tại <strong>{roadSpeed.roadInfo?.address ?? 'vị trí ngoài tuyến'}</strong>. Để an toàn cho tài xế đang lái xe, hãy ưu tiên báo Văn phòng điều hành hoặc gửi yêu cầu xác nhận nhanh:
                </p>
              </div>
            </div>
            <span className="rounded-full bg-black/30 px-3 py-1 font-mono text-xs font-extrabold text-amber-200">
              LỆCH +{busRouteDeviation.deviationMeters}m
            </span>
          </div>

          {/* Thanh hành động an toàn khi xe lệch tuyến (ngoài gọi điện & nhắn tin) */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/20 pt-2.5 text-xs">
            <button
              type="button"
              disabled={sendingSosAdmin}
              onClick={() => void handleEscalateOffRouteToAdmin()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 font-extrabold text-rose-700 shadow-2xs transition hover:bg-rose-50 disabled:opacity-60"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>
                {sendingSosAdmin
                  ? 'Đang gửi báo khẩn...'
                  : 'Báo điều hành trường kiểm tra ngay'}
              </span>
            </button>
            <button
              type="button"
              disabled={sendingDriverPing}
              onClick={() => void handleRequestDriverReason()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900/80 px-3 py-1.5 font-bold text-amber-300 transition hover:bg-slate-900 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                {sendingDriverPing
                  ? 'Đang gửi...'
                  : 'Yêu cầu tài xế báo lý do 1 chạm'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleShareLiveBusLocation()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 font-bold text-white transition hover:bg-white/25"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Chia sẻ vị trí cho người thân</span>
            </button>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${bus.currentLat},${bus.currentLng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 font-bold text-white transition hover:bg-white/25"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Chỉ đường Google Maps đến xe</span>
            </a>
            <button
              type="button"
              onClick={() =>
                askAiAssistantPrompt(
                  `Xe ${bus.plateNumber} chở bé ${student.fullName} đang lệch tuyến +${busRouteDeviation.deviationMeters}m tại ${roadSpeed.roadInfo?.address ?? 'vị trí hiện tại'}. Phụ huynh nên xử lý theo trình tự nào an toàn nhất?`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 font-extrabold text-slate-950 transition hover:bg-amber-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Hỏi AI xử lý</span>
            </button>
          </div>
        </div>
      )}

      {bus && signalStatus.isLost && (
        <div
          role="alert"
          data-alert-banner="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-rose-400 bg-rose-600 p-4 text-white shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20">
              <WifiOff className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide">
                Cảnh báo mất kết nối GPS từ xe {bus.plateNumber}
              </p>
              <p className="mt-0.5 text-xs text-rose-100">
                Hệ thống chưa nhận được tọa độ mới trong{' '}
                <strong className="font-mono text-white">
                  {secondsSinceLive ?? 30} giây
                </strong>
                . Vị trí gần nhất ghi nhận lúc {formatTime(bus.lastUpdatedAt)}.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-rose-950/60 px-3 py-1 font-mono text-xs font-bold">
            OFFLINE
          </span>
        </div>
      )}

      {/* Cảnh báo sự cố tuyến (nếu tài xế báo sự cố) */}
      {activeBusIncidents.length > 0 && (
        <div
          role="alert"
          className="space-y-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4"
        >
          {activeBusIncidents.map((inc) => {
            const sev = INCIDENT_SEVERITY_META[inc.severity];
            return (
              <div key={inc.id} className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-rose-700">
                      Cảnh báo sự cố từ xe {inc.busPlate}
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

      {/* Hero Trạng thái Điểm danh & ETA + Huy hiệu tín hiệu GPS trực tiếp */}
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
                `Bé đã được tài xế điểm danh lên xe lúc ${formatTime(student.boardedAt)} và đang trên đường đến ${schoolStop?.name ?? 'điểm đích cuối tuyến'}.`}
              {student.attendanceStatus === 'dropped_off' &&
                `Bé đã xuống xe an toàn tại trường lúc ${formatTime(student.droppedOffAt)}. Chúc bé một ngày học vui!`}
              {student.attendanceStatus === 'absent' &&
                'Hồ sơ ghi nhận bé nghỉ học / không đi xe buýt trong chuyến hôm nay.'}
            </p>
          </div>

          <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50 p-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  {route && (
                    <p className="mb-0.5 text-[11px] font-bold text-violet-700">
                      {route.code} • {route.name}
                    </p>
                  )}
                  <p className="font-bold text-slate-800">
                    Trạm đón của bé: {pickupStop?.name ?? '--'}
                  </p>
                  <p className="text-slate-500">
                    {pickupStop?.address} • Giờ lịch: {pickupStop?.scheduledTime}
                  </p>
                </div>
              </div>
              {routeStops.filter((s) => !s.isSchool).length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!editingPickupStop) {
                      setDraftStopId(pickupStop?.id ?? '');
                      setEditingPickupStop(true);
                    } else {
                      setEditingPickupStop(false);
                    }
                  }}
                  className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 transition hover:bg-amber-100"
                >
                  {editingPickupStop ? 'Đóng' : 'Đổi trạm đón'}
                </button>
              )}
            </div>

            {editingPickupStop && (
              <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                <label
                  htmlFor="parent-pickup-stop-select"
                  className="block text-[11px] font-bold text-slate-700"
                >
                  Chọn trạm đón mới trên tuyến {route?.code ?? ''} cho bé {student.fullName}:
                </label>
                <select
                  id="parent-pickup-stop-select"
                  value={draftStopId}
                  onChange={(e) => setDraftStopId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                >
                  {routeStops
                    .filter((s) => !s.isSchool)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        Trạm {s.orderIndex}: {s.name} (Giờ lịch {s.scheduledTime})
                      </option>
                    ))}
                </select>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        savingPickupStop ||
                        !draftStopId ||
                        draftStopId === student.stopId
                      }
                      onClick={async () => {
                        if (!draftStopId || draftStopId === student.stopId) return;
                        const chosen = routeStops.find((s) => s.id === draftStopId);
                        if (!chosen) return;
                        setSavingPickupStop(true);
                        try {
                          await updateStudent(student.id, {
                            studentCode: student.studentCode,
                            fullName: student.fullName,
                            grade: student.grade,
                            parentName: student.parentName,
                            parentPhone: student.parentPhone,
                            routeId: student.routeId,
                            stopId: chosen.id,
                            attendanceStatus: student.attendanceStatus,
                            notes: student.notes,
                          });
                          await trackingStore.flushSnapshotToServer();
                          if (typeof window !== 'undefined' && busCode) {
                            try {
                              window.localStorage.setItem(
                                `school_bus_selected_stop_v1_${busCode}`,
                                chosen.id
                              );
                            } catch {
                              // ignore
                            }
                          }
                          setEditingPickupStop(false);
                          pushToast({
                            type: 'success',
                            title: 'Đã lưu trạm đón mới',
                            description: `Bé ${student.fullName} sẽ đón tại Trạm ${chosen.orderIndex}: ${chosen.name} (${chosen.scheduledTime}).`,
                          });
                        } finally {
                          setSavingPickupStop(false);
                        }
                      }}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-amber-400 transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingPickupStop ? 'Đang lưu...' : 'Lưu trạm đón'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPickupStop(false)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:bg-slate-100"
                    >
                      Hủy
                    </button>
                  </div>
                  <Link
                    href="/find-route"
                    className="text-[11px] font-bold text-violet-700 hover:underline"
                  >
                    Đổi tuyến xe khác →
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Card ETA trực tiếp + Huy hiệu Trực tuyến / Tín hiệu chậm / Mất tín hiệu */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-900 p-5 text-white shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                  <Navigation className="h-3 w-3" />
                  {trackingSchoolDestination
                    ? 'ETA ĐẾN TRƯỜNG HỌC'
                    : 'ETA ĐẾN TRẠM ĐÓN CỦA CON'}
                </span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                    signalStatus.badgeClass
                  )}
                >
                  {signalStatus.isLost ? (
                    <WifiOff className="h-3 w-3" />
                  ) : (
                    <Wifi className="h-3 w-3" />
                  )}
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      signalStatus.dotClass
                    )}
                  />
                  <span>{signalStatus.label}</span>
                </span>
                {busStatusMeta && !isStaleFromOldShift && (
                  <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
                    {busStatusMeta.label}
                  </span>
                )}
              </div>
              <h3 className="mt-2.5 text-lg font-bold text-white">
                {trackingSchoolDestination
                  ? schoolStop?.name ?? 'Điểm đích cuối tuyến'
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

          <div className="my-5 grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="rounded-xl bg-slate-800/90 p-3 sm:p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Thời gian dự kiến
              </p>
              <p className="mt-1 font-mono text-xl font-extrabold text-amber-400 sm:text-3xl">
                {isStaleFromOldShift ||
                (bus?.tripStatus === 'completed' &&
                  student.attendanceStatus === 'waiting')
                  ? 'Chờ xe'
                  : primaryEta.arrived
                    ? 'Đến nơi'
                    : primaryEta.passed
                      ? 'Đã qua'
                      : `${primaryEta.etaMinutes} phút`}
              </p>
            </div>
            <div className="rounded-xl bg-slate-800/90 p-3 sm:p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Khoảng cách
              </p>
              <p className="mt-1 font-mono text-xl font-extrabold text-white sm:text-3xl">
                {primaryEta.distanceKm.toFixed(1)}{' '}
                <span className="text-xs font-semibold text-slate-400 sm:text-sm">
                  km
                </span>
              </p>
            </div>
            <div className="rounded-xl bg-slate-800/90 p-3 sm:p-3.5">
              <p className="text-[11px] font-medium text-slate-400">
                Tốc độ xe
              </p>
              <p
                className={cn(
                  'mt-1 flex items-baseline gap-1 font-mono text-xl font-extrabold sm:text-3xl',
                  roadSpeed.compliance.severity === 'danger'
                    ? 'text-rose-400'
                    : roadSpeed.compliance.severity === 'warning'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                )}
              >
                {isStaleFromOldShift ? 0 : bus?.speedKmh ?? 0}
                <span className="text-[11px] font-semibold text-slate-400">
                  km/h
                </span>
              </p>
            </div>
          </div>

          {/* Biển giới hạn tốc độ & Tên đoạn đường hiện tại của xe con */}
          {bus && (
            <div className="mb-4">
              <SpeedLimitWidget
                roadInfo={roadSpeed.roadInfo}
                loadingRoad={roadSpeed.loadingRoad}
                compliance={roadSpeed.compliance}
                busPlate={bus.plateNumber}
                theme="dark"
                compact
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>
                {isStaleFromOldShift
                  ? `Chưa vào ca mới • Giờ đón dự kiến tại trạm: ${pickupStop?.scheduledTime ?? '--'}`
                  : primaryEta.statusLabel}
              </span>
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
                <span>Vị trí xe buýt chở con trực tiếp (OpenStreetMap)</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-500">
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-4 rounded-full bg-amber-500" />
                  GPS thực tế
                </span>
                <span className="flex items-center gap-1 text-violet-700">
                  <span className="w-4 border-t-2 border-dashed border-violet-600" />
                  Tự nối mất GPS
                </span>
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
              trailPoints={snappedLiveTrail}
              followSelectedBus={isTrackingBusSimulating || signalStatus.state === 'online'}
              isSignalLost={signalStatus.isLost}
              offRouteBusIds={
                bus && busRouteDeviation?.isOffRoute ? [bus.id] : []
              }
              deviationLines={parentDeviationLines}
              heightClassName="h-[400px] sm:h-[460px]"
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
                Chưa có bản ghi điểm danh mới trong hôm nay. Khi tài xế xác nhận
                bé lên/xuống xe, thông tin sẽ hiển thị tức thời tại đây.
              </p>
            )}
          </div>
        </div>

        {/* Cột phải: Thông tin xe & tài xế + Lộ trình trạm */}
        <div className="space-y-4 lg:col-span-4">
          {bus && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Thông tin xe chở con &amp; Tài xế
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Tài xế phụ trách</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">
                      {bus.driverName}
                    </span>
                    <QuickCallButton
                      target={{
                        name: `TX. ${bus.driverName}`,
                        phone: bus.driverPhone,
                        roleLabel: `Tài xế xe ${bus.plateNumber}`,
                        calleeRole: 'driver',
                        busId: bus.id,
                        smsBody: `Phụ huynh bé ${student.fullName} liên hệ tài xế xe ${bus.plateNumber}.`,
                      }}
                      label="Gọi"
                      showPhone={false}
                      variant="subtle"
                      className="px-2 py-1 text-[11px]"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Hotline nhà trường</span>
                  <QuickCallButton
                    target={{
                      name: 'Văn phòng Điều hành (Admin)',
                      phone: SCHOOL_INFO.hotline,
                      roleLabel: 'Hotline điều phối trường học',
                      calleeRole: 'admin',
                      busId: bus.id,
                    }}
                    variant="inline"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Trung tâm Liên hệ Tài xế & Tư vấn Văn phòng Admin */}
          <ContactSupportPanel mode="parent" bus={bus ?? null} student={student} />

          {/* Timeline các trạm dừng kèm ước lượng ETA theo tốc độ đo */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Tiến trình lộ trình tuyến {route?.code}
              </h3>
              <Link
                href="/history"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-amber-100 hover:text-amber-950"
              >
                <History className="h-3.5 w-3.5 text-amber-600" />
                <span>Xem lại ({myBusTripRecords.length})</span>
              </Link>
            </div>
            <div className="space-y-3">
              {routeStops.map((stop, idx) => {
                const isChildStop = stop.id === pickupStop?.id;
                const isPassed = bus ? idx < bus.currentStopIndex : false;
                const isNext =
                  bus &&
                  bus.tripStatus === 'in_progress' &&
                  idx === bus.currentStopIndex;
                const est = stopEtaMap.get(stop.id);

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
                        {!isPassed && est && est.status !== 'passed' && (
                          <span className="rounded-full bg-white px-2 py-0.5 font-mono font-bold text-slate-700 ring-1 ring-slate-200">
                            {est.etaMinutes === 0
                              ? 'Đang tới trạm'
                              : `~${est.etaMinutes}p (${est.distanceKm.toFixed(1)} km • ${est.estimatedArrivalTime})`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tóm tắt chuyến đã đi gần nhất của xe chở con */}
          {myBusTripRecords.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <History className="h-3.5 w-3.5 text-amber-600" />
                  <span>Chuyến xe gần nhất đã lưu</span>
                </h3>
                <span className="font-mono text-[11px] font-bold text-emerald-700">
                  {myBusTripRecords[0].totalDistanceKm} km
                </span>
              </div>
              <p className="mt-2 text-xs font-bold text-slate-900">
                {myBusTripRecords[0].routeName}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Tốc độ TB đo được:{' '}
                <strong className="text-slate-800">
                  {myBusTripRecords[0].avgSpeedKmh} km/h
                </strong>{' '}
                (tối đa {myBusTripRecords[0].maxSpeedKmh} km/h) •{' '}
                {myBusTripRecords[0].pointsCount} điểm GPS
              </p>
              {myBusTripRecords[0].gpsStats && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono font-bold text-emerald-700 ring-1 ring-emerald-200/80">
                    Độ phủ GPS: {myBusTripRecords[0].gpsStats.gpsCoveragePct}%
                  </span>
                  {myBusTripRecords[0].gpsStats.bridgedSegmentsCount > 0 && (
                    <span className="rounded-full bg-violet-50 px-2 py-0.5 font-bold text-violet-800 ring-1 ring-violet-200/80">
                      Tự nối {myBusTripRecords[0].gpsStats.bridgedSegmentsCount} đoạn mất sóng
                    </span>
                  )}
                </div>
              )}
              <Link
                href="/history"
                className="mt-3 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
              >
                <Play className="h-3.5 w-3.5 text-amber-400" />
                <span>Xem lại tuyến đường & Phát lại bản đồ</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
