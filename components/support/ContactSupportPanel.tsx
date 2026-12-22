'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Headphones,
  MessageSquare,
  Phone,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { SCHOOL_INFO } from '@/data/mock';
import {
  SUPPORT_CATEGORY_META,
  SUPPORT_STATUS_META,
} from '@/services/supportService';
import { extractFieldErrors, supportTicketSchema } from '@/lib/validators';
import {
  Bus,
  Student,
  SupportTicketCategory,
  SupportTicketTarget,
} from '@/types';
import { cn, formatPhone, formatRelativeMinutes } from '@/lib/utils';
import { QuickCallButton } from '@/components/call/QuickCallButton';

interface ContactSupportPanelProps {
  mode: 'parent' | 'driver' | 'guest';
  bus?: Bus | null;
  student?: Student | null;
  compact?: boolean;
  onSuccess?: () => void;
}

const PARENT_CATEGORIES: SupportTicketCategory[] = [
  'leave_request',
  'pickup_change',
  'route_consult',
  'feedback_urgent',
];

const GUEST_CATEGORIES: SupportTicketCategory[] = [
  'route_consult',
  'registration_help',
  'feedback_urgent',
];

const DRIVER_QUICK_REPLIES = [
  'Đã nhận thông tin từ phụ huynh, cảm ơn gia đình!',
  'Xe đang di chuyển tới trạm, dự kiến khoảng 5 phút nữa ạ.',
  'Đã chuyển thông tin này báo cáo thêm cho Văn phòng nhà trường.',
];

