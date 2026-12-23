import { AuthSession } from '@/lib/authAccounts';
import {
  ATTENDANCE_STATUS_META,
  BUS_STATUS_META,
  TRIP_STATUS_META,
} from '@/lib/utils';
import {
  calculateEtaToStop,
  evaluateRouteDeviation,
  liveGpsService,
  toLiveBusCode,
} from '@/services';
import {
  CompletedTripRecord,
  RegisteredAccount,
  SupportTicket,
  TrackingSnapshot,
} from '@/types';
import { AiRole, AiScreenContext } from '@/types/ai';

export interface ActiveDomScreenState {
  sectionId: string;
  sectionTitle: string;
  modalTitle?: string;
  visibleHeadings: string[];
  visibleScreenText: string;
  visibleErrors: string[];
}

export const QUICK_PROMPTS_BY_ROLE: Record<AiRole, string[]> = {
  guest: [
    'Hướng dẫn đăng ký hồ sơ Phụ huynh hoặc Tài xế mới',
    'Tài khoản demo của Tài xế, Phụ huynh và Admin là gì?',
    'Làm sao tìm chuyến xe đi qua gần nhà hoặc tải App?',
  ],
  driver: [
    'Cách bật phát GPS thật ngoài đường và giữ sáng màn hình?',
    'Cách ghim trạm thực tế và lưu vệt GPS làm dữ liệu mẫu tuyến?',
    'Làm sao phản hồi tin nhắn Phụ huynh hoặc gọi nhanh Admin?',
  ],
  parent: [
    'Xe buýt đang cách trạm đón của con bao xa và khi nào tới?',
    'Cách nhắn xin nghỉ xe hoặc gọi điện cho Tài xế/Admin?',
    'Làm sao xem lại tuyến đường xe chở con đã đi hôm nay?',
  ],
  admin: [
    'Tóm tắt tình hình đang hiển thị trên màn hình này',
    'Hướng dẫn thao tác chính trên mục mình đang mở',
    'Kiểm tra nhanh lỗi, cảnh báo hoặc việc cần xử lý ngay',
  ],
};

