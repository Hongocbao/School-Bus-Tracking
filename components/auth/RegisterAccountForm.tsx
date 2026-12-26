'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bus,
  CheckCircle2,
  Clock,
  Compass,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  IdCard,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  Smartphone,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { SCHOOL_INFO } from '@/data/mock';
import {
  driverRegisterSchema,
  extractFieldErrors,
  parentRegisterSchema,
} from '@/lib/validators';
import { accountService, findMatchingRoutesAndStops } from '@/services';
import { Modal } from '@/components/ui/Modal';
import { RoutePickupFinder } from '@/components/finder/RoutePickupFinder';
import { DriverLicenseClass, RegisteredAccount } from '@/types';
import { cn } from '@/lib/utils';

interface RegisterAccountFormProps {
  defaultRole?: 'parent' | 'driver';
  initialRouteId?: string;
  initialStopId?: string;
  initialAddress?: string;
  onBackToLogin: (prefillEmail?: string, registeredRole?: 'parent' | 'driver') => void;
  onOpenConsult?: () => void;
}

export function RegisterAccountForm({
  defaultRole = 'parent',
  initialRouteId,
  initialStopId,
  initialAddress,
  onBackToLogin,
  onOpenConsult,
}: RegisterAccountFormProps) {
  const { snapshot, pushToast } = useTracking();
  const [role, setRole] = useState<'parent' | 'driver'>(defaultRole);

  useEffect(() => {
    setRole(defaultRole);
  }, [defaultRole]);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submittedAccount, setSubmittedAccount] =
    useState<RegisteredAccount | null>(null);

  // Thông tin chung
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [address, setAddress] = useState(initialAddress ?? '');
  const [notes, setNotes] = useState('');
  const [finderModalOpen, setFinderModalOpen] = useState(false);

  // Hồ sơ Phụ huynh + Học sinh
  const [studentFullName, setStudentFullName] = useState('');
  const [studentGrade, setStudentGrade] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [preferredRouteId, setPreferredRouteId] = useState(
    initialRouteId && snapshot.routes.some((r) => r.id === initialRouteId)
      ? initialRouteId
      : snapshot.routes[0]?.id ?? 'route-01'
  );
  const [preferredStopId, setPreferredStopId] = useState(initialStopId ?? '');

  // Hồ sơ Tài xế hành nghề
  const [nationalId, setNationalId] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseClass, setLicenseClass] = useState<DriverLicenseClass>('D');
  const [yearsExperience, setYearsExperience] = useState('3');
  const [proposedPlateNumber, setProposedPlateNumber] = useState('');

  const stopsForSelectedRoute = useMemo(() => {
    return snapshot.stops
      .filter((s) => s.routeId === preferredRouteId && !s.isSchool)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, preferredRouteId]);

  useEffect(() => {
    if (
      stopsForSelectedRoute.length > 0 &&
      !stopsForSelectedRoute.some((s) => s.id === preferredStopId)
    ) {
      setPreferredStopId(stopsForSelectedRoute[0].id);
    }
  }, [stopsForSelectedRoute, preferredStopId]);

  // Gợi ý tuyến & trạm tự động ngay khi phụ huynh gõ địa chỉ/tên đường
  const addressSuggestion = useMemo(() => {
    if (role !== 'parent' || address.trim().length < 3) return null;
    const matched = findMatchingRoutesAndStops({
      routes: snapshot.routes,
      stops: snapshot.stops,
      buses: snapshot.buses,
      students: snapshot.students,
      userPoint: null,
      addressQuery: address,
      timeFrom: '06:00',
      timeTo: '18:00',
    });
    const best = matched.find((m) => m.keywordMatched);
    if (!best) return null;
    if (
      best.route.id === preferredRouteId &&
      best.nearestStop.id === preferredStopId
    ) {
      return null;
    }
    return best;
  }, [
    role,
    address,
    snapshot.routes,
    snapshot.stops,
    snapshot.buses,
    snapshot.students,
    preferredRouteId,
    preferredStopId,
  ]);

  // Thống kê nhanh khung giờ & chỗ trống của tuyến/trạm đang chọn
  const selectedRouteSeatInfo = useMemo(() => {
    const bus = snapshot.buses.find((b) => b.routeId === preferredRouteId);
    const stop = stopsForSelectedRoute.find((s) => s.id === preferredStopId);
    const used = snapshot.students.filter(
      (s) => s.routeId === preferredRouteId
    ).length;
    const cap = bus?.capacity ?? 16;
    const free = Math.max(0, cap - used);
    return {
      busPlate: bus?.plateNumber ?? 'Đang phân bổ',
      scheduledTime: stop?.scheduledTime ?? '--:--',
      stopName: stop?.name ?? '',
      availableSeats: free,
      capacity: cap,
    };
  }, [
    snapshot.buses,
    snapshot.students,
    stopsForSelectedRoute,
    preferredRouteId,
    preferredStopId,
  ]);

  const clearFieldError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setServerError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);

    if (role === 'parent') {
      const parsed = parentRegisterSchema.safeParse({
        displayName,
        email,
        phone,
        password,
        confirmPassword,
        address,
        studentFullName,
        studentGrade,
        studentCode,
        preferredRouteId,
        preferredStopId,
        notes,
      });

      if (!parsed.success) {
        setErrors(extractFieldErrors(parsed.error));
        pushToast({
          type: 'error',
          title: 'Hồ sơ đăng ký Phụ huynh chưa đầy đủ',
          description: 'Vui lòng kiểm tra lại các trường đánh dấu đỏ.',
        });
        return;
      }

      setSubmitting(true);
      try {
        const res = await accountService.registerAccount({
          role: 'parent',
          displayName: parsed.data.displayName,
          email: parsed.data.email,
          phone: parsed.data.phone,
          password: parsed.data.password,
          parentProfile: {
            address: parsed.data.address,
            studentFullName: parsed.data.studentFullName,
            studentGrade: parsed.data.studentGrade,
            studentCode: parsed.data.studentCode || undefined,
            preferredRouteId: parsed.data.preferredRouteId,
            preferredStopId: parsed.data.preferredStopId,
            notes: parsed.data.notes || undefined,
          },
        });

        if (!res.ok || !res.account) {
          setServerError(res.error ?? 'Đăng ký không thành công.');
          return;
        }

        setSubmittedAccount(res.account);
        pushToast({
          type: 'success',
          title: 'Gửi hồ sơ đăng ký Phụ huynh thành công!',
          description:
            'Hồ sơ đã chuyển tới Quản trị viên nhà trường để xác minh & phê duyệt.',
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Đăng ký Tài xế
    const parsed = driverRegisterSchema.safeParse({
      displayName,
      email,
      phone,
      password,
      confirmPassword,
      nationalId,
      licenseNumber,
      licenseClass,
      yearsExperience,
      proposedPlateNumber,
      address,
      notes,
    });

    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Hồ sơ đăng ký Tài xế chưa đầy đủ',
        description:
          'Vui lòng kiểm tra lại CCCD, số GPLX, số điện thoại và mật khẩu.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await accountService.registerAccount({
        role: 'driver',
        displayName: parsed.data.displayName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        password: parsed.data.password,
        driverProfile: {
          nationalId: parsed.data.nationalId,
          licenseNumber: parsed.data.licenseNumber.toUpperCase(),
          licenseClass: parsed.data.licenseClass,
          yearsExperience: parsed.data.yearsExperience,
          proposedPlateNumber:
            parsed.data.proposedPlateNumber?.toUpperCase() || undefined,
          address: parsed.data.address,
          notes: parsed.data.notes || undefined,
        },
      });

      if (!res.ok || !res.account) {
        setServerError(res.error ?? 'Đăng ký không thành công.');
        return;
      }

      setSubmittedAccount(res.account);
      pushToast({
        type: 'success',
        title: 'Gửi hồ sơ đăng ký Tài xế thành công!',
        description:
          'Quản trị viên sẽ xác minh CCCD/GPLX và phân công xe buýt cho bạn.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Màn hình xác nhận sau khi nộp hồ sơ thành công
  if (submittedAccount) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-lg font-extrabold text-slate-900">
            Đã tiếp nhận hồ sơ đăng ký!
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Hồ sơ{' '}
            <strong>
              {submittedAccount.role === 'parent' ? 'Phụ huynh' : 'Tài xế'}
            </strong>{' '}
            của <strong>{submittedAccount.displayName}</strong> đang ở trạng
            thái{' '}
            <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
              Chờ Quản trị viên phê duyệt
            </span>
            .
          </p>

          <div className="mt-4 space-y-1.5 rounded-xl border border-emerald-200/80 bg-white p-3.5 text-left text-xs text-slate-700">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Mã hồ sơ</span>
              <span className="font-mono font-bold text-slate-900">
                {submittedAccount.id}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Email đăng nhập</span>
              <span className="font-mono font-bold text-slate-900">
                {submittedAccount.email}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Số điện thoại</span>
              <span className="font-mono font-semibold text-slate-800">
                {submittedAccount.phone}
              </span>
            </div>
            {submittedAccount.parentProfile && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Học sinh đăng ký</span>
                <span className="font-bold text-emerald-700">
                  {submittedAccount.parentProfile.studentFullName} (
                  {submittedAccount.parentProfile.studentGrade})
                </span>
              </div>
            )}
            {submittedAccount.driverProfile && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">GPLX / Hạng bằng</span>
                <span className="font-mono font-bold text-amber-700">
                  {submittedAccount.driverProfile.licenseNumber} (Hạng{' '}
                  {submittedAccount.driverProfile.licenseClass})
                </span>
              </div>
            )}
          </div>

          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            Vì lý do an toàn học sinh, tài khoản mới sẽ mở quyền truy cập ngay
            sau khi Quản trị viên xác minh hồ sơ &amp; gán đúng tuyến/xe (Hotline:{' '}
            <strong>{SCHOOL_INFO.hotline}</strong>).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onBackToLogin(submittedAccount.email, submittedAccount.role)}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4 text-amber-400" />
            <span>Quay lại trang Đăng nhập</span>
          </button>
          {onOpenConsult && (
            <button
              type="button"
              onClick={onOpenConsult}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <Phone className="h-3.5 w-3.5 text-emerald-600" />
              <span>Nhắn Admin duyệt nhanh</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {/* Chọn loại tài khoản đăng ký (Chỉ Phụ huynh & Tài xế — không tự đăng ký Admin) */}
      <div>
        <p className="mb-1.5 text-xs font-bold text-slate-700">
          Bạn muốn đăng ký hồ sơ theo vai trò nào?
        </p>
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1.5">
          <button
            type="button"
            onClick={() => {
              setRole('parent');
              setErrors({});
              setServerError(null);
            }}
            className={cn(
              'flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-extrabold transition',
              role === 'parent'
                ? 'bg-white text-emerald-800 shadow-xs ring-1 ring-emerald-200'
                : 'text-slate-600 hover:text-slate-900'
            )}
          >
            <Users className="h-4 w-4 text-emerald-600" />
            <span>Phụ huynh học sinh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRole('driver');
              setErrors({});
              setServerError(null);
            }}
            className={cn(
              'flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-extrabold transition',
              role === 'driver'
                ? 'bg-white text-amber-900 shadow-xs ring-1 ring-amber-200'
                : 'text-slate-600 hover:text-slate-900'
            )}
          >
            <Smartphone className="h-4 w-4 text-amber-600" />
            <span>Tài xế xe buýt</span>
          </button>
        </div>
        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>
            Hồ sơ đăng ký sẽ được <strong>Quản trị viên nhà trường duyệt</strong>{' '}
            trước khi cấp quyền (tài khoản Admin chỉ cấp nội bộ).
          </span>
        </p>
      </div>

      {/* Nhóm 1: Thông tin cá nhân & đăng nhập */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5">
        <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
          <User className="h-3.5 w-3.5 text-slate-500" />
          <span>
            1. Thông tin tài khoản {role === 'parent' ? 'Phụ huynh' : 'Tài xế'}
          </span>
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="reg-displayName"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              Họ và tên <span className="text-rose-500">*</span>
            </label>
            <input
              id="reg-displayName"
              type="text"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                clearFieldError('displayName');
              }}
              placeholder={
                role === 'parent' ? 'VD: Lê Thị Hồng Nhung' : 'VD: Nguyễn Tấn Phát'
              }
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-amber-500"
            />
            {errors.displayName && (
              <p className="mt-1 text-[11px] font-medium text-rose-600">
                {errors.displayName}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="reg-phone"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              Số điện thoại (10 số) <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Phone className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  clearFieldError('phone');
                }}
                placeholder="VD: 0909887766"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 font-mono text-xs text-slate-900 outline-none focus:border-amber-500"
              />
            </div>
            {errors.phone && (
              <p className="mt-1 text-[11px] font-medium text-rose-600">
                {errors.phone}
              </p>
            )}
          </div>
        </div>

        <div>
          <label
            htmlFor="reg-email"
            className="mb-1 block text-xs font-bold text-slate-700"
          >
            Email đăng nhập <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              id="reg-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError('email');
              }}
              placeholder={
                role === 'parent'
                  ? 'VD: phuhuynh.nhung@hutechbus.vn'
                  : 'VD: taixe.phat@hutechbus.vn'
              }
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-amber-500"
            />
          </div>
          {errors.email && (
            <p className="mt-1 text-[11px] font-medium text-rose-600">
              {errors.email}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="reg-password"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              Mật khẩu (tối thiểu 6 ký tự) <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearFieldError('password');
                }}
                placeholder="Nhập mật khẩu"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-9 pl-8 text-xs text-slate-900 outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showPassword ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            {errors.password && (
              <p className="mt-1 text-[11px] font-medium text-rose-600">
                {errors.password}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="reg-confirmPassword"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              Nhập lại mật khẩu <span className="text-rose-500">*</span>
            </label>
            <input
              id="reg-confirmPassword"
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                clearFieldError('confirmPassword');
              }}
              placeholder="Xác nhận mật khẩu"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500"
            />
            {errors.confirmPassword && (
              <p className="mt-1 text-[11px] font-medium text-rose-600">
                {errors.confirmPassword}
              </p>
            )}
          </div>
        </div>

        <div>
          <label
            htmlFor="reg-address"
            className="mb-1 block text-xs font-bold text-slate-700"
          >
            {role === 'parent' ? 'Địa chỉ nhà / khu vực đón' : 'Địa chỉ thường trú'}{' '}
            <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <MapPin className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              id="reg-address"
              type="text"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                clearFieldError('address');
              }}
              placeholder="VD: 208 Nguyễn Hữu Cảnh, P.22, Q. Bình Thạnh, TP.HCM"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-amber-500"
            />
          </div>
          {errors.address && (
            <p className="mt-1 text-[11px] font-medium text-rose-600">
              {errors.address}
            </p>
          )}
        </div>
      </div>

      {/* Nhóm 2: Hồ sơ chuyên biệt theo vai trò */}
      {role === 'parent' ? (
        <div className="space-y-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
              <GraduationCap className="h-4 w-4 text-emerald-600" />
              <span>2. Hồ sơ Học sinh &amp; Đăng ký Tuyến / Trạm đón</span>
            </p>
            <button
              type="button"
              onClick={() => setFinderModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-amber-400 hover:bg-slate-800"
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Tìm tuyến qua gần nhà &amp; giờ đón</span>
            </button>
          </div>

          {/* Gợi ý tự động theo địa chỉ nhà vừa nhập */}
          {addressSuggestion && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-950">
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  Gợi ý khớp đường nhà bạn:{' '}
                  <strong>{addressSuggestion.route.code}</strong> — Trạm{' '}
                  <strong>{addressSuggestion.nearestStop.name}</strong> (
                  {addressSuggestion.scheduledTime}, còn{' '}
                  {addressSuggestion.availableSeats}/
                  {addressSuggestion.capacity} chỗ)
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setPreferredRouteId(addressSuggestion.route.id);
                  setPreferredStopId(addressSuggestion.nearestStop.id);
                }}
                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
              >
                Chọn ngay
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="reg-studentName"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Họ và tên học sinh <span className="text-rose-500">*</span>
              </label>
              <input
                id="reg-studentName"
                type="text"
                value={studentFullName}
                onChange={(e) => {
                  setStudentFullName(e.target.value);
                  clearFieldError('studentFullName');
                }}
                placeholder="VD: Lê Minh Khôi"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-emerald-500"
              />
              {errors.studentFullName && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.studentFullName}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="reg-studentGrade"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Lớp học <span className="text-rose-500">*</span>
              </label>
              <input
                id="reg-studentGrade"
                type="text"
                value={studentGrade}
                onChange={(e) => {
                  setStudentGrade(e.target.value);
                  clearFieldError('studentGrade');
                }}
                placeholder="VD: Lớp 4A1"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-emerald-500"
              />
              {errors.studentGrade && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.studentGrade}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="reg-route"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Tuyến xe mong muốn <span className="text-rose-500">*</span>
              </label>
              <select
                id="reg-route"
                value={preferredRouteId}
                onChange={(e) => {
                  setPreferredRouteId(e.target.value);
                  clearFieldError('preferredRouteId');
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-emerald-500"
              >
                {snapshot.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name} ({r.startTime})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="reg-stop"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Trạm đón gần nhà <span className="text-rose-500">*</span>
              </label>
              <select
                id="reg-stop"
                value={preferredStopId}
                onChange={(e) => {
                  setPreferredStopId(e.target.value);
                  clearFieldError('preferredStopId');
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-emerald-500"
              >
                {stopsForSelectedRoute.map((st) => (
                  <option key={st.id} value={st.id}>
                    Trạm {st.orderIndex}: {st.name} ({st.scheduledTime})
                  </option>
                ))}
              </select>
              {errors.preferredStopId && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.preferredStopId}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="reg-studentCode"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Mã học sinh (nếu đã có)
              </label>
              <input
                id="reg-studentCode"
                type="text"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                placeholder="Để trống hệ thống tự cấp mã"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label
                htmlFor="reg-notes-parent"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Ghi chú đưa đón (dị ứng / người đón thay)
              </label>
              <input
                id="reg-notes-parent"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="VD: Bé dễ say xe, ngồi ghế đầu..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Tóm tắt giờ xe đi qua trạm & số chỗ trống có thể lên xe */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-[11.5px]">
            <span className="flex items-center gap-1.5 text-slate-700">
              <Clock className="h-3.5 w-3.5 text-amber-600" />
              Xe <strong className="font-mono">{selectedRouteSeatInfo.busPlate}</strong>{' '}
              qua trạm lúc{' '}
              <strong className="font-mono text-amber-700">
                {selectedRouteSeatInfo.scheduledTime}
              </strong>
            </span>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 font-bold',
                selectedRouteSeatInfo.availableSeats > 0
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-700'
              )}
            >
              {selectedRouteSeatInfo.availableSeats > 0
                ? `Còn ${selectedRouteSeatInfo.availableSeats}/${selectedRouteSeatInfo.capacity} chỗ • Có thể lên xe`
                : 'Tuyến tạm đầy chỗ'}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-amber-200/80 bg-amber-50/40 p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-900">
            <IdCard className="h-4 w-4 text-amber-600" />
            <span>2. Hồ sơ Hành nghề Tài xế xe buýt học sinh</span>
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="reg-cccd"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Số CCCD / CMND <span className="text-rose-500">*</span>
              </label>
              <input
                id="reg-cccd"
                type="text"
                value={nationalId}
                onChange={(e) => {
                  setNationalId(e.target.value);
                  clearFieldError('nationalId');
                }}
                placeholder="VD: 079095001234"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500"
              />
              {errors.nationalId && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.nationalId}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="reg-licenseNumber"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Số Giấy phép lái xe (GPLX) <span className="text-rose-500">*</span>
              </label>
              <input
                id="reg-licenseNumber"
                type="text"
                value={licenseNumber}
                onChange={(e) => {
                  setLicenseNumber(e.target.value);
                  clearFieldError('licenseNumber');
                }}
                placeholder="VD: 790198765432"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase text-slate-900 outline-none focus:border-amber-500"
              />
              {errors.licenseNumber && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.licenseNumber}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="reg-licenseClass"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Hạng bằng lái <span className="text-rose-500">*</span>
              </label>
              <select
                id="reg-licenseClass"
                value={licenseClass}
                onChange={(e) =>
                  setLicenseClass(e.target.value as DriverLicenseClass)
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
              >
                <option value="D">Hạng D (Xe 10–30 chỗ)</option>
                <option value="E">Hạng E (Xe trên 30 chỗ)</option>
                <option value="C">Hạng C</option>
                <option value="B2">Hạng B2 (Xe dưới 9 chỗ)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="reg-exp"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Số năm kinh nghiệm <span className="text-rose-500">*</span>
              </label>
              <input
                id="reg-exp"
                type="number"
                min={1}
                max={45}
                value={yearsExperience}
                onChange={(e) => {
                  setYearsExperience(e.target.value);
                  clearFieldError('yearsExperience');
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500"
              />
              {errors.yearsExperience && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.yearsExperience}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="reg-plate"
                className="mb-1 block text-xs font-bold text-slate-700"
              >
                Biển số xe (nếu có xe riêng)
              </label>
              <div className="relative">
                <Bus className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="reg-plate"
                  type="text"
                  value={proposedPlateNumber}
                  onChange={(e) => {
                    setProposedPlateNumber(e.target.value);
                    clearFieldError('proposedPlateNumber');
                  }}
                  placeholder="VD: 51B-488.99"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 font-mono text-xs uppercase text-slate-900 outline-none focus:border-amber-500"
                />
              </div>
              {errors.proposedPlateNumber && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {errors.proposedPlateNumber}
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="reg-notes-driver"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              Kinh nghiệm / Chứng chỉ an toàn đưa đón học sinh
            </label>
            <div className="relative">
              <FileText className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="reg-notes-driver"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="VD: Không vi phạm giao thông 5 năm gần nhất, thông thuộc tuyến Bình Thạnh – Q.1"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-amber-500"
              />
            </div>
          </div>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
        >
          {serverError}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onBackToLogin()}
          className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Quay lại</span>
        </button>

        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
        >
          <BadgeCheck className="h-4 w-4 text-amber-400" />
          <span>
            {submitting
              ? 'Đang gửi hồ sơ...'
              : role === 'parent'
                ? 'Gửi hồ sơ đăng ký Phụ huynh'
                : 'Gửi hồ sơ đăng ký Tài xế'}
          </span>
        </button>
      </div>
    </form>

      <Modal
        open={finderModalOpen}
        onClose={() => setFinderModalOpen(false)}
        title="Tìm chuyến xe đi qua gần đường đón & Khung giờ lên xe"
        subtitle="Nhập tên đường, bật GPS hoặc chấm trực tiếp vị trí nhà lên bản đồ để chọn tuyến và trạm gần nhất."
        size="xl"
      >
        <RoutePickupFinder
          embedded
          initialQuery={address}
          onSelectRouteStop={({ routeId, stopId, addressLabel }) => {
            setPreferredRouteId(routeId);
            setPreferredStopId(stopId);
            if (addressLabel && !address.trim()) {
              setAddress(addressLabel);
            }
            setFinderModalOpen(false);
            pushToast({
              type: 'success',
              title: 'Đã tự động điền Tuyến & Trạm đón gần nhà',
            });
          }}
        />
      </Modal>
    </>
  );
}
