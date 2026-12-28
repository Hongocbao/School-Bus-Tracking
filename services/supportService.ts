import { onValue, ref, remove, set } from 'firebase/database';
import { getFirebaseDatabase, isFirebaseConfigured, stripUndefinedDeep } from '@/lib/firebase';
import { generateId } from '@/lib/utils';
import {
  SupportReply,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  SupportTicketTarget,
  UserRole,
} from '@/types';

const SUPPORT_STORAGE_KEY = 'school_bus_support_tickets_v1';
const SUPPORT_DELETED_KEY = 'school_bus_support_deleted_v1';
const SUPPORT_CHANNEL = 'school_bus_support_tickets_channel_v1';
const SERVER_WRITE_GUARD_MS = 20_000;

type SupportListener = (tickets: SupportTicket[]) => void;

export const SUPPORT_CATEGORY_META: Record<
  SupportTicketCategory,
  { label: string; description: string; defaultTarget: SupportTicketTarget }
> = {
  leave_request: {
    label: 'Xin phép nghỉ xe hôm nay',
    description: 'Báo trước cho tài xế & điều hành để không chờ tại trạm',
    defaultTarget: 'driver',
  },
  pickup_change: {
    label: 'Báo người thân đón thay / Đổi trạm',
    description: 'Thông báo người đón hộ hoặc đề xuất điều chỉnh điểm đón',
    defaultTarget: 'driver',
  },
  route_consult: {
    label: 'Tư vấn tuyến xe & giờ đón',
    description: 'Hỏi lộ trình phù hợp địa chỉ nhà, thời gian đón trả',
    defaultTarget: 'admin',
  },
  registration_help: {
    label: 'Hỗ trợ duyệt hồ sơ / Tài khoản',
    description: 'Xác minh hồ sơ phụ huynh, tài xế hoặc cấp lại thông tin',
    defaultTarget: 'admin',
  },
  driver_support: {
    label: 'Hỗ trợ vận hành cho Tài xế',
    description: 'Đề xuất xe tăng cường, hỗ trợ kỹ thuật, điều phối tuyến',
    defaultTarget: 'admin',
  },
  feedback_urgent: {
    label: 'Phản ánh chất lượng / Khẩn cấp',
    description: 'Chuyển ưu tiên trực tiếp tới Quản trị viên nhà trường',
    defaultTarget: 'admin',
  },
};

export const SUPPORT_STATUS_META: Record<
  SupportTicketStatus,
  { label: string; badgeClass: string }
