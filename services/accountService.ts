import { get, onValue, ref, remove, set } from 'firebase/database';
import { SCHOOL_INFO } from '@/data/mock';
import { DEMO_ACCOUNTS } from '@/lib/authAccounts';
import {
  firebaseDatabaseUrl,
  getFirebaseDatabase,
  isFirebaseConfigured,
  stripUndefinedDeep,
} from '@/lib/firebase';
import { generateId } from '@/lib/utils';
import {
  AccountApprovalStatus,
  DriverRegistrationProfile,
  ParentRegistrationProfile,
  RegisteredAccount,
} from '@/types';

const ACCOUNTS_STORAGE_KEY = 'school_bus_registered_accounts_v1';
const ACCOUNTS_DELETED_KEY = 'school_bus_deleted_accounts_v1';
const ACCOUNTS_CHANNEL = 'school_bus_registered_accounts_channel_v1';

const SEED_ACCOUNT_IDS = new Set(['reg-parent-seed-01', 'reg-driver-seed-01']);

type AccountsListener = (accounts: RegisteredAccount[]) => void;

function createSeedRegisteredAccounts(): RegisteredAccount[] {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const fortyMinsAgo = new Date(Date.now() - 40 * 60 * 1000).toISOString();

  return [
    {
      id: 'reg-parent-seed-01',
      username: 'phuhuynh02',
      email: 'phuhuynh02@hutechbus.vn',
      password: '123456',
      displayName: 'Phạm Thị Thu Hà',
      phone: '0918456722',
      role: 'parent',
      status: 'pending',
      createdAt: fortyMinsAgo,
      reviewedAt: null,
      reviewedBy: null,
      rejectionReason: null,
      parentProfile: {
        address: '142 Xô Viết Nghệ Tĩnh, P.21, Q. Bình Thạnh, TP.HCM',
        studentFullName: 'Phạm Minh Khang',
        studentGrade: 'Lớp 2A3',
        studentCode: 'HS2026-15',
        preferredRouteId: 'route-01',
        preferredStopId: 'stop-102',
        notes: 'Bé lần đầu đi xe buýt, nhờ cô/chú tài xế hỗ trợ thắt dây an toàn.',
      },
    },
    {
      id: 'reg-driver-seed-01',
      username: 'taixe04',
      email: 'taixe04@hutechbus.vn',
      password: '123456',
      displayName: 'Võ Thành Đạt',
      phone: '0907554411',
      role: 'driver',
      status: 'pending',
      createdAt: twoHoursAgo,
      reviewedAt: null,
      reviewedBy: null,
      rejectionReason: null,
      driverProfile: {
        nationalId: '079092004512',
        licenseNumber: '790145889921',
        licenseClass: 'D',
        yearsExperience: 7,
        proposedPlateNumber: '51B-779.20',
        address: '45 Nguyễn Văn Đậu, P.6, Q. Bình Thạnh, TP.HCM',
        notes: 'Đã có chứng chỉ tập huấn nghiệp vụ lái xe đưa đón học sinh.',
      },
    },
  ];
}

