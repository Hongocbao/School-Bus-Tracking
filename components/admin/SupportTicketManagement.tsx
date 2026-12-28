'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Headphones,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import {
  SUPPORT_CATEGORY_META,
  SUPPORT_STATUS_META,
  supportService,
} from '@/services/supportService';
import { SupportTicket, SupportTicketStatus } from '@/types';
import { cn, formatPhone, formatRelativeMinutes } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { QuickCallButton } from '@/components/call/QuickCallButton';

const ADMIN_QUICK_TEMPLATES = [
  'Văn phòng điều hành đã tiếp nhận và chuyển thông tin tới tài xế phụ trách tuyến.',
  'Hồ sơ đăng ký của bạn đã được phê duyệt, mời đăng nhập hệ thống để theo dõi xe trực tiếp.',
  'Cảm ơn phản hồi của bạn! Nhà trường sẽ gọi lại qua số điện thoại đăng ký trong vòng 10 phút.',
];

export function SupportTicketManagement() {
  const { session } = useAuth();
  const {
    supportTickets,
    replySupportTicket,
    updateSupportTicketStatus,
    deleteSupportTicket,
    pushToast,
  } = useTracking();

  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>(
    'all'
  );
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [deletingTicket, setDeletingTicket] = useState<SupportTicket | null>(
    null
  );
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    void supportService.syncFromServerOnce();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await supportService.syncFromServerOnce();
      pushToast({
        type: 'success',
        title: 'Đã đồng bộ phiếu hỗ trợ',
        description: 'Danh sách yêu cầu tư vấn mới nhất đã được cập nhật từ máy chủ.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const filtered = useMemo(() => {
    return supportTickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      return true;
    });
  }, [supportTickets, statusFilter]);

  const openCount = supportTickets.filter((t) => t.status === 'open').length;
  const inProgressCount = supportTickets.filter(
    (t) => t.status === 'in_progress'
  ).length;
  const resolvedCount = supportTickets.filter(
    (t) => t.status === 'resolved'
  ).length;

  const adminName = session?.displayName ?? 'Quản trị viên Hệ thống';

  const handleSendReply = async (
    ticketId: string,
    markResolved = false
  ) => {
    const text = (replyDrafts[ticketId] ?? '').trim();
    if (!text) return;
    await replySupportTicket({
      ticketId,
      senderName: adminName,
      senderRole: 'admin',
      message: text,
      nextStatus: markResolved ? 'resolved' : 'in_progress',
    });
    setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Trung tâm Hỗ trợ &amp; Tư vấn trực tuyến
          </h2>
          <p className="text-sm text-slate-500">
            Tiếp nhận và phản hồi thời gian thực các yêu cầu tư vấn tuyến xe, báo
            nghỉ/đón thay từ Phụ huynh, hỗ trợ vận hành từ Tài xế và câu hỏi từ
            người đăng ký mới.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs transition hover:border-amber-400 hover:bg-amber-50/70 disabled:opacity-60"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5 text-amber-600', refreshing && 'animate-spin')}
          />
          <span>{refreshing ? 'Đang đồng bộ...' : 'Làm mới'}</span>
        </button>
      </div>

      {/* Bộ lọc trạng thái */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        {(
          [
            { id: 'all', label: `Tất cả (${supportTickets.length})` },
            { id: 'open', label: `Chờ phản hồi (${openCount})` },
            { id: 'in_progress', label: `Đang hỗ trợ (${inProgressCount})` },
            { id: 'resolved', label: `Đã giải quyết (${resolvedCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={cn(
              'rounded-xl px-3.5 py-2 text-xs font-bold transition',
              statusFilter === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
          Không có yêu cầu hỗ trợ nào trong mục này.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((ticket) => {
            const stMeta = SUPPORT_STATUS_META[ticket.status];
            const catMeta = SUPPORT_CATEGORY_META[ticket.category];
            const roleLabel =
              ticket.senderRole === 'parent'
                ? 'Phụ huynh'
                : ticket.senderRole === 'driver'
                  ? 'Tài xế'
                  : ticket.senderRole === 'admin'
                    ? 'Admin'
                    : 'Khách đăng ký';

            return (
              <div
                key={ticket.id}
                className={cn(
                  'rounded-2xl border bg-white p-5 shadow-2xs',
                  ticket.status === 'open'
                    ? 'border-rose-200 ring-1 ring-rose-100/70'
                    : 'border-slate-200'
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                          stMeta.badgeClass
                        )}
                      >
                        {stMeta.label}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                        {roleLabel} →{' '}
                        {ticket.target === 'driver'
                          ? `Tài xế (${ticket.busPlate ?? 'Xe tuyến'})`
                          : 'Văn phòng Admin'}
                      </span>
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                        {catMeta?.label ?? ticket.category}
                      </span>
                    </div>

                    <h3 className="text-base font-extrabold text-slate-900">
                      {ticket.subject}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        Người gửi: {ticket.senderName}
                      </span>
                      <QuickCallButton
                        target={{
                          name: ticket.senderName,
                          phone: ticket.senderPhone,
                          roleLabel:
                            ticket.senderRole === 'parent'
                              ? 'Phụ huynh'
                              : ticket.senderRole === 'driver'
                                ? 'Tài xế'
                                : 'Khách cần tư vấn',
                          calleeRole:
                            ticket.senderRole === 'guest'
                              ? undefined
                              : ticket.senderRole,
                          busId: ticket.busId ?? null,
                        }}
                        variant="inline"
                        className="font-mono text-emerald-700 hover:text-emerald-900"
                      />
                      {ticket.studentName && (
                        <span>Bé: {ticket.studentName}</span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        {formatRelativeMinutes(ticket.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <QuickCallButton
                      target={{
                        name: ticket.senderName,
                        phone: ticket.senderPhone,
                        roleLabel:
                          ticket.senderRole === 'parent'
                            ? 'Phụ huynh'
                            : ticket.senderRole === 'driver'
                              ? 'Tài xế'
                              : 'Khách cần tư vấn',
                        calleeRole:
                          ticket.senderRole === 'guest'
                            ? undefined
                            : ticket.senderRole,
                        busId: ticket.busId ?? null,
                      }}
                      label="Gọi tư vấn"
                      showPhone={false}
                      variant="primary"
                      className="min-h-8 px-3 py-1.5"
                    />
                    {ticket.status !== 'resolved' && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateSupportTicketStatus(ticket.id, 'resolved')
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Hoàn tất</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeletingTicket(ticket)}
                      title="Xóa phiếu hỗ trợ"
                      className="rounded-xl border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Nội dung gốc */}
                <div className="mt-3 rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
                  {ticket.message}
                </div>

                {/* Chuỗi phản hồi */}
                {ticket.replies.length > 0 && (
                  <div className="mt-3 space-y-2 border-l-2 border-emerald-200 pl-3.5">
                    {ticket.replies.map((rep) => (
                      <div
                        key={rep.id}
                        className="rounded-xl bg-emerald-50/70 p-3 text-xs text-emerald-950"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1 font-bold text-emerald-800">
                            <UserCheck className="h-3.5 w-3.5" />
                            {rep.senderName} (
                            {rep.senderRole === 'admin'
                              ? 'Quản trị viên'
                              : 'Tài xế'}
                            )
                          </span>
                          <span className="text-[11px] text-emerald-700/70">
                            {formatRelativeMinutes(rep.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1">{rep.message}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Khung phản hồi của Admin */}
                <div className="mt-3.5 space-y-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="flex items-center gap-1 text-[11px] font-bold text-slate-400">
                      <Headphones className="h-3 w-3" />
                      Mẫu nhanh:
                    </span>
                    {ADMIN_QUICK_TEMPLATES.map((tpl, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [ticket.id]: tpl,
                          }))
                        }
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-950"
                      >
                        Mẫu {i + 1}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <MessageSquare className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={replyDrafts[ticket.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [ticket.id]: e.target.value,
                          }))
                        }
                        placeholder="Nhập nội dung phản hồi tư vấn cho người gửi..."
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs outline-none focus:border-amber-500 focus:bg-white"
                      />
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSendReply(ticket.id, false)}
                        disabled={!(replyDrafts[ticket.id] ?? '').trim()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5 text-amber-400" />
                        <span>Gửi phản hồi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendReply(ticket.id, true)}
                        disabled={!(replyDrafts[ticket.id] ?? '').trim()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Gửi &amp; Xong</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTicket)}
        onClose={() => setDeletingTicket(null)}
        onConfirm={() => {
          if (deletingTicket) void deleteSupportTicket(deletingTicket.id);
        }}
        title="Xóa phiếu yêu cầu hỗ trợ?"
        description={`Phiếu "${deletingTicket?.subject ?? ''}" sẽ bị xóa khỏi danh sách hỗ trợ.`}
        confirmLabel="Xóa phiếu"
      />
    </div>
  );
}