> = {
  open: {
    label: 'Chờ phản hồi',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  in_progress: {
    label: 'Đang hỗ trợ',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  resolved: {
    label: 'Đã giải quyết',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
};

function createSeedTickets(): SupportTicket[] {
  const t1 = new Date(Date.now() - 25 * 60 * 1000).toISOString();
  const t2 = new Date(Date.now() - 95 * 60 * 1000).toISOString();
  const t2Reply = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  return [
    {
      id: 'ticket-seed-01',
      senderRole: 'parent',
      senderName: 'Trần Quốc Tuấn',
      senderPhone: '0908223344',
      senderEmail: 'phuhuynh01@hutechbus.vn',
      target: 'driver',
      busId: 'bus-01',
      busPlate: '51B-248.19',
      studentId: 'stu-02',
      studentName: 'Trần Minh Anh',
      category: 'pickup_change',
      subject: 'Chiều nay bà ngoại ra đón bé tại Ngã tư Hàng Xanh',
      message:
        'Chào bác tài Minh, chiều nay khoảng 16:45 bà ngoại (SĐT 0909334455) sẽ ra đón bé Trần Minh Anh thay tôi tại trạm Ngã tư Hàng Xanh ạ.',
      status: 'open',
      createdAt: t1,
      updatedAt: t1,
      replies: [],
    },
    {
      id: 'ticket-seed-02',
      senderRole: 'parent',
      senderName: 'Phạm Thị Thu Hà',
      senderPhone: '0918456722',
      senderEmail: 'phuhuynh02@hutechbus.vn',
      target: 'admin',
      busId: 'bus-01',
      busPlate: '51B-248.19',
      studentName: 'Phạm Minh Khang',
      category: 'route_consult',
      subject: 'Tư vấn điểm đón gần Xô Viết Nghệ Tĩnh cho bé lớp 2A3',
      message:
        'Nhờ văn phòng trường tư vấn giúp nhà mình ở 142 Xô Viết Nghệ Tĩnh thì đón ở trạm Ngã tư Hàng Xanh có tiện không và xe qua lúc mấy giờ ạ?',
      status: 'in_progress',
      createdAt: t2,
      updatedAt: t2Reply,
      replies: [
        {
          id: 'rep-seed-01',
          senderName: 'Quản trị viên Hệ thống',
          senderRole: 'admin',
          message:
            'Chào chị Hà, Tuyến 01 (xe 51B-248.19) đón tại Ngã tư Hàng Xanh lúc 06:42 rất thuận tiện. Văn phòng đang tiến hành duyệt hồ sơ đăng ký cho bé Khang ngay hôm nay ạ.',
          createdAt: t2Reply,
        },
      ],
    },
  ];
}

function mergeTickets(
  primary: SupportTicket[],
  secondary: SupportTicket[]
): SupportTicket[] {
  const map = new Map<string, SupportTicket>();
  for (const item of secondary) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

class SupportService {
  private tickets: SupportTicket[] = createSeedTickets();
  private listeners = new Set<SupportListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;
  private deletedIds = new Set<string>();
  private recentServerWrites = new Map<string, number>();

  private loadDeletedIds() {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(SUPPORT_DELETED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) {
          this.deletedIds = new Set(parsed);
        }
      }
    } catch {
      // ignore
    }
  }

  private persistDeletedIds() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        SUPPORT_DELETED_KEY,
        JSON.stringify(Array.from(this.deletedIds))
      );
    } catch {
      // ignore
    }
  }

  private ensureInitialized() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;
    this.loadDeletedIds();

    try {
      const raw = window.localStorage.getItem(SUPPORT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SupportTicket[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.tickets = parsed
            .filter((t) => Boolean(t?.id) && !this.deletedIds.has(t.id))
            .map((t) => ({
              ...t,
              replies: Array.isArray(t.replies) ? t.replies : [],
            }));
        }
      }
    } catch {
      this.tickets = createSeedTickets();
    }

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(SUPPORT_CHANNEL);
      this.channel.onmessage = (event) => {
        if (
          event.data?.type === 'TICKETS_SYNC' &&
          Array.isArray(event.data.tickets)
        ) {
          this.tickets = event.data.tickets as SupportTicket[];
          this.notify();
        }
      };
    }

    if (isFirebaseConfigured && !this.firebaseSubscribed) {
      this.subscribeFirebase();
    }
    void this.syncFromServerOnce();
  }

  private applyRemoteTickets(remoteRaw: SupportTicket[]) {
    const now = Date.now();
    const remote = remoteRaw
      .filter(
        (t) => Boolean(t?.id) && Boolean(t?.subject) && !this.deletedIds.has(t.id)
      )
      .map((t) => ({
        ...t,
        replies: Array.isArray(t.replies) ? t.replies : [],
      }));

    if (remote.length === 0) return;

    // Giữ lại các ghi cục bộ rất mới (< 20s) để tránh bị bản cũ ghi đè trong lúc chờ sync;
    // ngoài ra ưu tiên danh sách chuẩn từ máy chủ để xóa/sửa từ thiết bị khác đồng bộ chính xác
    const protectedLocal = this.tickets.filter((t) => {
      const writtenAt = this.recentServerWrites.get(t.id);
      return writtenAt !== undefined && now - writtenAt < SERVER_WRITE_GUARD_MS;
    });

    this.tickets = mergeTickets(protectedLocal, remote);

    this.persistLocal();
    this.notify();
  }

  public async syncFromServerOnce(): Promise<SupportTicket[]> {
    this.ensureInitialized();
    if (typeof window === 'undefined') return this.tickets;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch('/api/support', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          tickets?: SupportTicket[];
        };
        if (data.ok && Array.isArray(data.tickets)) {
          this.applyRemoteTickets(data.tickets);
          this.broadcast();
        }
      }
    } catch {
      // Fallback sang dữ liệu cache / Firebase SDK
    } finally {
      clearTimeout(timer);
    }
    return this.tickets;
  }

  private subscribeFirebase() {
    const db = getFirebaseDatabase();
    if (!db) return;
    this.firebaseSubscribed = true;

    onValue(
      ref(db, 'supportTickets'),
      (snap) => {
        const val = snap.val() as Record<string, SupportTicket> | null;
        if (!val) return;
        this.applyRemoteTickets(Object.values(val));
      },
      () => {
        // ignore
      }
    );
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        SUPPORT_STORAGE_KEY,
        JSON.stringify(this.tickets)
      );
    } catch {
      // ignore
    }
  }

  private notify() {
    this.listeners.forEach((fn) => fn(this.tickets));
  }

  private broadcast() {
    try {
      this.channel?.postMessage({
        type: 'TICKETS_SYNC',
        tickets: this.tickets,
      });
    } catch {
      // ignore
    }
  }

  private async syncTicketToServer(ticket: SupportTicket) {
    this.recentServerWrites.set(ticket.id, Date.now());
    let syncedViaApi = false;
    if (typeof window !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch('/api/support', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save',
            ticket: stripUndefinedDeep(ticket),
          }),
          signal: controller.signal,
        });
        if (res.ok) syncedViaApi = true;
      } catch {
        // Fallback Firebase SDK bên dưới
      } finally {
        clearTimeout(timer);
      }
    }

    if (!syncedViaApi) {
      const db = getFirebaseDatabase();
      if (!db) return;
      try {
        await set(
          ref(db, `supportTickets/${ticket.id}`),
          stripUndefinedDeep(ticket)
        );
      } catch {
        // ignore
      }
    }
  }

  public getTickets(): SupportTicket[] {
    this.ensureInitialized();
    return this.tickets;
  }

  public subscribe(listener: SupportListener): () => void {
    this.ensureInitialized();
    this.listeners.add(listener);
    listener(this.tickets);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async createTicket(input: {
    senderRole: UserRole | 'guest';
    senderName: string;
    senderPhone: string;
    senderEmail?: string;
    target: SupportTicketTarget;
    busId?: string | null;
    busPlate?: string;
    studentId?: string;
    studentName?: string;
    category: SupportTicketCategory;
    subject: string;
    message: string;
  }): Promise<SupportTicket> {
    this.ensureInitialized();
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      id: generateId('ticket'),
      senderRole: input.senderRole,
      senderName: input.senderName.trim(),
      senderPhone: input.senderPhone.replace(/\s+/g, ''),
      senderEmail: input.senderEmail,
      target: input.target,
      busId: input.busId ?? null,
      busPlate: input.busPlate,
      studentId: input.studentId,
      studentName: input.studentName,
      category: input.category,
      subject: input.subject.trim(),
      message: input.message.trim(),
      status: 'open',
      createdAt: now,
      updatedAt: now,
      replies: [],
    };

    this.tickets = mergeTickets([ticket], this.tickets);
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncTicketToServer(ticket);
    return ticket;
  }

  public async addReply(params: {
    ticketId: string;
    senderName: string;
    senderRole: UserRole | 'guest';
    message: string;
    nextStatus?: SupportTicketStatus;
  }): Promise<SupportTicket | null> {
    this.ensureInitialized();
    const existing = this.tickets.find((t) => t.id === params.ticketId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const reply: SupportReply = {
      id: generateId('reply'),
      senderName: params.senderName,
      senderRole: params.senderRole,
      message: params.message.trim(),
      createdAt: now,
    };

    const updated: SupportTicket = {
      ...existing,
      status:
        params.nextStatus ??
        (existing.status === 'open' ? 'in_progress' : existing.status),
      updatedAt: now,
      replies: [...(existing.replies ?? []), reply],
    };

    this.tickets = mergeTickets([updated], this.tickets);
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncTicketToServer(updated);
    return updated;
  }

  public async updateStatus(
    ticketId: string,
    status: SupportTicketStatus
  ): Promise<SupportTicket | null> {
    this.ensureInitialized();
    const existing = this.tickets.find((t) => t.id === ticketId);
    if (!existing) return null;

    const updated: SupportTicket = {
      ...existing,
      status,
      updatedAt: new Date().toISOString(),
    };

    this.tickets = mergeTickets([updated], this.tickets);
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncTicketToServer(updated);
    return updated;
  }

  public async deleteTicket(ticketId: string): Promise<void> {
    this.ensureInitialized();
    this.deletedIds.add(ticketId);
    this.persistDeletedIds();
    this.tickets = this.tickets.filter((t) => t.id !== ticketId);
    this.persistLocal();
    this.notify();
    this.broadcast();

    let deletedViaApi = false;
    if (typeof window !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch('/api/support', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id: ticketId }),
          signal: controller.signal,
        });
        if (res.ok) deletedViaApi = true;
      } catch {
        // Fallback Firebase SDK bên dưới
      } finally {
        clearTimeout(timer);
      }
    }

    if (!deletedViaApi) {
      const db = getFirebaseDatabase();
      if (db) {
        try {
          await remove(ref(db, `supportTickets/${ticketId}`));
        } catch {
          // ignore
        }
      }
    }
  }
}

export const supportService = new SupportService();
