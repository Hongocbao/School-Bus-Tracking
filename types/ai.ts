export type AiRole = 'guest' | 'driver' | 'parent' | 'admin';

export interface AiChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AiChatMessage extends AiChatTurn {
  id: string;
  imagePreview?: string;
  createdAt: string;
  isError?: boolean;
}

export interface AiScreenContext {
  route: string;
  pageTitle: string;
  role: AiRole;
  shareLabel: string;
  /** Mã phân khu / tab đang mở (VD: admin-support, admin-routes, driver-attendance) */
  activeSectionId?: string;
  /** Tên hiển thị của tab / màn hình con đang mở */
  activeSectionTitle?: string;
  /** Tiêu đề hộp thoại Modal đang mở (nếu có) */
  activeModalTitle?: string;
  /** Các tiêu đề lớn đang nhìn thấy trên màn hình */
  visibleHeadings?: string[];
  /** Tóm tắt nội dung văn bản thực tế đang hiển thị trên màn hình / Modal */
  visibleScreenText?: string;
  busId?: string;
  busPlate?: string;
  routeName?: string;
  gpsStatus?: string;
  speedKmh?: number;
  tripStatus?: string;
  attendanceSummary?: string;
  childSummary?: string;
  adminSummary?: string;
  supportSummary?: string;
  approvalsSummary?: string;
  tripsSummary?: string;
  activeAlerts?: string[];
  visibleErrors?: string[];
}

export interface AiGuideRequestPayload {
  messages: AiChatTurn[];
  screenContext?: AiScreenContext | null;
  imageBase64?: string | null;
  imageMimeType?: string | null;
}

export interface AiGuideResponsePayload {
  reply: string;
  model?: string;
  error?: string;
}