/** Câu hỏi gợi ý động thay đổi theo đúng trang / tab con / Modal đang mở (kiểu Gemini Side Panel) */
export function getContextualQuickPrompts(
  role: AiRole,
  sectionId?: string,
  modalTitle?: string
): string[] {
  if (modalTitle) {
    const lowerModal = modalTitle.toLowerCase();
    if (lowerModal.includes('tạo tuyến') || lowerModal.includes('tuyến đường')) {
      return [
        'Hướng dẫn chấm Điểm xuất bến, Trạm đón và Điểm đích trong khung này',
        'Tuyến chính (nét đậm) và Tuyến phụ (nét nhạt) hoạt động thế nào?',
        'Cách gán xe buýt và duyệt Tài xế mới đăng ký ngay khi tạo tuyến?',
      ];
    }
    if (lowerModal.includes('trạm') || lowerModal.includes('điểm đích')) {
      return [
        'Cách tìm nhanh địa chỉ (KTX, trường học) và áp dụng giờ ETA gợi ý?',
        'Khác nhau giữa Điểm xuất bến, Trạm đón và Điểm đích đến là gì?',
        'Sau khi lưu trạm, bản đồ có tự dò lại đường bám phố không?',
      ];
    }
    if (lowerModal.includes('liên hệ') || lowerModal.includes('gọi')) {
      return [
        'Nên chọn Gọi SIM hay Gọi thoại trực tuyến trên Web (WebRTC)?',
        'Nếu máy không có Micro thì xử lý gọi điện như thế nào?',
        'Làm sao gửi tin nhắn SMS nhanh hoặc mở Zalo từ khung này?',
      ];
    }
  }

  switch (sectionId) {
    case 'admin-support':
      return [
        'Tóm tắt các phiếu Hỗ trợ & Tư vấn đang hiển thị trên màn hình này',
        'Gợi ý câu trả lời lịch sự cho phiếu phụ huynh đang chờ phản hồi',
        'Cách gọi tư vấn trực tiếp hoặc đánh dấu phiếu đã giải quyết?',
      ];
    case 'admin-approvals':
      return [
        'Kiểm tra nhanh các hồ sơ Phụ huynh & Tài xế đang chờ duyệt ở đây',
        'Khi duyệt Tài xế có biển số riêng, nên tạo xe mới hay gán xe sẵn có?',
        'Sau khi duyệt hồ sơ Phụ huynh, tài khoản có đăng nhập được ngay không?',
      ];
    case 'admin-routes':
      return [
        'Hướng dẫn chấm Điểm xuất bến, Trạm đón & Điểm đích trực tiếp trên bản đồ',
        'Cách dùng Dò đường bám phố (Chính & Phụ) và đổi tuyến phụ thành chính?',
        'Cách gán thêm xe buýt hoặc Tài xế mới đăng ký vào tuyến đang xem?',
      ];
    case 'admin-buses':
      return [
        'Kiểm tra trạng thái các xe buýt trên màn hình và xe nào đang chạy?',
        'Cách thêm xe buýt mới và phân tuyến để cấp mã phát GPS BUS-XX?',
        'Làm sao gọi nhanh tài xế ngay từ bảng quản lý đội xe?',
      ];
    case 'admin-students':
      return [
        'Hướng dẫn thêm học sinh mới và gắn đúng tuyến + trạm đón',
        'Cách lọc học sinh chưa lên xe hoặc gọi nhanh phụ huynh?',
        'Tóm tắt danh sách học sinh đang hiển thị trên màn hình này',
      ];
    case 'admin-incidents':
      return [
        'Tóm tắt các cảnh báo sự cố đang mở và mức độ ưu tiên xử lý',
        'Quy trình xử lý sự cố kẹt xe / hỏng xe và đánh dấu đã giải quyết?',
        'Phụ huynh có tự động nhìn thấy cảnh báo sự cố trên máy họ không?',
      ];
    case 'admin-history':
    case 'page-history':
      return [
        'Phân tích quãng đường, tốc độ trung bình của chuyến xe đang mở',
        'Cách dùng vệt GPS thật làm lộ trình mẫu tuyến và xuất file JSON/CSV?',
        'Hướng dẫn tua phát lại đường đi của xe trên bản đồ OpenStreetMap',
      ];
    case 'admin-qr':
      return [
        'Hướng dẫn dùng 2 mã QR này để test thực tế bằng điện thoại ngoài đường',
        'Mã QR có tự cập nhật đúng tên miền hiện tại không?',
        'Nên gửi mã QR nào cho Tài xế và mã nào cho Phụ huynh?',
      ];
    case 'admin-live':
      return [
        'Tóm tắt nhanh tình trạng các xe, cảnh báo lệch tuyến hoặc mất kết nối đang hiển thị',
        'Cách dùng Client mô phỏng GPS để thử kịch bản Lệch tuyến & Mất kết nối?',
        'Giải thích nhật ký gói tin POST /api/gps/telemetry gửi từ xe về Server',
      ];
    case 'driver-trip':
      return [
        'Hướng dẫn bật phát GPS thật ngoài đường và giữ sáng màn hình',
        'Cách ghim vị trí đang đứng làm Trạm và lưu vệt GPS làm mẫu tuyến?',
        'Khi nào nên bấm Kết thúc chuyến để tự lưu lịch sử hành trình?',
      ];
    case 'driver-attendance':
      return [
        'Tóm tắt sĩ số học sinh đang chờ đón / đã lên xe trên màn hình này',
        'Quy tắc chuyển trạng thái điểm danh (Chờ đón → Lên xe → Xuống xe / Vắng)?',
        'Làm sao gọi nhanh phụ huynh nếu học sinh chưa có mặt tại trạm?',
      ];
    case 'driver-map':
      return [
        'Giải thích vòng tròn sai số GPS và vệt đường màu đang vẽ trên bản đồ',
        'Làm sao so sánh GPS thật với chế độ Giả lập trên màn hình này?',
        'Tại sao cần đứng nơi thoáng đãng khi phát GPS thật?',
      ];
    case 'driver-incident':
      return [
        'Hướng dẫn trả lời nhanh tin nhắn phụ huynh bằng 1 chạm an toàn',
        'Cách gửi cảnh báo kẹt xe / hỏng xe tới Admin và Phụ huynh?',
        'Khi nào nên gọi Hotline Điều hành thay vì nhắn tin?',
      ];
    case 'page-find-route':
      return [
        'Giải thích các tuyến xe phù hợp và số chỗ trống đang hiển thị',
        'Cách lọc theo khung giờ đón, bán kính và chấm vị trí nhà lên bản đồ?',
        'Nếu gần nhà chưa có trạm thì gửi đề xuất mở trạm cho Admin thế nào?',
      ];
    case 'page-track':
      return [
        'Giải thích tốc độ, hướng đi và trạng thái tín hiệu GPS đang hiển thị',
        'Cách ghim trạm tùy chọn trên bản đồ để tính ETA theo tốc độ thực tế?',
        'Cảnh báo mất tín hiệu sau 15 giây / 30 giây hoạt động như thế nào?',
      ];
    case 'page-install':
      return [
        'Hướng dẫn cài ứng dụng School Bus về màn hình chính Android / iPhone',
        'Cách cài App trên máy tính Windows / Mac bằng Chrome hoặc Edge?',
        'Sau khi cài PWA có dùng được GPS ngoài đường như App thật không?',
      ];
    case 'auth-register':
      return [
        'Hướng dẫn điền đầy đủ hồ sơ Đăng ký Phụ huynh hoặc Tài xế trên màn hình này',
        'Cách dùng nút Tìm tuyến qua gần nhà để tự chọn tuyến & trạm đón?',
        'Sau khi nộp hồ sơ, bao lâu thì đăng nhập được vào hệ thống?',
      ];
    case 'auth-login':
      return [
        'Cho tôi danh sách tài khoản demo nhanh của Tài xế, Phụ huynh và Admin',
        'Muốn đăng ký tài khoản Phụ huynh hoặc Tài xế mới thì bấm vào đâu?',
        'Cách quét Mã QR trên trang này để mở nhanh trên điện thoại?',
      ];
    case 'parent-dashboard':
      return [
        'Xe chở con hiện đang ở đâu, chạy bao nhiêu km/h và mấy phút nữa tới trạm?',
        'Giải thích trạng thái điểm danh của con và lịch sử chuyến gần nhất',
        'Cách nhắn xin nghỉ xe hoặc gọi trực tiếp cho Tài xế / Văn phòng trường?',
      ];
    default:
      return QUICK_PROMPTS_BY_ROLE[role];
  }
}

