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
const SERVER_WRITE_GUARD_MS = 20_000;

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

function normalizeVnPhoneDigits(raw: string): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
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

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs = 8000
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
    });
    let data: T | null = null;
    try {
      data = (await res.json()) as T;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

class AccountService {
  private accounts: RegisteredAccount[] = createSeedRegisteredAccounts();
  private deletedIds = new Set<string>();
  private listeners = new Set<AccountsListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;
  private remoteFetchInFlight: Promise<boolean> | null = null;
  /** Bảo vệ các thay đổi vừa xác nhận trên server khỏi bị snapshot Firebase SDK cũ ghi đè */
  private recentServerWrites = new Map<
    string,
    { account: RegisteredAccount | null; at: number }
  >();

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

  private recordServerWrite(id: string, account: RegisteredAccount | null) {
    this.recentServerWrites.set(id, { account, at: Date.now() });
  }

  private applyRemoteList(list: RegisteredAccount[], authoritativeFromApi = false) {
    const now = Date.now();
    // Dọn các bản ghi bảo vệ đã hết hạn
    for (const [id, entry] of this.recentServerWrites.entries()) {
      if (now - entry.at > SERVER_WRITE_GUARD_MS) {
        this.recentServerWrites.delete(id);
      }
    }

    const remoteMap = new Map<string, RegisteredAccount>();
    for (const item of list) {
      if (!item?.id || !item?.email) continue;
      if (this.deletedIds.has(item.id)) continue;
      remoteMap.set(item.id, normalizeRemoteAccount(item));
    }

    // Nếu dữ liệu đến từ Firebase SDK onValue (có thể trễ hơn Worker API), giữ bản vừa xác nhận trên server
    if (!authoritativeFromApi) {
      for (const [id, entry] of this.recentServerWrites.entries()) {
        if (entry.account === null) {
          remoteMap.delete(id);
        } else {
          remoteMap.set(id, entry.account);
        }
      }
    }

    // Giữ lại các hồ sơ mẫu demo chưa bị xóa (ưu tiên bản đã duyệt/sửa trên Firebase nếu có)
    const localSeeds = createSeedRegisteredAccounts().filter(
      (a) => SEED_ACCOUNT_IDS.has(a.id) && !this.deletedIds.has(a.id)
    );

    this.accounts = mergeAccounts(Array.from(remoteMap.values()), localSeeds);
    this.persistLocal();
    this.notify();
  }

  private applyRemoteSnapshot(val: Record<string, RegisteredAccount> | null) {
    if (!val || typeof val !== 'object') return;
    this.applyRemoteList(Object.values(val), false);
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
        // Giữ dữ liệu đã đồng bộ qua Worker API nếu kết nối trực tiếp tới Firebase bị nhà mạng chặn
      }
    );
  }

  /**
   * Kéo danh sách tài khoản mới nhất qua Cloudflare Worker (/api/accounts → Firebase RTDB Singapore),
   * giúp vượt qua tình trạng nhà mạng Việt Nam bóp/timeout kết nối trực tiếp tới firebasedatabase.app.
   */
  public async syncFromFirebaseOnce(): Promise<boolean> {
    this.ensureInitialized();
    if (!isFirebaseConfigured) return true;
    if (this.remoteFetchInFlight) return this.remoteFetchInFlight;

    this.remoteFetchInFlight = (async () => {
      // 1. Ưu tiên tuyệt đối: Same-origin Cloudflare Worker API (/api/accounts)
      if (typeof window !== 'undefined') {
        const apiRes = await fetchJsonWithTimeout<{
          ok: boolean;
          accounts?: RegisteredAccount[];
        }>('/api/accounts', { method: 'GET' }, 8000);
        if (apiRes.ok && apiRes.data?.ok && Array.isArray(apiRes.data.accounts)) {
          this.applyRemoteList(apiRes.data.accounts, true);
          return true;
        }
      }

      // 2. Fallback: Firebase REST trực tiếp
      if (firebaseDatabaseUrl) {
        const res = await fetchJsonWithTimeout<Record<
          string,
          RegisteredAccount
        > | null>(`${firebaseDatabaseUrl}/userAccounts.json`, { method: 'GET' }, 4500);
        if (res.ok) {
          this.applyRemoteSnapshot(res.data);
          return true;
        }
      }

      // 3. Fallback cuối: Firebase SDK get()
      const db = getFirebaseDatabase();
      if (!db) return false;
      try {
        const snap = await get(ref(db, 'userAccounts'));
        this.applyRemoteSnapshot(
          snap.val() as Record<string, RegisteredAccount> | null
        );
        return true;
      } catch {
        return false;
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

  private async syncAccountDirectFirebase(
    account: RegisteredAccount
  ): Promise<boolean> {
    if (!isFirebaseConfigured) return true;
    const sanitized = stripUndefinedDeep(account);

    if (firebaseDatabaseUrl) {
      const rest = await fetchJsonWithTimeout<unknown>(
        `${firebaseDatabaseUrl}/userAccounts/${encodeURIComponent(
          sanitized.id
        )}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sanitized),
        },
        4500
      );
      if (rest.ok) return true;
    }

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await set(ref(db, `userAccounts/${sanitized.id}`), sanitized);
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }

  /** Đăng ký tài khoản Phụ huynh hoặc Tài xế (lưu trực tiếp qua /api/accounts → Firebase RTDB) */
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

    const cleanEmail = input.email.trim().toLowerCase();
    const cleanPhone = input.phone.replace(/\s+/g, '');

    if (DEMO_ACCOUNTS.some((a) => a.email.toLowerCase() === cleanEmail)) {
      return {
        ok: false,
        error:
          'Email này thuộc tài khoản demo của hệ thống. Vui lòng dùng email cá nhân của bạn.',
      };
    }

    const record: RegisteredAccount = stripUndefinedDeep({
      id: generateId(`reg-${input.role}`),
      username: makeUsernameFromEmail(cleanEmail),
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

    // 1. Gửi qua Cloudflare Worker API (/api/accounts) để đảm bảo 100% lưu tới Firebase RTDB
    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{
        ok: boolean;
        account?: RegisteredAccount;
        error?: string;
      }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'register', account: record }),
        },
        9000
      );

      if (apiRes.data && apiRes.data.ok && apiRes.data.account) {
        const saved = normalizeRemoteAccount(apiRes.data.account);
        this.recordServerWrite(saved.id, saved);
        this.accounts = mergeAccounts([saved], this.accounts);
        this.persistLocal();
        this.notify();
        this.broadcast();
        return { ok: true, account: saved };
      }

      // Nếu máy chủ từ chối nghiệp vụ (VD: 409 trùng email hoặc 400 thiếu dữ liệu), báo thẳng người dùng
      if (apiRes.status === 409 || apiRes.status === 400) {
        return {
          ok: false,
          error:
            apiRes.data?.error ??
            'Email này đã được đăng ký trong hệ thống. Vui lòng dùng email khác.',
        };
      }

      // Fallback trực tiếp sang Firebase nếu Worker tạm lỗi
      const directSaved = await this.syncAccountDirectFirebase(record);
      if (!directSaved) {
        return {
          ok: false,
          error:
            apiRes.data?.error ??
            'Chưa gửi được hồ sơ lên máy chủ Firebase (lỗi kết nối mạng). Vui lòng bấm Gửi lại.',
        };
      }
    }

    // Chế độ demo local hoặc direct Firebase fallback thành công
    this.recordServerWrite(record.id, record);
    this.accounts = mergeAccounts([record], this.accounts);
    this.persistLocal();
    this.notify();
    this.broadcast();
    return { ok: true, account: record };
  }

  /** Xác thực tài khoản đã đăng ký từ cache hiện tại */
  public authenticateRegisteredAccount(
    identifier: string,
    password: string
  ): { account?: RegisteredAccount; error?: string; matched?: boolean } {
    this.ensureInitialized();
    const cleanId = identifier.trim().toLowerCase();
    const cleanDigits = normalizeVnPhoneDigits(cleanId);
    const cleanPass = password.trim();

    if (!cleanId) return { matched: false };

    const found = this.accounts.find((a) => {
      if (a.email.toLowerCase() === cleanId) return true;
      if (a.username.toLowerCase() === cleanId) return true;
      const accDigits = normalizeVnPhoneDigits(a.phone);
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
   * Xác thực bất đồng bộ trực tiếp qua Cloudflare Worker (/api/accounts action=login),
   * đảm bảo đọc đúng trạng thái đã duyệt mới nhất trên Firebase RTDB trên mọi thiết bị & mọi nhà mạng!
   */
  public async authenticateRegisteredAccountAsync(
    identifier: string,
    password: string
  ): Promise<{ account?: RegisteredAccount; error?: string; matched?: boolean }> {
    this.ensureInitialized();

    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{
        ok: boolean;
        matched?: boolean;
        account?: RegisteredAccount;
        error?: string;
      }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'login',
            identifier: identifier.trim(),
            password: password.trim(),
          }),
        },
        9000
      );

      if (apiRes.ok && apiRes.data?.ok) {
        if (apiRes.data.matched) {
          if (apiRes.data.account) {
            const fresh = normalizeRemoteAccount(apiRes.data.account);
            this.recordServerWrite(fresh.id, fresh);
            this.accounts = mergeAccounts([fresh], this.accounts);
            this.persistLocal();
            this.notify();
            return { matched: true, account: fresh };
          }
          return {
            matched: true,
            error: apiRes.data.error ?? 'Đăng nhập không thành công.',
          };
        }

        // Không có trong Firebase RTDB → chỉ kiểm tra thêm các hồ sơ mẫu seed chưa duyệt (phuhuynh02/taixe04)
        const seedCheck = this.authenticateRegisteredAccount(
          identifier,
          password
        );
        if (
          seedCheck.matched &&
          seedCheck.error &&
          this.accounts.some(
            (a) =>
              SEED_ACCOUNT_IDS.has(a.id) &&
              (a.email.toLowerCase() === identifier.trim().toLowerCase() ||
                a.username.toLowerCase() === identifier.trim().toLowerCase())
          )
        ) {
          return seedCheck;
        }
        return { matched: false };
      }
    }

    // Fallback khi offline hoặc môi trường không có API route
    await this.syncFromFirebaseOnce();
    return this.authenticateRegisteredAccount(identifier, password);
  }

  /** Admin phê duyệt hồ sơ đăng ký và gắn xe / hồ sơ học sinh — đồng bộ thật qua /api/accounts */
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

    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{
        ok: boolean;
        account?: RegisteredAccount;
        error?: string;
      }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'approve',
            id: params.id,
            reviewedBy: params.reviewedBy,
            busId: params.busId,
            studentIds: params.studentIds,
            routeIdOverride: params.routeIdOverride,
            stopIdOverride: params.stopIdOverride,
            // Đính kèm bản local để kể cả duyệt hồ sơ mẫu (phuhuynh02/taixe04) cũng được ghi hẳn lên Firebase RTDB
            fallbackAccount: existing,
          }),
        },
        9000
      );

      if (apiRes.ok && apiRes.data?.ok && apiRes.data.account) {
        const updated = normalizeRemoteAccount(apiRes.data.account);
        this.recordServerWrite(updated.id, updated);
        this.accounts = mergeAccounts([updated], this.accounts);
        this.persistLocal();
        this.notify();
        this.broadcast();
        return updated;
      }
    }

    // Fallback trực tiếp sang Firebase nếu Worker tạm không phản hồi
    const nextBusId = params.busId ?? existing.busId;
    const nextStudentIds = params.studentIds ?? existing.studentIds;
    const fallbackUpdated: RegisteredAccount = stripUndefinedDeep({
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

    if (isFirebaseConfigured) {
      const savedDirect = await this.syncAccountDirectFirebase(fallbackUpdated);
      if (!savedDirect) {
        return null;
      }
    }

    this.recordServerWrite(fallbackUpdated.id, fallbackUpdated);
    this.accounts = this.accounts.map((a) =>
      a.id === params.id ? fallbackUpdated : a
    );
    this.persistLocal();
    this.notify();
    this.broadcast();
    return fallbackUpdated;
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

    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{
        ok: boolean;
        account?: RegisteredAccount;
      }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'reject',
            id,
            reason,
            reviewedBy,
            fallbackAccount: existing,
          }),
        },
        9000
      );
      if (apiRes.ok && apiRes.data?.ok && apiRes.data.account) {
        const updated = normalizeRemoteAccount(apiRes.data.account);
        this.recordServerWrite(updated.id, updated);
        this.accounts = mergeAccounts([updated], this.accounts);
        this.persistLocal();
        this.notify();
        this.broadcast();
        return updated;
      }
    }

    const updated: RegisteredAccount = stripUndefinedDeep({
      ...existing,
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      reviewedBy,
      rejectionReason:
        reason.trim() || 'Hồ sơ chưa đáp ứng đầy đủ yêu cầu xác minh.',
    });

    if (isFirebaseConfigured) {
      const savedDirect = await this.syncAccountDirectFirebase(updated);
      if (!savedDirect) return null;
    }

    this.recordServerWrite(updated.id, updated);
    this.accounts = this.accounts.map((a) => (a.id === id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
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

    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{
        ok: boolean;
        account?: RegisteredAccount;
      }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'status',
            id,
            status,
            reviewedBy,
            fallbackAccount: existing,
          }),
        },
        9000
      );
      if (apiRes.ok && apiRes.data?.ok && apiRes.data.account) {
        const updated = normalizeRemoteAccount(apiRes.data.account);
        this.recordServerWrite(updated.id, updated);
        this.accounts = mergeAccounts([updated], this.accounts);
        this.persistLocal();
        this.notify();
        this.broadcast();
        return updated;
      }
    }

    const updated: RegisteredAccount = stripUndefinedDeep({
      ...existing,
      status,
      reviewedAt: new Date().toISOString(),
      reviewedBy,
    });

    if (isFirebaseConfigured) {
      const savedDirect = await this.syncAccountDirectFirebase(updated);
      if (!savedDirect) return null;
    }

    this.recordServerWrite(updated.id, updated);
    this.accounts = this.accounts.map((a) => (a.id === id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
    return updated;
  }

  public async deleteAccount(id: string): Promise<void> {
    this.ensureInitialized();
    this.deletedIds.add(id);
    this.recordServerWrite(id, null);
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.persistLocal();
    this.notify();
    this.broadcast();

    if (typeof window !== 'undefined' && isFirebaseConfigured) {
      const apiRes = await fetchJsonWithTimeout<{ ok: boolean }>(
        '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id }),
        },
        8000
      );
      if (apiRes.ok && apiRes.data?.ok) return;
    }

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
