'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Bus,
  Compass,
  Download,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  Mail,
  QrCode,
  Radio,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserPlus,
  Users,
  Wifi,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import {
  DEMO_ACCOUNTS,
  findDemoAccountByRole,
  getRoleHomePath,
  ROLE_META,
} from '@/lib/authAccounts';
import { isFirebaseConfigured } from '@/lib/firebase';
import { SCHOOL_INFO } from '@/data/mock';
import { UserRole } from '@/types';
import { cn } from '@/lib/utils';
import { Modal } from '@/components/ui/Modal';
import { QrSharePanel } from '@/components/qr/QrSharePanel';
import { RegisterAccountForm } from './RegisterAccountForm';
import { ContactSupportPanel } from '@/components/support/ContactSupportPanel';

const ROLE_TABS: {
  role: UserRole;
  title: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}[] = [
  {
    role: 'driver',
    title: 'Tài xế',
    shortDesc: 'Phát GPS, điểm danh & sự cố',
    icon: Smartphone,
    accent: 'text-amber-600',
  },
  {
    role: 'parent',
    title: 'Phụ huynh',
    shortDesc: 'Xem xe live, ETA & con lên xe',
    icon: Users,
    accent: 'text-emerald-600',
  },
  {
    role: 'admin',
    title: 'Quản trị',
    shortDesc: 'Quản lý xe, tuyến, HS & QR',
    icon: ShieldCheck,
    accent: 'text-slate-900',
  },
];