export function ContactSupportPanel({
  mode,
  bus = null,
  student = null,
  compact = false,
  onSuccess,
}: ContactSupportPanelProps) {
  const { session } = useAuth();
  const {
    supportTickets,
    createSupportTicket,
    replySupportTicket,
    updateSupportTicketStatus,
    pushToast,
  } = useTracking();

  const defaultTarget: SupportTicketTarget =
    mode === 'parent' ? 'driver' : 'admin';
  const defaultCategory: SupportTicketCategory =
    mode === 'parent'
      ? 'leave_request'
      : mode === 'driver'
        ? 'driver_support'
        : 'route_consult';

  const [target, setTarget] = useState<SupportTicketTarget>(defaultTarget);
  const [category, setCategory] =
    useState<SupportTicketCategory>(defaultCategory);
  const [senderName, setSenderName] = useState(
    session?.displayName ?? (mode === 'parent' ? student?.parentName ?? '' : '')
  );
  const [senderPhone, setSenderPhone] = useState(
    session?.parentPhone ??
      (mode === 'parent'
        ? student?.parentPhone ?? ''
        : mode === 'driver'
          ? bus?.driverPhone ?? ''
          : '')
  );
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  // Lọc các yêu cầu thuộc đúng phạm vi quyền (không bao giờ lộ phiếu của phụ huynh/xe khác!)
  const scopedTickets = useMemo(() => {
    if (mode === 'guest') return [];
    if (mode === 'parent') {
      const phoneDigits = (
        session?.parentPhone ??
        student?.parentPhone ??
        ''
      ).replace(/\D/g, '');
      return supportTickets.filter((t) => {
        if (student && t.studentId && t.studentId === student.id) return true;
        if (
          session?.email &&
          t.senderEmail &&
          t.senderEmail.toLowerCase() === session.email.toLowerCase()
        ) {
          return true;
        }
        if (
          phoneDigits &&
          t.senderPhone.replace(/\D/g, '') === phoneDigits
        ) {
          return true;
        }
        return false;
      });
    }
    // Tài xế: thấy tin nhắn gửi cho xe mình (từ phụ huynh tuyến mình) + yêu cầu mình gửi Admin
    return supportTickets.filter((t) => {
      if (bus && t.busId === bus.id && t.target === 'driver') return true;
      if (
        session?.email &&
        t.senderEmail &&
        t.senderEmail.toLowerCase() === session.email.toLowerCase()
      ) {
        return true;
      }
      return false;
    });
  }, [mode, supportTickets, session, student, bus]);

  const handleSelectCategory = (cat: SupportTicketCategory) => {
    setCategory(cat);
    if (mode === 'parent') {
      setTarget(SUPPORT_CATEGORY_META[cat].defaultTarget);
    }
    if (!subject.trim()) {
      setSubject(SUPPORT_CATEGORY_META[cat].label);
    }
    setErrors((prev) => ({ ...prev, subject: '' }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedName =
      senderName.trim() ||
      session?.displayName ||
      (mode === 'parent' ? student?.parentName ?? '' : bus?.driverName ?? '');
    const resolvedPhone =
      senderPhone.trim() ||
      session?.parentPhone ||
      (mode === 'parent' ? student?.parentPhone ?? '' : bus?.driverPhone ?? '');

    const parsed = supportTicketSchema.safeParse({
      senderName: resolvedName,
      senderPhone: resolvedPhone,
      target: mode === 'driver' || mode === 'guest' ? 'admin' : target,
      category,
      subject,
      message,
    });

    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Chưa thể gửi yêu cầu hỗ trợ',
        description: 'Vui lòng điền đầy đủ thông tin và nội dung cần tư vấn.',
      });
      return;
    }

    setSending(true);
    try {
      await createSupportTicket({
        senderRole: session?.role ?? 'guest',
        senderName: parsed.data.senderName,
        senderPhone: parsed.data.senderPhone,
        senderEmail: session?.email,
        target: parsed.data.target,
        busId: bus?.id ?? null,
        busPlate: bus?.plateNumber,
        studentId: student?.id,
        studentName: student?.fullName,
        category: parsed.data.category,
        subject: parsed.data.subject,
        message: parsed.data.message,
      });
      setSubject('');
      setMessage('');
      setErrors({});
      onSuccess?.();
    } finally {
      setSending(false);
    }
  };

  const busIsMoving = bus?.status === 'running';

  return (
    <div className={cn('space-y-4', !compact && 'rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs')}>
      {/* Khối gọi điện trực tiếp hợp lý theo từng vai trò */}
      <div className="space-y-2.5">
        {!compact && (
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Headphones className="h-4 w-4 text-emerald-600" />
              <span>
                {mode === 'parent'
                  ? 'Liên hệ Tài xế & Văn phòng tư vấn'
                  : mode === 'driver'
                    ? 'Liên hệ Điều hành Admin & Lời nhắn Phụ huynh'
                    : 'Liên hệ Văn phòng trường tư vấn tuyến xe'}
              </span>
            </h3>
          </div>
        )}

        {/* Lưu ý an toàn giao thông thực tế khi xe đang chạy */}
        {mode === 'parent' && busIsMoving && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-950">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Lưu ý an toàn:</strong> Xe {bus?.plateNumber} hiện đang
              lưu thông. Vui lòng ưu tiên <strong>gửi lời nhắn bên dưới</strong>{' '}
              hoặc gọi <strong>Văn phòng điều hành</strong> để tránh làm tài xế
              mất tập trung khi lái xe.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <QuickCallButton
            target={{
              name: 'Văn phòng Điều hành (Admin)',
              phone: SCHOOL_INFO.hotline,
              roleLabel: 'Hotline hỗ trợ & điều phối trường học',
              calleeRole: 'admin',
              busId: bus?.id ?? null,
              smsBody:
                mode === 'parent' && student
                  ? `Phụ huynh bé ${student.fullName} (${student.grade}) cần liên hệ Văn phòng điều hành.`
                  : 'Xin chào Văn phòng điều hành Sao Mai Bus, tôi cần hỗ trợ tư vấn tuyến xe.',
            }}
            label="Hotline Điều hành"
            variant="dark"
            className="w-full"
          />

          {mode === 'parent' && bus && (
            <QuickCallButton
              target={{
                name: `TX. ${bus.driverName}`,
                phone: bus.driverPhone,
                roleLabel: `Tài xế xe ${bus.plateNumber}`,
                calleeRole: 'driver',
                busId: bus.id,
                smsBody: student
                  ? `Chào tài xế ${bus.driverName}, phụ huynh bé ${student.fullName} liên hệ về chuyến xe ${bus.plateNumber}.`
                  : undefined,
                safetyWarning: busIsMoving
                  ? `Xe ${bus.plateNumber} hiện đang di chuyển. Nếu không quá khẩn cấp, anh/chị ưu tiên nhắn tin để đảm bảo an toàn cho tài xế.`
                  : undefined,
              }}
              label={`Gọi TX. ${bus.driverName}`}
              variant="primary"
              className="w-full"
            />
          )}
        </div>
      </div>

      {/* Form gửi yêu cầu hỗ trợ / lời nhắn trực tuyến */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
      >
        <p className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
          <MessageSquare className="h-3.5 w-3.5 text-amber-600" />
          <span>
            {mode === 'driver'
              ? 'Gửi yêu cầu hỗ trợ tới Quản trị viên (Admin)'
              : 'Gửi lời nhắn / Yêu cầu tư vấn trực tuyến'}
          </span>
        </p>

        {/* Chọn người nhận (chỉ cho Phụ huynh: chọn Tài xế hoặc Admin) */}
        {mode === 'parent' && (
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white p-1 ring-1 ring-slate-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => setTarget('driver')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg py-2 transition',
                target === 'driver'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              )}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Nhắn Tài xế xe con</span>
            </button>
            <button
              type="button"
              onClick={() => setTarget('admin')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg py-2 transition',
                target === 'admin'
                  ? 'bg-slate-900 text-amber-400 shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Tư vấn với Admin</span>
            </button>
          </div>
        )}

        {/* Nút chủ đề nhanh */}
        {mode !== 'driver' && (
          <div className="flex flex-wrap gap-1.5">
            {(mode === 'parent' ? PARENT_CATEGORIES : GUEST_CATEGORIES).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleSelectCategory(cat)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-bold transition',
                    category === cat
                      ? 'border-amber-500 bg-amber-100 text-amber-950'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                  )}
                >
                  {SUPPORT_CATEGORY_META[cat].label}
                </button>
              )
            )}
          </div>
        )}

        {/* Thông tin người gửi (hiện khi là Khách chưa đăng nhập) */}
        {mode === 'guest' && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Họ và tên <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => {
                  setSenderName(e.target.value);
                  setErrors((p) => ({ ...p, senderName: '' }));
                }}
                placeholder="VD: Nguyễn Văn An"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-amber-500"
              />
              {errors.senderName && (
                <p className="mt-1 text-[11px] text-rose-600">
                  {errors.senderName}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Số điện thoại liên hệ <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                value={senderPhone}
                onChange={(e) => {
                  setSenderPhone(e.target.value);
                  setErrors((p) => ({ ...p, senderPhone: '' }));
                }}
                placeholder="VD: 0909123456"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
              />
              {errors.senderPhone && (
                <p className="mt-1 text-[11px] text-rose-600">
                  {errors.senderPhone}
                </p>
              )}
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">
            Tiêu đề <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setErrors((p) => ({ ...p, subject: '' }));
            }}
            placeholder={
              mode === 'driver'
                ? 'VD: Đề xuất kiểm tra điều hòa xe trước ca chiều'
                : mode === 'parent'
                  ? 'VD: Sáng mai bé xin nghỉ không đi xe buýt'
                  : 'VD: Tư vấn tuyến xe khu vực Quận Bình Thạnh'
            }
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-amber-500"
          />
          {errors.subject && (
            <p className="mt-1 text-[11px] text-rose-600">{errors.subject}</p>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">
            Nội dung chi tiết <span className="text-rose-500">*</span>
          </label>
          <textarea
            rows={3}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setErrors((p) => ({ ...p, message: '' }));
            }}
            placeholder={
              mode === 'driver'
                ? 'Mô tả vấn đề kỹ thuật, điều phối hoặc hỗ trợ cần Văn phòng xử lý...'
                : 'Nhập rõ địa chỉ, giờ đón/nghỉ học hoặc câu hỏi cần nhà trường tư vấn...'
            }
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-amber-500"
          />
          {errors.message && (
            <p className="mt-1 text-[11px] text-rose-600">{errors.message}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={sending}
          className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
        >
          <Send className="h-3.5 w-3.5" />
          <span>
            {sending
              ? 'Đang gửi...'
              : mode === 'driver'
                ? 'Gửi yêu cầu tới Quản trị viên'
                : target === 'driver' && mode === 'parent'
                  ? 'Gửi lời nhắn cho Tài xế'
                  : 'Gửi yêu cầu tư vấn tới Admin'}
          </span>
        </button>
      </form>

      {/* Danh sách tin nhắn / phản hồi trực tiếp theo đúng phạm vi vai trò */}
      {mode !== 'guest' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              {mode === 'driver'
                ? `Tin nhắn từ Phụ huynh tuyến này & Admin (${scopedTickets.length})`
                : `Lịch sử yêu cầu & Phản hồi (${scopedTickets.length})`}
            </h4>
          </div>

          {scopedTickets.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3.5 py-4 text-center text-xs text-slate-500">
              Chưa có yêu cầu hỗ trợ hay tin nhắn nào.
            </p>
          ) : (
            <div className="space-y-2.5">
              {scopedTickets.slice(0, 6).map((ticket) => {
                const stMeta = SUPPORT_STATUS_META[ticket.status];
                return (
                  <div
                    key={ticket.id}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                            stMeta.badgeClass
                          )}
                        >
                          {stMeta.label}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          {ticket.target === 'driver'
                            ? 'Gửi Tài xế'
                            : 'Gửi Admin'}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {formatRelativeMinutes(ticket.updatedAt)}
                      </span>
                    </div>

                    <p className="mt-1.5 font-extrabold text-slate-900">
                      {ticket.subject}
                    </p>
                    <p className="mt-0.5 text-slate-600">{ticket.message}</p>

                    {mode === 'driver' && ticket.senderRole === 'parent' && (
                      <p className="mt-1 text-[11px] font-semibold text-slate-500">
                        PH: {ticket.senderName} ({formatPhone(ticket.senderPhone)})
                        {ticket.studentName ? ` • Bé ${ticket.studentName}` : ''}
                      </p>
                    )}

                    {/* Các phản hồi từ Admin / Tài xế */}
                    {ticket.replies.length > 0 && (
                      <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5">
                        {ticket.replies.map((rep) => (
                          <div
                            key={rep.id}
                            className="rounded-lg bg-emerald-50/70 px-3 py-2 text-[11.5px] text-emerald-950"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1 font-bold text-emerald-800">
                                <UserCheck className="h-3 w-3" />
                                {rep.senderName} (
                                {rep.senderRole === 'admin'
                                  ? 'Quản trị viên'
                                  : 'Tài xế'}
                                )
                              </span>
                              <span className="text-[10px] text-emerald-700/70">
                                {formatRelativeMinutes(rep.createdAt)}
                              </span>
                            </div>
                            <p className="mt-0.5">{rep.message}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Nút trả lời nhanh 1 chạm cho Tài xế (an toàn trên điện thoại) */}
                    {mode === 'driver' &&
                      ticket.target === 'driver' &&
                      ticket.status !== 'resolved' && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                          {DRIVER_QUICK_REPLIES.slice(0, 2).map((quickText) => (
                            <button
                              key={quickText}
                              type="button"
                              onClick={() =>
                                void replySupportTicket({
                                  ticketId: ticket.id,
                                  senderName:
                                    session?.displayName ??
                                    bus?.driverName ??
                                    'Tài xế',
                                  senderRole: 'driver',
                                  message: quickText,
                                  nextStatus: 'resolved',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{quickText}</span>
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              void updateSupportTicketStatus(
                                ticket.id,
                                'resolved'
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                          >
                            Đánh dấu đã xem
                          </button>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