function mergeAccounts(
  primary: RegisteredAccount[],
  secondary: RegisteredAccount[]
): RegisteredAccount[] {
  const map = new Map<string, RegisteredAccount>();
  for (const item of secondary) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function makeUsernameFromEmail(email: string): string {
  const local = email.split('@')[0]?.toLowerCase() ?? 'user';
  return local.replace(/[^a-z0-9._-]/g, '').slice(0, 24) || 'user';
}

function normalizeRemoteAccount(raw: RegisteredAccount): RegisteredAccount {
  return {
    ...raw,
    email: (raw.email ?? '').trim().toLowerCase(),
    username: (raw.username ?? '').trim() || makeUsernameFromEmail(raw.email ?? ''),
    phone: (raw.phone ?? '').replace(/\s+/g, ''),
    displayName: (raw.displayName ?? '').trim(),
    status: raw.status ?? 'pending',
    createdAt: raw.createdAt ?? new Date().toISOString(),
    reviewedAt: raw.reviewedAt ?? null,
    reviewedBy: raw.reviewedBy ?? null,
    rejectionReason: raw.rejectionReason ?? null,
  };
}

class AccountService {
  private accounts: RegisteredAccount[] = createSeedRegisteredAccounts();
  private deletedIds = new Set<string>();
  private listeners = new Set<AccountsListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;
  private remoteFetchInFlight: Promise<void> | null = null;

  private ensureInitialized() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    try {
      const delRaw = window.localStorage.getItem(ACCOUNTS_DELETED_KEY);
      if (delRaw) {
        const parsedDel = JSON.parse(delRaw) as string[];
        if (Array.isArray(parsedDel)) {
          parsedDel.forEach((id) => this.deletedIds.add(id));
        }
      }
    } catch {
      // ignore
    }

    try {
      const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RegisteredAccount[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.accounts = parsed.filter((a) => !this.deletedIds.has(a.id));
        }
      }
    } catch {
      this.accounts = createSeedRegisteredAccounts().filter(
        (a) => !this.deletedIds.has(a.id)
      );
    }

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(ACCOUNTS_CHANNEL);
      this.channel.onmessage = (event) => {
        if (
          event.data?.type === 'ACCOUNTS_SYNC' &&
          Array.isArray(event.data.accounts)
        ) {
          this.accounts = event.data.accounts as RegisteredAccount[];
          this.notify();
        }
      };
    }

    if (isFirebaseConfigured && !this.firebaseSubscribed) {
      this.subscribeFirebase();
    }
  }

  private applyRemoteSnapshot(val: Record<string, RegisteredAccount> | null) {
    if (!val || typeof val !== 'object') return;
    const remote = Object.values(val)
      .filter((a) => Boolean(a?.id) && Boolean(a?.email))
      .map(normalizeRemoteAccount)
      .filter((a) => !this.deletedIds.has(a.id));

    // Giữ lại các hồ sơ mẫu demo chưa bị xóa (ưu tiên bản đã duyệt/sửa trên Firebase nếu có)
    const localSeeds = this.accounts.filter(
      (a) => SEED_ACCOUNT_IDS.has(a.id) && !this.deletedIds.has(a.id)
    );

    // Dữ liệu từ Firebase RTDB luôn là nguồn chuẩn (authoritative) cho mọi tài khoản thật
    this.accounts = mergeAccounts(remote, localSeeds);
    this.persistLocal();
    this.notify();
  }

  private subscribeFirebase() {
    const db = getFirebaseDatabase();
    if (!db) return;
    this.firebaseSubscribed = true;

    onValue(
      ref(db, 'userAccounts'),
      (snap) => {
        const val = snap.val() as Record<string, RegisteredAccount> | null;
        this.applyRemoteSnapshot(val);
      },
      () => {
        // Giữ dữ liệu local nếu Firebase tạm ngắt
      }
    );
  }

  /**
   * Chủ động tải mới nhất danh sách tài khoản từ Firebase RTDB (SDK + REST fallback).
   * Đảm bảo trên điện thoại / trình duyệt mới mở lần đầu, người dùng vừa được Admin duyệt
   * có thể đăng nhập thành công ngay ở lần bấm đầu tiên!
   */
  public async syncFromFirebaseOnce(): Promise<void> {
    this.ensureInitialized();
    if (!isFirebaseConfigured) return;
    if (this.remoteFetchInFlight) return this.remoteFetchInFlight;

    this.remoteFetchInFlight = (async () => {
      // Ưu tiên REST GET trực tiếp để không bị treo chờ WebSocket cold-start trên mobile 3G/4G
      if (firebaseDatabaseUrl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const res = await fetch(`${firebaseDatabaseUrl}/userAccounts.json`, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (res.ok) {
            const val = (await res.json()) as Record<
              string,
              RegisteredAccount
            > | null;
            this.applyRemoteSnapshot(val);
            return;
          }
        } catch {
          // Chuyển sang Firebase SDK get() bên dưới
        } finally {
          clearTimeout(timer);
        }
      }

      const db = getFirebaseDatabase();
      if (!db) return;
      try {
        const snap = await get(ref(db, 'userAccounts'));
        this.applyRemoteSnapshot(
          snap.val() as Record<string, RegisteredAccount> | null
        );
      } catch {
        // Giữ cache local nếu đang offline hoàn toàn
      }
    })().finally(() => {
      this.remoteFetchInFlight = null;
    });

    return this.remoteFetchInFlight;
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        ACCOUNTS_STORAGE_KEY,
        JSON.stringify(this.accounts)
      );
      window.localStorage.setItem(
        ACCOUNTS_DELETED_KEY,
        JSON.stringify(Array.from(this.deletedIds))
      );
    } catch {
      // ignore
    }
  }

  private notify() {
    this.listeners.forEach((fn) => fn(this.accounts));
  }

  private broadcast() {
    try {
      this.channel?.postMessage({
        type: 'ACCOUNTS_SYNC',
        accounts: this.accounts,
      });
    } catch {
      // ignore
    }
  }

  public getAccounts(): RegisteredAccount[] {
    this.ensureInitialized();
    return this.accounts;
  }

  public subscribe(listener: AccountsListener): () => void {
    this.ensureInitialized();
    this.listeners.add(listener);
    listener(this.accounts);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async syncAccountToFirebase(
    account: RegisteredAccount
  ): Promise<boolean> {
    if (!isFirebaseConfigured) return true;
    const sanitized = stripUndefinedDeep(account);

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await set(ref(db, `userAccounts/${sanitized.id}`), sanitized);
        return true;
      } catch {
        // Fallback sang REST PUT để đảm bảo không bao giờ mất cập nhật duyệt tài khoản
      }
    }

    if (firebaseDatabaseUrl) {
      try {
        const res = await fetch(
          `${firebaseDatabaseUrl}/userAccounts/${encodeURIComponent(
            sanitized.id
          )}.json`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sanitized),
          }
        );
        return res.ok;
      } catch {
        return false;
      }
    }

    return false;
  }

  /** Đăng ký tài khoản Phụ huynh hoặc Tài xế (luôn vào trạng thái Chờ Admin duyệt) */
  public async registerAccount(input: {
    role: 'parent' | 'driver';
    displayName: string;
    email: string;
    phone: string;
    password: string;
    parentProfile?: ParentRegistrationProfile;
    driverProfile?: DriverRegistrationProfile;
  }): Promise<{ ok: boolean; account?: RegisteredAccount; error?: string }> {
    this.ensureInitialized();
    await this.syncFromFirebaseOnce();

    const cleanEmail = input.email.trim().toLowerCase();
    const cleanPhone = input.phone.replace(/\s+/g, '');

    const existsInDemo = DEMO_ACCOUNTS.some(
      (a) => a.email.toLowerCase() === cleanEmail
    );
    const existsInReg = this.accounts.some(
      (a) => a.email.toLowerCase() === cleanEmail
    );
    if (existsInDemo || existsInReg) {
      return {
        ok: false,
        error:
          'Email này đã được đăng ký trong hệ thống. Vui lòng dùng email khác hoặc đăng nhập.',
      };
    }

    const baseUsername = makeUsernameFromEmail(cleanEmail);
    const takenUsernames = new Set([
      ...DEMO_ACCOUNTS.map((a) => a.username.toLowerCase()),
      ...this.accounts.map((a) => a.username.toLowerCase()),
    ]);
    let username = baseUsername;
    let suffix = 2;
    while (takenUsernames.has(username)) {
      username = `${baseUsername}${suffix}`;
      suffix += 1;
    }

    const record: RegisteredAccount = stripUndefinedDeep({
      id: generateId(`reg-${input.role}`),
      username,
      email: cleanEmail,
      password: input.password.trim(),
      displayName: input.displayName.trim(),
      phone: cleanPhone,
      role: input.role,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      rejectionReason: null,
      ...(input.parentProfile ? { parentProfile: input.parentProfile } : {}),
      ...(input.driverProfile ? { driverProfile: input.driverProfile } : {}),
    });

    this.accounts = mergeAccounts([record], this.accounts);
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(record);

    return { ok: true, account: record };
  }

  /** Xác thực tài khoản đã đăng ký (đồng bộ từ cache hiện tại) */
  public authenticateRegisteredAccount(
    identifier: string,
    password: string
  ): { account?: RegisteredAccount; error?: string; matched?: boolean } {
    this.ensureInitialized();
    const cleanId = identifier.trim().toLowerCase();
    const cleanDigits = cleanId.replace(/\D/g, '');
    const cleanPass = password.trim();

    if (!cleanId) return { matched: false };

    const found = this.accounts.find((a) => {
      if (a.email.toLowerCase() === cleanId) return true;
      if (a.username.toLowerCase() === cleanId) return true;
      const accDigits = a.phone.replace(/\D/g, '');
      // Chỉ so khớp SĐT khi người dùng nhập chuỗi số đủ dài (>= 8 số) và không phải email
      if (
        !cleanId.includes('@') &&
        cleanDigits.length >= 8 &&
        accDigits.length >= 8 &&
        accDigits === cleanDigits
      ) {
        return true;
      }
      return false;
    });

    if (!found) {
      return { matched: false };
    }

    if ((found.password ?? '').trim() !== cleanPass) {
      return {
        matched: true,
        error: 'Mật khẩu chưa chính xác. Vui lòng kiểm tra lại.',
      };
    }

    if (found.status === 'pending') {
      return {
        matched: true,
        error: `Hồ sơ "${found.displayName}" đang chờ Quản trị viên nhà trường phê duyệt. Cần hỗ trợ nhanh vui lòng gọi Hotline ${SCHOOL_INFO.hotline}.`,
      };
    }

    if (found.status === 'rejected') {
      return {
        matched: true,
        error: `Hồ sơ đăng ký đã bị từ chối.${
          found.rejectionReason ? ` Lý do: ${found.rejectionReason}` : ''
        }`,
      };
    }

    if (found.status === 'suspended') {
      return {
        matched: true,
        error: `Tài khoản hiện đang bị tạm khóa bởi Quản trị viên. Vui lòng liên hệ văn phòng trường (${SCHOOL_INFO.hotline}).`,
      };
    }

    return { matched: true, account: found };
  }

  /**
   * Xác thực bất đồng bộ: luôn kéo trạng thái duyệt mới nhất từ Firebase RTDB trước khi quyết định,
   * đảm bảo người dùng đăng nhập được ngay trên máy khác ngay sau khi Admin vừa bấm Duyệt.
   */
  public async authenticateRegisteredAccountAsync(
    identifier: string,
    password: string
  ): Promise<{ account?: RegisteredAccount; error?: string; matched?: boolean }> {
    await this.syncFromFirebaseOnce();
    return this.authenticateRegisteredAccount(identifier, password);
  }

  /** Admin phê duyệt hồ sơ đăng ký và gắn xe / hồ sơ học sinh */
  public async approveAccount(params: {
    id: string;
    reviewedBy: string;
    busId?: string;
    studentIds?: string[];
    routeIdOverride?: string;
    stopIdOverride?: string;
  }): Promise<RegisteredAccount | null> {
    this.ensureInitialized();
    const existing = this.accounts.find((a) => a.id === params.id);
    if (!existing) return null;

    const nextBusId = params.busId ?? existing.busId;
    const nextStudentIds = params.studentIds ?? existing.studentIds;

    const updated: RegisteredAccount = stripUndefinedDeep({
      ...existing,
      status: 'approved',
      reviewedAt: new Date().toISOString(),
      reviewedBy: params.reviewedBy,
      rejectionReason: null,
      ...(nextBusId ? { busId: nextBusId } : {}),
      ...(nextStudentIds && nextStudentIds.length > 0
        ? { studentIds: nextStudentIds }
        : {}),
      ...(existing.parentProfile
        ? {
            parentProfile: {
              ...existing.parentProfile,
              preferredRouteId:
                params.routeIdOverride ??
                existing.parentProfile.preferredRouteId,
              preferredStopId:
                params.stopIdOverride ?? existing.parentProfile.preferredStopId,
            },
          }
        : {}),
    });

    this.accounts = this.accounts.map((a) => (a.id === params.id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(updated);
    return updated;
  }

  /** Admin từ chối hồ sơ kèm lý do rõ ràng */
  public async rejectAccount(
    id: string,
    reason: string,
    reviewedBy: string
  ): Promise<RegisteredAccount | null> {
    this.ensureInitialized();
    const existing = this.accounts.find((a) => a.id === id);
    if (!existing) return null;

    const updated: RegisteredAccount = stripUndefinedDeep({
      ...existing,
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      reviewedBy,
      rejectionReason:
        reason.trim() || 'Hồ sơ chưa đáp ứng đầy đủ yêu cầu xác minh.',
    });

    this.accounts = this.accounts.map((a) => (a.id === id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(updated);
    return updated;
  }

  /** Admin tạm khóa hoặc mở khóa tài khoản đã duyệt */
  public async setAccountStatus(
    id: string,
    status: AccountApprovalStatus,
    reviewedBy: string
  ): Promise<RegisteredAccount | null> {
    this.ensureInitialized();
    const existing = this.accounts.find((a) => a.id === id);
    if (!existing) return null;

    const updated: RegisteredAccount = stripUndefinedDeep({
      ...existing,
      status,
      reviewedAt: new Date().toISOString(),
      reviewedBy,
    });

    this.accounts = this.accounts.map((a) => (a.id === id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(updated);
    return updated;
  }

  public async deleteAccount(id: string): Promise<void> {
    this.ensureInitialized();
    this.deletedIds.add(id);
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.persistLocal();
    this.notify();
    this.broadcast();

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await remove(ref(db, `userAccounts/${id}`));
        return;
      } catch {
        // Fallback REST DELETE bên dưới
      }
    }

    if (firebaseDatabaseUrl) {
      try {
        await fetch(
          `${firebaseDatabaseUrl}/userAccounts/${encodeURIComponent(id)}.json`,
          { method: 'DELETE' }
        );
      } catch {
        // ignore
      }
    }
  }
}

export const accountService = new AccountService();