function getFallbackSectionByPath(
  pathname: string,
  role: AiRole
): { sectionId: string; sectionTitle: string } {
  if (pathname.startsWith('/find-route')) {
    return {
      sectionId: 'page-find-route',
      sectionTitle: 'Tìm tuyến xe gần nhà',
    };
  }
  if (pathname.startsWith('/track')) {
    return {
      sectionId: 'page-track',
      sectionTitle: 'Theo dõi GPS trực tiếp',
    };
  }
  if (pathname.startsWith('/history')) {
    return {
      sectionId: 'page-history',
      sectionTitle: 'Lịch sử hành trình & Phát lại',
    };
  }
  if (pathname.startsWith('/install')) {
    return {
      sectionId: 'page-install',
      sectionTitle: 'Tải & cài đặt App PWA',
    };
  }
  if (pathname.startsWith('/driver')) {
    return { sectionId: 'driver-trip', sectionTitle: 'Trang Tài xế' };
  }
  if (pathname.startsWith('/parent')) {
    return { sectionId: 'parent-dashboard', sectionTitle: 'Trang Phụ huynh' };
  }
  if (pathname.startsWith('/admin')) {
    return { sectionId: 'admin-live', sectionTitle: 'Trang Quản trị' };
  }
  if (role === 'guest') {
    return { sectionId: 'auth-login', sectionTitle: 'Cổng Đăng nhập' };
  }
  return { sectionId: 'general', sectionTitle: 'School Bus Tracking' };
}

/**
 * Đọc trực tiếp trạng thái màn hình hiện tại trên DOM (tab con đang mở, Modal đang mở,
 * tiêu đề chính, văn bản đang hiển thị và các banner lỗi) — luôn loại trừ khung AI.
 */