export function LoginPortal() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { session, authReady, loginWithCredentials, quickLogin } = useAuth();
  const { canInstallPwa, installPwa, pushToast } = useTracking();

  const queryRole = searchParams.get('role');
  const queryMode = searchParams.get('mode');
  const queryRouteId = searchParams.get('routeId') ?? undefined;
  const queryStopId = searchParams.get('stopId') ?? undefined;
  const queryAddress = searchParams.get('address') ?? undefined;

  const initialRole: UserRole =
    queryRole === 'admin' || queryRole === 'driver' || queryRole === 'parent'
      ? queryRole
      : 'driver';

  const [selectedRole, setSelectedRole] = useState<UserRole>(initialRole);
  const [authMode, setAuthMode] = useState<'login' | 'register'>(
    queryMode === 'register' ? 'register' : 'login'
  );
  const [registerRole, setRegisterRole] = useState<'parent' | 'driver'>(
    queryRole === 'driver' ? 'driver' : 'parent'
  );
  const [identifier, setIdentifier] = useState<string>(
    () => findDemoAccountByRole(initialRole).email
  );
  const [password, setPassword] = useState<string>('123456');
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [consultOpen, setConsultOpen] = useState(false);

  // Nếu đã đăng nhập, tự động chuyển thẳng vào trang theo vai trò
  useEffect(() => {
    if (authReady && session) {
      router.replace(getRoleHomePath(session.role));
    }
  }, [authReady, session, router]);

  const isCurrentIdentifierDemo = (val: string) => {
    const clean = val.trim().toLowerCase();
    if (!clean) return true;
    return DEMO_ACCOUNTS.some(
      (a) =>
        a.email.toLowerCase() === clean || a.username.toLowerCase() === clean
    );
  };

  const handleSelectRoleTab = (role: UserRole) => {
    setSelectedRole(role);
    // Chỉ điền sẵn tài khoản demo khi ô nhập đang trống hoặc đang là tài khoản demo khác.
    // Tuyệt đối KHÔNG xóa email/SĐT & mật khẩu mà người dùng đăng ký thật vừa gõ!
    if (isCurrentIdentifierDemo(identifier)) {
      const demo = findDemoAccountByRole(role);
      setIdentifier(demo.email);
      setPassword(demo.password);
    }
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loggingIn) return;
    setFormError(null);
    setLoggingIn(true);
    try {
      const res = await loginWithCredentials(identifier, password);
      if (!res.ok) {
        const msg = res.error ?? 'Đăng nhập thất bại.';
        setFormError(msg);
        pushToast({
          type: 'error',
          title: 'Đăng nhập chưa thành công',
          description: msg,
        });
      }
    } finally {
      setLoggingIn(false);
    }
  };

  // Khi đã có session đang chờ chuyển hướng
  if (authReady && session) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 px-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-amber-400">
          <Bus className="h-6 w-6 animate-pulse" />
        </div>
        <p className="text-sm font-bold text-slate-700">
          Đang mở giao diện {ROLE_META[session.role].label}...
        </p>
      </div>
    );
  }

  const activeMeta = ROLE_META[selectedRole];
  const activeDemo = findDemoAccountByRole(selectedRole);

  return (
    <div className="flex min-h-screen flex-col justify-between bg-gradient-to-b from-slate-100 via-slate-50 to-white px-4 py-6 sm:px-6 lg:py-10">
      {/* Top compact brand strip */}
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-amber-400 shadow-sm">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-extrabold tracking-tight text-slate-900">
                School Bus
              </span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                PWA
              </span>
            </div>
            <p className="text-[11px] font-medium text-slate-500">
              {SCHOOL_INFO.name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={cn(
              'hidden items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold sm:inline-flex',
              isFirebaseConfigured
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-sky-200 bg-sky-50 text-sky-700'
            )}
          >
            <Wifi className="h-3.5 w-3.5" />
            {isFirebaseConfigured ? 'Firebase RTDB Live' : 'Demo Realtime'}
          </span>

          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 shadow-2xs transition hover:border-amber-400 hover:bg-amber-50/60"
          >
            <QrCode className="h-4 w-4 text-amber-600" />
            <span>Mã QR điện thoại</span>
          </button>

          {canInstallPwa ? (
            <button
              type="button"
              onClick={() => void installPwa()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5 text-amber-400" />
              <span>Cài App</span>
            </button>
          ) : (
            <Link
              href="/install"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5 text-amber-400" />
              <span>Tải App</span>
            </Link>
          )}
        </div>
      </div>

      {/* Main Centered Auth Card */}
      <div className="mx-auto my-6 grid w-full max-w-5xl grid-cols-1 items-stretch gap-6 lg:my-8 lg:grid-cols-12">
        {/* Cột trái: Form đăng nhập / đăng ký theo vai trò */}
        <div
          data-ai-section={authMode === 'register' ? 'auth-register' : 'auth-login'}
          data-ai-title={
            authMode === 'register'
              ? 'Đăng ký hồ sơ Phụ huynh / Tài xế'
              : 'Cổng Đăng nhập hệ thống'
          }
          className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 lg:col-span-7"
        >
          <div>
            {/* Thanh chuyển chế độ Đăng nhập / Đăng ký Phụ huynh & Tài xế */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-[11px] font-bold text-amber-900 ring-1 ring-amber-200/80">
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                Cổng truy cập tập trung theo vai trò
              </span>

              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={cn(
                    'rounded-lg px-3 py-1.5 transition',
                    authMode === 'login'
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegisterRole('parent');
                    setAuthMode('register');
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition',
                    authMode === 'register'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Đăng ký tài khoản</span>
                </button>
              </div>
            </div>

            {authMode === 'register' ? (
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
                  Đăng ký hồ sơ Phụ huynh &amp; Tài xế
                </h1>
                <p className="mt-1 mb-4 text-xs text-slate-500 sm:text-sm">
                  Điền đầy đủ hồ sơ thông tin để Quản trị viên nhà trường xác minh và kích hoạt tài khoản.
                </p>
                <RegisterAccountForm
                  defaultRole={registerRole}
                  initialRouteId={queryRouteId}
                  initialStopId={queryStopId}
                  initialAddress={queryAddress}
                  onBackToLogin={(prefillEmail, registeredRole) => {
                    if (registeredRole) {
                      setSelectedRole(registeredRole);
                    }
                    setAuthMode('login');
                    if (prefillEmail) {
                      setIdentifier(prefillEmail);
                      setPassword('');
                    }
                    setFormError(null);
                  }}
                  onOpenConsult={() => setConsultOpen(true)}
                />
              </div>
            ) : (
              <div>
                <div className="mb-5">
                  <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                    Đăng nhập hệ thống
                  </h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Chọn vai trò của bạn để vào đúng giao diện Tài xế, Phụ huynh hoặc Quản trị viên.
                  </p>
                </div>

                {/* 3 Tab Vai Trò */}
                <div
                  role="tablist"
                  aria-label="Chọn vai trò đăng nhập"
                  className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-100 p-1.5"
                >
                  {ROLE_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = selectedRole === tab.role;
                    return (
                      <button
                        key={tab.role}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => handleSelectRoleTab(tab.role)}
                        className={cn(
                          'flex flex-col items-center justify-center rounded-xl px-2 py-2.5 text-center transition sm:py-3',
                          active
                            ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                            : 'text-slate-600 hover:text-slate-900'
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-5 w-5',
                            active ? tab.accent : 'text-slate-500'
                          )}
                        />
                        <span className="mt-1 text-xs font-extrabold sm:text-sm">
                          {tab.title}
                        </span>
                        <span className="mt-0.5 hidden text-[10.5px] text-slate-500 sm:block">
                          {tab.shortDesc}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Mô tả vai trò đang chọn */}
                <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                  <strong className="text-slate-900">{activeMeta.label}:</strong>{' '}
                  {activeMeta.description}
                </div>

                {/* Form Email/Username + Password */}
                <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="mb-1.5 block text-xs font-bold text-slate-700"
                    >
                      Email, tên đăng nhập hoặc SĐT
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        id="login-identifier"
                        type="text"
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => {
                          setIdentifier(e.target.value);
                          setFormError(null);
                        }}
                        placeholder={`VD: ${activeDemo.username} hoặc ${activeDemo.email}`}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3 pr-4 pl-10 text-sm font-medium text-slate-900 outline-none transition focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="mb-1.5 block text-xs font-bold text-slate-700"
                    >
                      Mật khẩu
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setFormError(null);
                        }}
                        placeholder="Nhập mật khẩu (demo: 123456)"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3 pr-11 pl-10 text-sm font-medium text-slate-900 outline-none transition focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute top-1/2 right-2.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {formError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
                    >
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
                  >
                    <span>
                      {loggingIn
                        ? 'Đang xác thực tài khoản...'
                        : isCurrentIdentifierDemo(identifier)
                          ? `Đăng nhập vào trang ${activeMeta.label}`
                          : 'Đăng nhập tài khoản của bạn'}
                    </span>
                    <ArrowRight className="h-4 w-4 text-amber-400" />
                  </button>

                  {/* 2 nút đăng ký riêng rõ ràng cho Phụ huynh & Tài xế */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRegisterRole('parent');
                        setAuthMode('register');
                      }}
                      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs font-extrabold text-emerald-800 transition hover:bg-emerald-100/80"
                    >
                      <UserPlus className="h-4 w-4 text-emerald-600" />
                      <span>Đăng ký Phụ huynh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRegisterRole('driver');
                        setAuthMode('register');
                      }}
                      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs font-extrabold text-amber-900 transition hover:bg-amber-100/80"
                    >
                      <UserPlus className="h-4 w-4 text-amber-600" />
                      <span>Đăng ký Tài xế</span>
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>

          {/* Liên kết tìm tuyến gần nhà, tư vấn & xem bản đồ công khai */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs">
            <Link
              href="/find-route"
              className="inline-flex items-center gap-1.5 font-extrabold text-blue-700 hover:text-blue-800 hover:underline"
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Tìm tuyến xe qua gần đường đón</span>
            </Link>
            <button
              type="button"
              onClick={() => setConsultOpen(true)}
              className="inline-flex items-center gap-1.5 font-bold text-emerald-700 hover:text-emerald-800 hover:underline"
            >
              <Headphones className="h-3.5 w-3.5" />
              <span>Tư vấn tuyến &amp; duyệt hồ sơ</span>
            </button>
            <Link
              href="/track?bus=BUS-01"
              className="inline-flex items-center gap-1.5 font-extrabold text-amber-700 hover:text-amber-800 hover:underline"
            >
              <Radio className="h-3.5 w-3.5 text-emerald-600" />
              <span>Xem Live /track</span>
            </Link>
          </div>
        </div>

        {/* Cột phải: Đăng nhập Demo nhanh 1 chạm + Mã QR test điện thoại */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-5">
          <div className="rounded-3xl border border-slate-200 bg-slate-900 p-6 text-white shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                Tài khoản Demo nhanh (1 chạm)
              </span>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
                MK: 123456
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Dành cho kiểm thử và trình bày trực tiếp — nhấn một nút để đăng nhập ngay đúng vai trò.
            </p>

            <div className="mt-4 space-y-2.5">
              {DEMO_ACCOUNTS.map((acc) => {
                const meta = ROLE_META[acc.role];
                const RoleIcon =
                  acc.role === 'driver'
                    ? Smartphone
                    : acc.role === 'parent'
                      ? Users
                      : ShieldCheck;

                return (
                  <button
                    key={acc.username}
                    type="button"
                    onClick={() => quickLogin(acc.role)}
                    className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-700/80 bg-slate-800/80 p-3.5 text-left transition hover:border-amber-400 hover:bg-slate-800"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={cn(
                          'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                          acc.role === 'driver'
                            ? 'bg-amber-500 text-slate-950'
                            : acc.role === 'parent'
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-white text-slate-900'
                        )}
                      >
                        <RoleIcon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-extrabold text-white">
                            {meta.label}
                          </span>
                          <span className="rounded bg-slate-700 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-amber-300">
                            {acc.email}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11.5px] text-slate-300">
                          {acc.subtitle}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-amber-400" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Thẻ mở nhanh Mã QR */}
          <div className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                  <QrCode className="h-4 w-4 text-amber-600" />
                  <span>Quét mã QR mở nhanh trên điện thoại</span>
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Tự động tạo mã QR theo đúng tên miền hiện tại cho cổng đăng nhập và bản đồ live <code className="font-mono">/track?bus=BUS-01</code> để mang ra đường test GPS.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="mt-3.5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-2xs transition hover:bg-amber-400"
            >
              <QrCode className="h-4 w-4" />
              <span>Hiển thị Mã QR chia sẻ</span>
            </button>
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>© 2026 School Bus Tracking — Hệ thống Giám sát Xe Buýt Học Sinh</span>
        <span>Leaflet + OpenStreetMap • Firebase Realtime • PWA</span>
      </footer>

      <Modal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title="Mã QR truy cập nhanh bằng điện thoại"
        subtitle="Tự động nhận diện tên miền hiện tại — quét để mở ngay trang đăng nhập, máy Tài xế hoặc bản đồ Live GPS."
        size="md"
      >
        <QrSharePanel compact />
      </Modal>

      <Modal
        open={consultOpen}
        onClose={() => setConsultOpen(false)}
        title="Liên hệ Văn phòng trường & Tư vấn tuyến xe"
        subtitle="Gọi trực tiếp Hotline hoặc gửi câu hỏi để Quản trị viên tư vấn tuyến, trạm đón và hỗ trợ duyệt hồ sơ."
        size="md"
      >
        <ContactSupportPanel
          mode="guest"
          compact
          onSuccess={() => setConsultOpen(false)}
        />
      </Modal>
    </div>
  );
}
