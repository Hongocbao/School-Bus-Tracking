import { UserRole } from '@/types';

export interface AuthSession {
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  /** ID xe được phân công cố định cho tài xế (VD: bus-01) */
  busId?: string;
  /** Danh sách ID học sinh thuộc quyền quản lý của phụ huynh (bảo mật dữ liệu) */
  studentIds?: string[];
  parentPhone?: string;
  loggedInAt: string;
}

export interface DemoAccount {
  username: string;
  email: string;
  password: string;
  displayName: string;
  subtitle: string;
  role: UserRole;
  busId?: string;
  studentIds?: string[];
  parentPhone?: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    username: 'driver01',
    email: 'taixe01@hutechbus.vn',
    password: '123456',
    displayName: 'Nguyễn Văn Minh',
    subtitle: 'Xe 51B-248.19 • Tuyến Bình Thạnh – Q.1',
    role: 'driver',
    busId: 'bus-01',
  },
  {
    username: 'parent01',
    email: 'phuhuynh01@hutechbus.vn',
    password: '123456',
    displayName: 'Trần Quốc Tuấn',
    subtitle: 'Phụ huynh bé Trần Minh Anh (Lớp 5B2)',
    role: 'parent',
    studentIds: ['stu-02'],
    parentPhone: '0908223344',
  },
  {
    username: 'admin',
    email: 'admin@hutechbus.vn',
    password: '123456',
    displayName: 'Quản trị viên Hệ thống',
    subtitle: 'Điều hành toàn đội xe, tuyến đường & học sinh',
    role: 'admin',
  },
];

export const ROLE_META: Record<
  UserRole,
  {
    label: string;
    shortLabel: string;
    homePath: string;
    description: string;
    badgeClass: string;
  }
> = {
  driver: {
    label: 'Tài xế',
    shortLabel: 'Tài xế',
    homePath: '/driver',
    description:
      'Phát GPS ngoài đường, điểm danh học sinh lên/xuống xe và gửi cảnh báo sự cố.',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
  },
  parent: {
    label: 'Phụ huynh',
    shortLabel: 'Phụ huynh',
    homePath: '/parent',
    description:
      'Theo dõi vị trí xe trực tiếp, ETA đến trạm đón và trạng thái điểm danh của con.',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  admin: {
    label: 'Quản trị viên',
    shortLabel: 'Admin',
    homePath: '/admin',
    description:
      'Giám sát tất cả xe buýt, quản lý xe, tuyến đường, trạm dừng, học sinh và mã QR.',
    badgeClass: 'bg-slate-900 text-amber-400 border-slate-800',
  },
};

export function getRoleHomePath(role: UserRole): string {
  return ROLE_META[role].homePath;
}

export function findDemoAccountByRole(role: UserRole): DemoAccount {
  return (
    DEMO_ACCOUNTS.find((acc) => acc.role === role) ?? DEMO_ACCOUNTS[0]
  );
}

export function authenticateDemoAccount(
  identifier: string,
  password: string
): { account?: DemoAccount; error?: string } {
  const cleanId = identifier.trim().toLowerCase();
  const cleanPass = password.trim();

  if (!cleanId) {
    return { error: 'Vui lòng nhập tên đăng nhập hoặc email.' };
  }
  if (!cleanPass) {
    return { error: 'Vui lòng nhập mật khẩu.' };
  }

  const matched = DEMO_ACCOUNTS.find(
    (acc) =>
      acc.username.toLowerCase() === cleanId ||
      acc.email.toLowerCase() === cleanId
  );

  if (!matched) {
    return {
      error:
        'Tài khoản không tồn tại. Hãy thử driver01, parent01 hoặc admin (mật khẩu: 123456).',
    };
  }

  if (matched.password !== cleanPass) {
    return {
      error: 'Mật khẩu chưa chính xác. Mật khẩu tài khoản demo là 123456.',
    };
  }

  return { account: matched };
}