export function readLiveDomScreenState(
  pathname: string,
  role: AiRole
): ActiveDomScreenState {
  const fallback = getFallbackSectionByPath(pathname, role);
  if (typeof document === 'undefined') {
    return {
      sectionId: fallback.sectionId,
      sectionTitle: fallback.sectionTitle,
      visibleHeadings: [],
      visibleScreenText: '',
      visibleErrors: [],
    };
  }

  // 1. Kiểm tra có Modal ứng dụng nào đang mở (bỏ qua chính khung AI)
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(
    (el) => !el.closest('[data-ai-assistant-ui="true"]')
  );
  const activeModal = dialogs[dialogs.length - 1] ?? null;
  const modalTitle = activeModal
    ? activeModal
        .querySelector('#modal-title, h1, h2')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || undefined
    : undefined;

  // 2. Đọc tab con / phân khu hiện tại qua data-ai-section
  const sectionEl = document.querySelector<HTMLElement>('[data-ai-section]');
  const sectionId = sectionEl?.dataset.aiSection || fallback.sectionId;
  const sectionTitle =
    sectionEl?.dataset.aiTitle ||
    document
      .querySelector('main h1, main h2')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim() ||
    fallback.sectionTitle;

  // 3. Đọc các thông báo lỗi / cảnh báo trên màn hình (trừ khung AI)
  const visibleErrors = Array.from(
    document.querySelectorAll('[role="alert"], [data-alert-banner="true"]')
  )
    .filter((el) => !el.closest('[data-ai-assistant-ui="true"]'))
    .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter((t) => t.length > 0 && t.length <= 280)
    .slice(0, 4);

  // 4. Đọc các tiêu đề & nội dung văn bản đang hiển thị trong Modal (nếu đang mở) hoặc <main>
  const scopeRoot: HTMLElement | null =
    (activeModal as HTMLElement | null) ??
    (sectionEl as HTMLElement | null) ??
    document.querySelector('main') ??
    document.body;

  const visibleHeadings = scopeRoot
    ? Array.from(scopeRoot.querySelectorAll('h1, h2, h3'))
        .filter((el) => !el.closest('[data-ai-assistant-ui="true"]'))
        .map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        .filter((t) => t.length >= 2 && t.length <= 120)
        .slice(0, 6)
    : [];

  let visibleScreenText = '';
  if (scopeRoot) {
    const rawText = (scopeRoot.innerText || scopeRoot.textContent || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
    visibleScreenText = rawText.slice(0, 1900);
  }

  return {
    sectionId,
    sectionTitle,
    modalTitle,
    visibleHeadings,
    visibleScreenText,
    visibleErrors,
  };
}

/**
 * Tạo ngữ cảnh màn hình (screenContext) ĐÚNG THEO VAI TRÒ & ĐÚNG TAB/MODAL ĐANG MỞ.
 * Tuyệt đối không chèn dữ liệu của học sinh/phụ huynh khác hoặc dữ liệu Admin vào phiên Phụ huynh/Khách.
 */
export function buildRoleScopedScreenContext(params: {
  pathname: string;
  session: AuthSession | null;
  snapshot: TrackingSnapshot;
  simRunning: boolean;
  tripRecords?: CompletedTripRecord[];
  registeredAccounts?: RegisteredAccount[];
  supportTickets?: SupportTicket[];
  domState?: ActiveDomScreenState;
}): AiScreenContext {
  const {
    pathname,
    session,
    snapshot,
    simRunning,
    tripRecords = [],
    registeredAccounts = [],
    supportTickets = [],
  } = params;
  const role: AiRole = session?.role ?? 'guest';
  const pageTitle =
    typeof document !== 'undefined' ? document.title : 'School Bus Tracking';
  const dom = params.domState ?? readLiveDomScreenState(pathname, role);

  const modalSuffix = dom.modalTitle ? ` • Hộp thoại: ${dom.modalTitle}` : '';

  // 1. Vai trò KHÁCH (chưa đăng nhập)
  if (role === 'guest') {
    return {
      route: pathname || '/login',
      pageTitle,
      role: 'guest',
      activeSectionId: dom.sectionId,
      activeSectionTitle: dom.sectionTitle,
      activeModalTitle: dom.modalTitle,
      shareLabel: `${dom.sectionTitle} (${pathname || '/login'})${modalSuffix}`,
      visibleHeadings: dom.visibleHeadings,
      visibleScreenText: dom.visibleScreenText || undefined,
      visibleErrors:
        dom.visibleErrors.length > 0 ? dom.visibleErrors : undefined,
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

    const driverTickets = supportTickets.filter(
      (t) => t.busId === bus?.id && t.status !== 'resolved'
    );

    const gpsStatus = live
      ? `Tín hiệu cuối cách đây ${Math.max(0, Math.floor((Date.now() - live.updatedAt) / 1000))}s (±${live.accuracy}m)`
      : simRunning
        ? 'Đang bật chế độ giả lập GPS'
        : 'Chưa phát tín hiệu GPS sống';

    return {
      route: pathname,
      pageTitle,
      role: 'driver',
      activeSectionId: dom.sectionId,
      activeSectionTitle: dom.sectionTitle,
      activeModalTitle: dom.modalTitle,
      shareLabel: `${dom.sectionTitle} (${pathname}) • ${busCode}${modalSuffix}`,
      visibleHeadings: dom.visibleHeadings,
      visibleScreenText: dom.visibleScreenText || undefined,
      busId: busCode,
      busPlate: bus?.plateNumber,
      routeName: route?.name,
      gpsStatus,
      speedKmh: live?.speedKmh ?? bus?.speedKmh ?? 0,
      tripStatus: bus ? TRIP_STATUS_META[bus.tripStatus].label : undefined,
      attendanceSummary: `Chờ đón: ${waiting}, Đã lên xe: ${boarded}, Đã xuống xe: ${dropped}, Vắng: ${absent} (Tổng ${routeStudents.length} HS tuyến này)`,
      supportSummary:
        driverTickets.length > 0
          ? `${driverTickets.length} tin nhắn phụ huynh/hỗ trợ đang mở trên xe ${bus?.plateNumber ?? busCode}`
          : undefined,
      activeAlerts: openAlerts.length > 0 ? openAlerts : undefined,
      visibleErrors:
        dom.visibleErrors.length > 0 ? dom.visibleErrors : undefined,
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
      activeSectionId: dom.sectionId,
      activeSectionTitle: dom.sectionTitle,
      activeModalTitle: dom.modalTitle,
      shareLabel: child
        ? `${dom.sectionTitle} (${pathname}) • Bé ${child.fullName}${modalSuffix}`
        : `${dom.sectionTitle} (${pathname})${modalSuffix}`,
      visibleHeadings: dom.visibleHeadings,
      visibleScreenText: dom.visibleScreenText || undefined,
      busId: busCode,
      busPlate: bus?.plateNumber,
      routeName: route?.name,
      gpsStatus,
      speedKmh: mergedBus?.speedKmh ?? 0,
      childSummary: child
        ? `Bé ${child.fullName} (${child.grade}) — Trạng thái: ${ATTENDANCE_STATUS_META[child.attendanceStatus].label} • Trạm đón: ${pickupStop?.name ?? '--'} • ${eta.statusLabel}`
        : 'Chưa liên kết học sinh',
      activeAlerts: openAlerts.length > 0 ? openAlerts : undefined,
      visibleErrors:
        dom.visibleErrors.length > 0 ? dom.visibleErrors : undefined,
    };
  }

  // 4. Vai trò QUẢN TRỊ VIÊN (Admin) — cập nhật linh hoạt theo ĐÚNG tab con / trang / Modal đang mở
  const runningBuses = snapshot.buses.filter(
    (b) => b.status === 'running' || b.status === 'delayed'
  ).length;
  const boardedTotal = snapshot.students.filter(
    (s) => s.attendanceStatus === 'boarded'
  ).length;
  const openIncidents = snapshot.incidents.filter((i) => i.status === 'open');
  const pendingAccounts = registeredAccounts.filter(
    (a) => a.status === 'pending'
  );
  const openTickets = supportTickets.filter((t) => t.status !== 'resolved');

  const busSummaries = snapshot.buses
    .map(
      (b) =>
        `${toLiveBusCode(b.id)} (${b.plateNumber}): ${BUS_STATUS_META[b.status].label}, ${b.speedKmh} km/h`
    )
    .join('; ');

  // Nhãn chi tiết sống động đúng theo tab con Admin đang xem (VD: Hỗ trợ & Tư vấn • 1 phiếu chờ)
  let detailBadge = `${snapshot.buses.length} xe`;
  if (dom.sectionId === 'admin-support') {
    detailBadge = `${openTickets.length} phiếu đang mở / ${supportTickets.length} phiếu`;
  } else if (dom.sectionId === 'admin-approvals') {
    detailBadge = `${pendingAccounts.length} hồ sơ chờ duyệt`;
  } else if (dom.sectionId === 'admin-routes') {
    detailBadge = `${snapshot.routes.length} tuyến • ${snapshot.stops.length} trạm`;
  } else if (dom.sectionId === 'admin-students') {
    detailBadge = `${snapshot.students.length} học sinh`;
  } else if (dom.sectionId === 'admin-incidents') {
    detailBadge = `${openIncidents.length} sự cố mở`;
  } else if (
    dom.sectionId === 'admin-history' ||
    dom.sectionId === 'page-history'
  ) {
    detailBadge = `${tripRecords.length} chuyến đã lưu`;
  }

  const shareLabel = dom.modalTitle
    ? `Cửa sổ "${dom.modalTitle}" (${dom.sectionTitle})`
    : `${dom.sectionTitle} (${pathname}) • ${detailBadge}`;

  const offRouteSummaries = snapshot.buses
    .map((b) => {
      const route = snapshot.routes.find((r) => r.id === b.routeId);
      const stops = snapshot.stops.filter((s) => s.routeId === b.routeId);
      const dev = evaluateRouteDeviation(
        { lat: b.currentLat, lng: b.currentLng },
        route,
        stops
      );
      return dev.isOffRoute
        ? `[${b.plateNumber}] CẢNH BÁO LỆCH TUYẾN +${dev.deviationMeters}m`
        : null;
    })
    .filter((v): v is string => Boolean(v));

  const combinedAdminAlerts = [
    ...offRouteSummaries,
    ...openIncidents.map((i) => `[${i.busPlate}] ${i.title} (${i.locationName})`),
  ];

  return {
    route: pathname,
    pageTitle,
    role: 'admin',
    activeSectionId: dom.sectionId,
    activeSectionTitle: dom.sectionTitle,
    activeModalTitle: dom.modalTitle,
    shareLabel,
    visibleHeadings: dom.visibleHeadings,
    visibleScreenText: dom.visibleScreenText || undefined,
    gpsStatus: simRunning
      ? 'Đang chạy mô phỏng GPS toàn đội xe'
      : 'Đang giám sát trực tiếp',
    adminSummary: `Xe đang chạy: ${runningBuses}/${snapshot.buses.length} (${busSummaries}) • Học sinh trên xe: ${boardedTotal}/${snapshot.students.length} • Số tuyến: ${snapshot.routes.length}, Số trạm: ${snapshot.stops.length} • Sự cố mở: ${openIncidents.length} • Cảnh báo lệch tuyến: ${offRouteSummaries.length}`,
    supportSummary:
      supportTickets.length > 0
        ? `Tổng ${supportTickets.length} phiếu hỗ trợ (${openTickets.length} chưa giải quyết): ${openTickets
            .slice(0, 3)
            .map((t) => `[${t.senderName}] ${t.subject}`)
            .join(' | ')}`
        : 'Chưa có phiếu hỗ trợ mở',
    approvalsSummary:
      pendingAccounts.length > 0
        ? `${pendingAccounts.length} hồ sơ chờ duyệt: ${pendingAccounts
            .slice(0, 4)
            .map((a) => `${a.displayName} (${a.role === 'driver' ? 'Tài xế' : 'Phụ huynh'})`)
            .join(', ')}`
        : 'Không có hồ sơ tồn đọng chờ duyệt',
    tripsSummary:
      tripRecords.length > 0
        ? `${tripRecords.length} chuyến lịch sử gần nhất (mới nhất: ${tripRecords[0].busPlate}, ${tripRecords[0].totalDistanceKm} km, TB ${tripRecords[0].avgSpeedKmh} km/h)`
        : undefined,
    activeAlerts:
      combinedAdminAlerts.length > 0 ? combinedAdminAlerts : undefined,
    visibleErrors:
      dom.visibleErrors.length > 0 ? dom.visibleErrors : undefined,
  };
}
