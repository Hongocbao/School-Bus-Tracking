import { AuthSession } from '@/lib/authAccounts';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  TRIP_STATUS_META,
} from '@/lib/utils';
import {
  calculateEtaToStop,
  liveGpsService,
  toLiveBusCode,
} from '@/services';
import { TrackingSnapshot } from '@/types';
import { AiRole, AiScreenContext } from '@/types/ai';

export const QUICK_PROMPTS_BY_ROLE: Record<AiRole, string[]> = {
  guest: [
    'Hướng dẫn đăng ký hồ sơ Phụ huynh hoặc Tài xế mới',
    'Tài khoản demo của Tài xế, Phụ huynh và Admin là gì?',
    'Làm sao liên hệ Văn phòng trường tư vấn tuyến xe hoặc tải App?',
  ],
  driver: [
    'Cách bật phát GPS thật ngoài đường và giữ sáng màn hình?',
    'Làm sao xem và phản hồi tin nhắn từ Phụ huynh hay gọi Admin?',
    'Hướng dẫn gửi cảnh báo kẹt xe và kết thúc chuyến lưu lịch sử',
  ],
  parent: [
    'Xe buýt đang cách trạm đón của con bao xa và khi nào tới?',
    'Cách nhắn xin nghỉ xe hoặc báo người đón thay cho Tài xế/Admin?',
    'Làm sao xem lại tuyến đường xe chở con đã đi hôm nay?',
  ],
  admin: [
    'Hướng dẫn duyệt hồ sơ đăng ký Phụ huynh và phân công xe cho Tài xế',
    'Kiểm tra nhanh tình trạng đội xe, sự cố và phiếu hỗ trợ đang mở',
    'Cách thiết lập trạm trên bản đồ và tính ETA theo tốc độ đo?',
  ],
};

function getVisibleAlertTexts(): string[] {
  if (typeof document === 'undefined') return [];
  const nodes = Array.from(
    document.querySelectorAll('[role="alert"], [data-alert-banner="true"]')
  );
  return nodes
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter((t) => t.length > 0 && t.length <= 280)
    .slice(0, 4);
}

/**
 * Tạo ngữ cảnh màn hình (screenContext) ĐÚNG THEO VAI TRÒ.
 * Tuyệt đối không chèn dữ liệu của học sinh/phụ huynh khác hoặc dữ liệu Admin vào phiên Phụ huynh/Khách.
 */
