import { onValue, ref, remove, set } from 'firebase/database';
import { SCHOOL_INFO } from '@/data/mock';
import { DEMO_ACCOUNTS } from '@/lib/authAccounts';
import { getFirebaseDatabase, isFirebaseConfigured } from '@/lib/firebase';
import { generateId } from '@/lib/utils';
import {
  AccountApprovalStatus,
  DriverRegistrationProfile,
  ParentRegistrationProfile,
  RegisteredAccount,
} from '@/types';

const ACCOUNTS_STORAGE_KEY = 'school_bus_registered_accounts_v1';
const ACCOUNTS_CHANNEL = 'school_bus_registered_accounts_channel_v1';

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

class AccountService {
  private accounts: RegisteredAccount[] = createSeedRegisteredAccounts();
  private listeners = new Set<AccountsListener>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private firebaseSubscribed = false;

  private ensureInitialized() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    try {
      const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RegisteredAccount[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.accounts = parsed;
        }
      }
    } catch {
      this.accounts = createSeedRegisteredAccounts();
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

  private subscribeFirebase() {
    const db = getFirebaseDatabase();
    if (!db) return;
    this.firebaseSubscribed = true;

    onValue(
      ref(db, 'userAccounts'),
      (snap) => {
        const val = snap.val() as Record<string, RegisteredAccount> | null;
        if (!val) return;
        const remote = Object.values(val).filter(
          (a) => Boolean(a?.id) && Boolean(a?.email)
        );
        if (remote.length === 0) return;
        this.accounts = mergeAccounts(remote, this.accounts);
        this.persistLocal();
        this.notify();
      },
      () => {
        // Giữ dữ liệu local nếu Firebase tạm ngắt
      }
    );
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        ACCOUNTS_STORAGE_KEY,
        JSON.stringify(this.accounts)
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

  private async syncAccountToFirebase(account: RegisteredAccount) {
    const db = getFirebaseDatabase();
    if (!db) return;
    try {
      await set(ref(db, `userAccounts/${account.id}`), account);
    } catch {
      // ignore
    }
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

    const record: RegisteredAccount = {
      id: generateId(`reg-${input.role}`),
      username,
      email: cleanEmail,
      password: input.password,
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
    };

    this.accounts = mergeAccounts([record], this.accounts);
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(record);

    return { ok: true, account: record };
  }

  /** Xác thực tài khoản đã đăng ký (tôn trọng trạng thái duyệt của Admin) */
  public authenticateRegisteredAccount(
    identifier: string,
    password: string
  ): { account?: RegisteredAccount; error?: string; matched?: boolean } {
    this.ensureInitialized();
    const cleanId = identifier.trim().toLowerCase();
    const cleanPass = password.trim();

    const found = this.accounts.find(
      (a) =>
        a.email.toLowerCase() === cleanId ||
        a.username.toLowerCase() === cleanId ||
        a.phone.replace(/\D/g, '') === cleanId.replace(/\D/g, '')
    );

    if (!found) {
      return { matched: false };
    }

    if (found.password !== cleanPass) {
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

    const updated: RegisteredAccount = {
      ...existing,
      status: 'approved',
      reviewedAt: new Date().toISOString(),
      reviewedBy: params.reviewedBy,
      rejectionReason: null,
      busId: params.busId ?? existing.busId,
      studentIds: params.studentIds ?? existing.studentIds,
      parentProfile: existing.parentProfile
        ? {
            ...existing.parentProfile,
            preferredRouteId:
              params.routeIdOverride ?? existing.parentProfile.preferredRouteId,
            preferredStopId:
              params.stopIdOverride ?? existing.parentProfile.preferredStopId,
          }
        : undefined,
    };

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

    const updated: RegisteredAccount = {
      ...existing,
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      reviewedBy,
      rejectionReason: reason.trim() || 'Hồ sơ chưa đáp ứng đầy đủ yêu cầu xác minh.',
    };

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

    const updated: RegisteredAccount = {
      ...existing,
      status,
      reviewedAt: new Date().toISOString(),
      reviewedBy,
    };

    this.accounts = this.accounts.map((a) => (a.id === id ? updated : a));
    this.persistLocal();
    this.notify();
    this.broadcast();
    await this.syncAccountToFirebase(updated);
    return updated;
  }

  public async deleteAccount(id: string): Promise<void> {
    this.ensureInitialized();
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.persistLocal();
    this.notify();
    this.broadcast();

    const db = getFirebaseDatabase();
    if (db) {
      try {
        await remove(ref(db, `userAccounts/${id}`));
      } catch {
        // ignore
      }
    }
  }
}

export const accountService = new AccountService();