export function buildRoleScopedScreenContext(params: {
  pathname: string;
  session: AuthSession | null;
  snapshot: TrackingSnapshot;
  simRunning: boolean;
}): AiScreenContext {
  const { pathname, session, snapshot, simRunning } = params;
  const role: AiRole = session?.role ?? 'guest';
  const pageTitle =
    typeof document !== 'undefined' ? document.title : 'Sao Mai Bus';
  const visibleErrors = getVisibleAlertTexts();

  // 1. Vai trò KHÁCH (chưa đăng nhập)
  if (role === 'guest') {
    const shareLabel = pathname.startsWith('/track')
      ? 'Bản đồ xem nhanh (/track)'
      : pathname.startsWith('/find-route')
        ? 'Tra cứu tuyến xe qua gần nhà (/find-route)'
        : pathname.startsWith('/install')
          ? 'Trang tải ứng dụng PWA (/install)'
          : 'Trang Đăng nhập (/login)';
    return {
      route: pathname || '/login',
      pageTitle,
      role: 'guest',
      shareLabel,
      visibleErrors: visibleErrors.length > 0 ? visibleErrors : undefined,
    };
  }

  // 2. Vai trò TÀI XẾ (chỉ cung cấp đúng xe & tuyến được phân công)
  if (role === 'driver') {
    const bus =
      snapshot.buses.find((b) => b.id === session?.busId) ?? snapshot.buses[0];
    const busCode = bus ? toLiveBusCode(bus.id) : 'BUS-01';
    const route = snapshot.routes.find((r) => r.id === bus?.routeId);
    const live = bus ? liveGpsService.getLocalLive(busCode) : null;
    const routeStudents = bus?.routeId
      ? snapshot.students.filter((s) => s.routeId === bus.routeId)
      : [];
    const waiting = routeStudents.filter(
      (s) => s.attendanceStatus === 'waiting'
    ).length;
    const boarded = routeStudents.filter(
      (s) => s.attendanceStatus === 'boarded'
    ).length;
    const dropped = routeStudents.filter(
      (s) => s.attendanceStatus === 'dropped_off'
    ).length;
    const absent = routeStudents.filter(
      (s) => s.attendanceStatus === 'absent'
    ).length;

    const openAlerts = snapshot.incidents
      .filter((i) => i.busId === bus?.id && i.status === 'open')
      .map((i) => `${i.title} (${i.locationName})`);

    const gpsStatus = live
      ? `Tín hiệu cuối cách đây ${Math.max(0, Math.floor((Date.now() - live.updatedAt) / 1000))}s (±${live.accuracy}m)`
      : simRunning
        ? 'Đang bật chế độ giả lập GPS'
        : 'Chưa phát tín hiệu GPS sống';

    return {
      route: pathname,
      pageTitle,
      role: 'driver',
      shareLabel: `Trang Tài xế (${pathname}) • ${busCode}`,
      busId: busCode,
      busPlate: bus?.plateNumber,
      routeName: route?.name,
      gpsStatus,
      speedKmh: live?.speedKmh ?? bus?.speedKmh ?? 0,
      tripStatus: bus ? TRIP_STATUS_META[bus.tripStatus].label : undefined,
      attendanceSummary: `Chờ đón: ${waiting}, Đã lên xe: ${boarded}, Đã xuống xe: ${dropped}, Vắng: ${absent} (Tổng ${routeStudents.length} HS tuyến này)`,
      activeAlerts: openAlerts.length > 0 ? openAlerts : undefined,
      visibleErrors: visibleErrors.length > 0 ? visibleErrors : undefined,
    };
  }

  // 3. Vai trò PHỤ HUYNH (BẢO MẬT: CHỈ con của chính phụ huynh này và xe chở con)
  if (role === 'parent') {
    const phoneDigits = session?.parentPhone?.replace(/\D/g, '') ?? '';
    const ownChildren = snapshot.students.filter(
      (s) =>
        Boolean(session?.studentIds?.includes(s.id)) ||
        (Boolean(phoneDigits) &&
          s.parentPhone.replace(/\D/g, '') === phoneDigits)
    );
    const child = ownChildren[0];
    const route = snapshot.routes.find((r) => r.id === child?.routeId);
    const bus = snapshot.buses.find((b) => b.routeId === child?.routeId);
    const busCode = bus ? toLiveBusCode(bus.id) : undefined;
    const live = busCode ? liveGpsService.getLocalLive(busCode) : null;
    const stops = child?.routeId
      ? snapshot.stops
          .filter((s) => s.routeId === child.routeId)
          .sort((a, b) => a.orderIndex - b.orderIndex)
      : [];
    const pickupStop = stops.find((s) => s.id === child?.stopId);
    const schoolStop = stops.find((s) => s.isSchool) ?? stops[stops.length - 1];
    const targetStop =
      child?.attendanceStatus === 'boarded' ? schoolStop : pickupStop;

    const mergedBus =
      bus && live
        ? {
            ...bus,
            currentLat: live.lat,
            currentLng: live.lng,
            speedKmh: live.speedKmh,
          }
        : bus;
    const eta = calculateEtaToStop(mergedBus, route, stops, targetStop);

    const openAlerts = bus
      ? snapshot.incidents
          .filter((i) => i.busId === bus.id && i.status === 'open')
          .map((i) => `${i.title}: ${i.description}`)
      : [];

    const secAgo = live
      ? Math.max(0, Math.floor((Date.now() - live.updatedAt) / 1000))
      : null;
    const gpsStatus =
      secAgo === null
        ? 'Chờ tín hiệu GPS'
        : secAgo > 30
          ? `Mất tín hiệu (${secAgo}s)`
          : secAgo > 15
            ? `Tín hiệu chậm (${secAgo}s)`
            : `Trực tuyến (${secAgo}s trước)`;

    return {
      route: pathname,
      pageTitle,
      role: 'parent',
      shareLabel: child
        ? `Trang Phụ huynh (${pathname}) • Bé ${child.fullName}`
        : `Trang Phụ huynh (${pathname})`,
      busId: busCode,
      busPlate: bus?.plateNumber,
      routeName: route?.name,
      gpsStatus,
      speedKmh: mergedBus?.speedKmh ?? 0,
      childSummary: child
        ? `Bé ${child.fullName} (${child.grade}) — Trạng thái: ${ATTENDANCE_STATUS_META[child.attendanceStatus].label} • Trạm đón: ${pickupStop?.name ?? '--'} • ${eta.statusLabel}`
        : 'Chưa liên kết học sinh',
      activeAlerts: openAlerts.length > 0 ? openAlerts : undefined,
      visibleErrors: visibleErrors.length > 0 ? visibleErrors : undefined,
    };
  }

  // 4. Vai trò QUẢN TRỊ VIÊN (Admin)
  const runningBuses = snapshot.buses.filter(
    (b) => b.status === 'running' || b.status === 'delayed'
  ).length;
  const boardedTotal = snapshot.students.filter(
    (s) => s.attendanceStatus === 'boarded'
  ).length;
  const openIncidents = snapshot.incidents.filter((i) => i.status === 'open');
  const busSummaries = snapshot.buses
    .map(
      (b) =>
        `${toLiveBusCode(b.id)} (${b.plateNumber}): ${BUS_STATUS_META[b.status].label}, ${b.speedKmh} km/h`
    )
    .join('; ');

  return {
    route: pathname,
    pageTitle,
    role: 'admin',
    shareLabel: `Trang Quản trị (${pathname}) • ${snapshot.buses.length} xe`,
    gpsStatus: simRunning ? 'Đang chạy mô phỏng GPS toàn đội xe' : 'Đang giám sát trực tiếp',
    adminSummary: `Xe đang chạy: ${runningBuses}/${snapshot.buses.length} (${busSummaries}) • Học sinh trên xe: ${boardedTotal}/${snapshot.students.length} • Số tuyến: ${snapshot.routes.length}, Số trạm: ${snapshot.stops.length} • Sự cố mở: ${openIncidents.length}`,
    activeAlerts:
      openIncidents.length > 0
        ? openIncidents.map((i) => `[${i.busPlate}] ${i.title} (${i.locationName})`)
        : undefined,
    visibleErrors: visibleErrors.length > 0 ? visibleErrors : undefined,
  };
}
