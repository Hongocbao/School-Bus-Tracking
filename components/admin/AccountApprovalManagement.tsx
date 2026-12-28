'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Bus,
  CheckCircle2,
  Clock,
  GraduationCap,
  IdCard,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { accountService, trackingStore } from '@/services';
import { AccountApprovalStatus, RegisteredAccount } from '@/types';
import { cn, formatPhone, formatRelativeMinutes } from '@/lib/utils';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { QuickCallButton } from '@/components/call/QuickCallButton';

const STATUS_META: Record<
  AccountApprovalStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'Chờ phê duyệt',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  approved: {
    label: 'Đã kích hoạt',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  rejected: {
    label: 'Đã từ chối',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
  suspended: {
    label: 'Đang tạm khóa',
    badgeClass: 'border-slate-300 bg-slate-100 text-slate-700',
  },
};

export function AccountApprovalManagement() {
  const { session } = useAuth();
  const {
    snapshot,
    registeredAccounts,
    approveRegisteredAccount,
    rejectRegisteredAccount,
    setRegisteredAccountStatus,
    deleteRegisteredAccount,
    pushToast,
  } = useTracking();

  const [refreshing, setRefreshing] = useState(false);

  // Luôn kéo danh sách hồ sơ mới nhất từ máy chủ ngay khi mở mục Duyệt hồ sơ ĐK
  useEffect(() => {
    void accountService.syncFromFirebaseOnce();
  }, []);

  const handleRefreshAccounts = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const [accOk] = await Promise.all([
        accountService.syncFromFirebaseOnce(),
        trackingStore.syncFromServerSnapshot(),
      ]);
      pushToast(
        accOk
          ? {
              type: 'success',
              title: 'Đã cập nhật danh sách hồ sơ mới nhất',
              description: `Đang hiển thị ${accountService.getAccounts().length} hồ sơ từ máy chủ.`,
            }
          : {
              type: 'warning',
              title: 'Không thể kết nối máy chủ hồ sơ',
              description: 'Đang hiển thị dữ liệu đã lưu gần nhất. Vui lòng thử lại.',
            }
      );
    } finally {
      setRefreshing(false);
    }
  };

  const [statusFilter, setStatusFilter] = useState<'all' | AccountApprovalStatus>(
    'all'
  );
  const [roleFilter, setRoleFilter] = useState<'all' | 'parent' | 'driver'>(
    'all'
  );
  const [search, setSearch] = useState('');

  // Tùy chọn tuyến/trạm hoặc phân công xe trước khi duyệt cho từng hồ sơ
  const [routeOverrides, setRouteOverrides] = useState<Record<string, string>>(
    {}
  );
  const [stopOverrides, setStopOverrides] = useState<Record<string, string>>(
    {}
  );
  const [busAssignments, setBusAssignments] = useState<Record<string, string>>(
    {}
  );
  const [driverRouteOverrides, setDriverRouteOverrides] = useState<
    Record<string, string>
  >({});
  const [createNewBusFlags, setCreateNewBusFlags] = useState<
    Record<string, boolean>
  >({});
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // Modal từ chối hồ sơ
  const [rejectingAccount, setRejectingAccount] =
    useState<RegisteredAccount | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [deletingAccount, setDeletingAccount] =
    useState<RegisteredAccount | null>(null);

  const counts = useMemo(() => {
    return {
      total: registeredAccounts.length,
      pending: registeredAccounts.filter((a) => a.status === 'pending').length,
      approved: registeredAccounts.filter((a) => a.status === 'approved').length,
      rejectedOrLocked: registeredAccounts.filter(
        (a) => a.status === 'rejected' || a.status === 'suspended'
      ).length,
    };
  }, [registeredAccounts]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registeredAccounts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (roleFilter !== 'all' && a.role !== roleFilter) return false;
      if (!q) return true;
      return (
        a.displayName.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.phone.includes(q) ||
        (a.parentProfile?.studentFullName.toLowerCase().includes(q) ?? false) ||
        (a.driverProfile?.licenseNumber.toLowerCase().includes(q) ?? false) ||
        (a.driverProfile?.proposedPlateNumber?.toLowerCase().includes(q) ??
          false)
      );
    });
  }, [registeredAccounts, statusFilter, roleFilter, search]);

  const adminName = session?.displayName ?? 'Quản trị viên Hệ thống';

  const handleApprove = async (acc: RegisteredAccount) => {
    if (approvingId) return;
    setApprovingId(acc.id);
    try {
      if (acc.role === 'parent') {
        const routeId =
          routeOverrides[acc.id] ??
          acc.parentProfile?.preferredRouteId ??
          snapshot.routes[0]?.id;
        const routeStops = snapshot.stops.filter(
          (s) => s.routeId === routeId && !s.isSchool
        );
        const stopId =
          stopOverrides[acc.id] ??
          (routeStops.some((s) => s.id === acc.parentProfile?.preferredStopId)
            ? acc.parentProfile?.preferredStopId
            : routeStops[0]?.id);

        await approveRegisteredAccount({
          accountId: acc.id,
          reviewedBy: adminName,
          routeIdOverride: routeId,
          stopIdOverride: stopId,
        });
        return;
      }

      const defaultCreateNew = Boolean(acc.driverProfile?.proposedPlateNumber);
      const createNew =
        createNewBusFlags[acc.id] !== undefined
          ? Boolean(
              createNewBusFlags[acc.id] && acc.driverProfile?.proposedPlateNumber
            )
          : defaultCreateNew;
      const busId =
        busAssignments[acc.id] ?? acc.busId ?? snapshot.buses[0]?.id;
      const chosenDriverRouteId =
        driverRouteOverrides[acc.id] ?? snapshot.routes[0]?.id ?? null;

      await approveRegisteredAccount({
        accountId: acc.id,
        reviewedBy: adminName,
        assignBusId: createNew ? undefined : busId,
        createNewBus: createNew,
        newBusRouteId: chosenDriverRouteId,
      });
    } finally {
      setApprovingId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingAccount) return;
    await rejectRegisteredAccount(
      rejectingAccount.id,
      rejectReason || 'Hồ sơ chưa đáp ứng đầy đủ thông tin xác minh.',
      adminName
    );
    setRejectingAccount(null);
    setRejectReason('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Duyệt hồ sơ đăng ký &amp; Quản lý tài khoản
          </h2>
          <p className="text-sm text-slate-500">
            Xác minh hồ sơ Phụ huynh (tự động tạo hồ sơ học sinh &amp; gán trạm
            đón) và hồ sơ Tài xế (kiểm tra CCCD/GPLX &amp; phân công xe buýt)
            trước khi cấp quyền đăng nhập.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefreshAccounts()}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-800 shadow-2xs transition hover:border-amber-400 hover:bg-amber-50/60 disabled:opacity-60"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5 text-amber-600', refreshing && 'animate-spin')}
          />
          <span>{refreshing ? 'Đang tải...' : 'Làm mới hồ sơ'}</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-xs font-bold text-amber-800">Chờ phê duyệt</p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-amber-950">
            {counts.pending}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
          <p className="text-xs font-bold text-emerald-700">Đã kích hoạt</p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-900">
            {counts.approved}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-bold text-slate-500">Từ chối / Khóa</p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-900">
            {counts.rejectedOrLocked}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-bold text-slate-500">Tổng hồ sơ ĐK</p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-slate-900">
            {counts.total}
          </p>
        </div>
      </div>

      {/* Bộ lọc & Tìm kiếm */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-xs font-bold">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'pending', label: `Chờ duyệt (${counts.pending})` },
                { id: 'approved', label: 'Đã duyệt' },
                { id: 'rejected', label: 'Từ chối' },
                { id: 'suspended', label: 'Tạm khóa' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1.5 transition',
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={roleFilter}
            onChange={(e) =>
              setRoleFilter(e.target.value as 'all' | 'parent' | 'driver')
            }
            aria-label="Lọc theo vai trò đăng ký"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
          >
            <option value="all">Tất cả vai trò</option>
            <option value="parent">Phụ huynh</option>
            <option value="driver">Tài xế</option>
          </select>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, email, SĐT, tên bé, GPLX..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs outline-none focus:border-amber-500 focus:bg-white"
          />
        </div>
      </div>

      {/* Danh sách hồ sơ */}
      {filteredAccounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
          Không có hồ sơ đăng ký nào khớp điều kiện lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredAccounts.map((acc) => {
            const stMeta = STATUS_META[acc.status];
            const isParent = acc.role === 'parent';

            const chosenRouteId =
              routeOverrides[acc.id] ??
              acc.parentProfile?.preferredRouteId ??
              snapshot.routes[0]?.id ??
              '';
            const stopsForRoute = snapshot.stops
              .filter((s) => s.routeId === chosenRouteId && !s.isSchool)
              .sort((a, b) => a.orderIndex - b.orderIndex);
            const chosenStopId =
              stopOverrides[acc.id] ??
              (stopsForRoute.some(
                (s) => s.id === acc.parentProfile?.preferredStopId
              )
                ? acc.parentProfile?.preferredStopId ?? ''
                : stopsForRoute[0]?.id ?? '');

            const chosenBusId =
              busAssignments[acc.id] ?? acc.busId ?? snapshot.buses[0]?.id ?? '';
            const assignedBusObj = snapshot.buses.find(
              (b) => b.id === acc.busId
            );

            return (
              <div
                key={acc.id}
                className={cn(
                  'rounded-2xl border bg-white p-5 shadow-2xs transition',
                  acc.status === 'pending'
                    ? 'border-amber-300 ring-1 ring-amber-100'
                    : 'border-slate-200'
                )}
              >
                {/* Header hồ sơ */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl',
                        isParent
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      )}
                    >
                      {isParent ? (
                        <Users className="h-5 w-5" />
                      ) : (
                        <IdCard className="h-5 w-5" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-slate-900">
                          {acc.displayName}
                        </h3>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                            isParent
                              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                              : 'bg-amber-50 text-amber-900 ring-1 ring-amber-200'
                          )}
                        >
                          {isParent ? 'Hồ sơ Phụ huynh' : 'Hồ sơ Tài xế'}
                        </span>
                        <span
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                            stMeta.badgeClass
                          )}
                        >
                          {stMeta.label}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-mono">
                          <Mail className="h-3.5 w-3.5 text-slate-400" />
                          {acc.email}
                        </span>
                        <QuickCallButton
                          target={{
                            name: acc.displayName,
                            phone: acc.phone,
                            roleLabel:
                              acc.role === 'parent'
                                ? 'Phụ huynh đăng ký hồ sơ'
                                : 'Tài xế đăng ký hồ sơ',
                            calleeRole: acc.role,
                            busId: acc.busId ?? null,
                          }}
                          variant="inline"
                          className="font-mono text-emerald-700 hover:text-emerald-900"
                        />
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          Đăng ký {formatRelativeMinutes(acc.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Nút hành động phụ (Khóa / Mở / Xóa) */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {acc.status === 'approved' && (
                      <button
                        type="button"
                        onClick={() =>
                          void setRegisteredAccountStatus(
                            acc.id,
                            'suspended',
                            adminName
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Tạm khóa</span>
                      </button>
                    )}
                    {acc.status === 'suspended' && (
                      <button
                        type="button"
                        onClick={() =>
                          void setRegisteredAccountStatus(
                            acc.id,
                            'approved',
                            adminName
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        <span>Mở khóa</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeletingAccount(acc)}
                      title="Xóa hồ sơ"
                      aria-label={`Xóa hồ sơ ${acc.displayName}`}
                      className="rounded-xl border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Chi tiết hồ sơ chuyên môn */}
                <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4 lg:grid-cols-12">
                  {isParent && acc.parentProfile ? (
                    <>
                      <div className="space-y-1.5 text-xs lg:col-span-6">
                        <p className="flex items-center gap-1.5 font-extrabold text-emerald-800">
                          <GraduationCap className="h-4 w-4" />
                          <span>Thông tin Học sinh đăng ký đưa đón</span>
                        </p>
                        <p className="text-slate-700">
                          Học sinh:{' '}
                          <strong className="text-slate-900">
                            {acc.parentProfile.studentFullName}
                          </strong>{' '}
                          •{' '}
                          <strong className="text-slate-900">
                            {/^lớp\b/i.test(
                              acc.parentProfile.studentGrade.trim()
                            )
                              ? acc.parentProfile.studentGrade.trim()
                              : `Lớp ${acc.parentProfile.studentGrade.trim()}`}
                          </strong>
                          {acc.parentProfile.studentCode && (
                            <span className="ml-1 font-mono text-[11px] text-slate-500">
                              ({acc.parentProfile.studentCode})
                            </span>
                          )}
                        </p>
                        <p className="flex items-start gap-1 text-slate-600">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span>Địa chỉ: {acc.parentProfile.address}</span>
                        </p>
                        {acc.parentProfile.notes && (
                          <p className="rounded-lg bg-white px-2.5 py-1.5 text-[11.5px] text-slate-600 ring-1 ring-slate-200/70">
                            Ghi chú PH: {acc.parentProfile.notes}
                          </p>
                        )}
                      </div>

                      {/* Admin điều phối tuyến & trạm đón khi duyệt */}
                      <div className="space-y-2.5 text-xs lg:col-span-6">
                        <p className="font-extrabold text-slate-800">
                          Phân bổ Tuyến &amp; Trạm đón cho học sinh
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-bold text-slate-600">
                              Tuyến xe buýt
                            </label>
                            <select
                              disabled={acc.status !== 'pending'}
                              value={chosenRouteId}
                              onChange={(e) => {
                                const nextRoute = e.target.value;
                                setRouteOverrides((p) => ({
                                  ...p,
                                  [acc.id]: nextRoute,
                                }));
                                const firstStop = snapshot.stops.find(
                                  (s) => s.routeId === nextRoute && !s.isSchool
                                );
                                if (firstStop) {
                                  setStopOverrides((p) => ({
                                    ...p,
                                    [acc.id]: firstStop.id,
                                  }));
                                }
                              }}
                              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900 disabled:opacity-70"
                            >
                              {snapshot.routes.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.code} — {r.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-[11px] font-bold text-slate-600">
                              Trạm đón cố định
                            </label>
                            <select
                              disabled={acc.status !== 'pending'}
                              value={chosenStopId}
                              onChange={(e) =>
                                setStopOverrides((p) => ({
                                  ...p,
                                  [acc.id]: e.target.value,
                                }))
                              }
                              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900 disabled:opacity-70"
                            >
                              {stopsForRoute.map((st) => (
                                <option key={st.id} value={st.id}>
                                  Trạm {st.orderIndex}: {st.name} (
                                  {st.scheduledTime})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    </>
                  ) : acc.driverProfile ? (
                    <>
                      <div className="space-y-1.5 text-xs lg:col-span-6">
                        <p className="flex items-center gap-1.5 font-extrabold text-amber-900">
                          <BadgeCheck className="h-4 w-4 text-amber-600" />
                          <span>Hồ sơ Hành nghề &amp; Bằng lái Tài xế</span>
                        </p>
                        <div className="grid grid-cols-2 gap-2 text-slate-700">
                          <div>
                            Số CCCD:{' '}
                            <strong className="font-mono text-slate-900">
                              {acc.driverProfile.nationalId}
                            </strong>
                          </div>
                          <div>
                            Số GPLX:{' '}
                            <strong className="font-mono text-slate-900">
                              {acc.driverProfile.licenseNumber}
                            </strong>
                          </div>
                          <div>
                            Hạng bằng:{' '}
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-extrabold text-amber-950">
                              Hạng {acc.driverProfile.licenseClass}
                            </span>
                          </div>
                          <div>
                            Kinh nghiệm:{' '}
                            <strong className="text-slate-900">
                              {acc.driverProfile.yearsExperience} năm
                            </strong>
                          </div>
                        </div>
                        <p className="text-slate-600">
                          Địa chỉ: {acc.driverProfile.address}
                        </p>
                        {acc.driverProfile.proposedPlateNumber && (
                          <p className="text-slate-700">
                            Biển số đề xuất:{' '}
                            <strong className="font-mono text-slate-900">
                              {acc.driverProfile.proposedPlateNumber}
                            </strong>
                          </p>
                        )}
                        {acc.driverProfile.notes && (
                          <p className="rounded-lg bg-white px-2.5 py-1.5 text-[11.5px] text-slate-600 ring-1 ring-slate-200/70">
                            Ghi chú TX: {acc.driverProfile.notes}
                          </p>
                        )}
                      </div>

                      {/* Admin phân công xe buýt khi duyệt Tài xế */}
                      <div className="space-y-2.5 text-xs lg:col-span-6">
                        <p className="flex items-center gap-1.5 font-extrabold text-slate-800">
                          <Bus className="h-4 w-4 text-amber-600" />
                          <span>Phân công Xe buýt vận hành</span>
                        </p>

                        {acc.status === 'pending' ? (
                          <div className="space-y-2">
                            {(() => {
                              const willCreateNew =
                                createNewBusFlags[acc.id] !== undefined
                                  ? Boolean(createNewBusFlags[acc.id])
                                  : Boolean(
                                      acc.driverProfile?.proposedPlateNumber
                                    );
                              return (
                                <>
                                  <select
                                    disabled={willCreateNew}
                                    value={chosenBusId}
                                    onChange={(e) =>
                                      setBusAssignments((p) => ({
                                        ...p,
                                        [acc.id]: e.target.value,
                                      }))
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 disabled:opacity-50"
                                  >
                                    {snapshot.buses.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.plateNumber} — {b.name} (Hiện tại: TX.{' '}
                                        {b.driverName})
                                      </option>
                                    ))}
                                  </select>

                                  {acc.driverProfile?.proposedPlateNumber && (
                                    <label className="flex items-center gap-2 text-[11.5px] font-semibold text-slate-700">
                                      <input
                                        type="checkbox"
                                        checked={willCreateNew}
                                        onChange={(e) =>
                                          setCreateNewBusFlags((p) => ({
                                            ...p,
                                            [acc.id]: e.target.checked,
                                          }))
                                        }
                                        className="h-4 w-4 rounded border-slate-300 text-amber-500"
                                      />
                                      <span>
                                        Tạo xe buýt mới theo biển số{' '}
                                        <strong className="font-mono">
                                          {acc.driverProfile.proposedPlateNumber}
                                        </strong>{' '}
                                        (không ghi đè xe hiện có)
                                      </span>
                                    </label>
                                  )}

                                  {willCreateNew && snapshot.routes.length > 0 && (
                                    <div>
                                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                                        Tuyến đường phân công cho xe mới
                                      </label>
                                      <select
                                        value={
                                          driverRouteOverrides[acc.id] ??
                                          snapshot.routes[0]?.id ??
                                          ''
                                        }
                                        onChange={(e) =>
                                          setDriverRouteOverrides((p) => ({
                                            ...p,
                                            [acc.id]: e.target.value,
                                          }))
                                        }
                                        className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                                      >
                                        {snapshot.routes.map((r) => (
                                          <option key={r.id} value={r.id}>
                                            {r.code} — {r.name}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        ) : (
                          <p className="rounded-xl bg-white px-3 py-2 font-semibold text-slate-700 ring-1 ring-slate-200">
                            {assignedBusObj
                              ? `Xe được phân công: ${assignedBusObj.plateNumber} (${assignedBusObj.name})`
                              : 'Chưa phân công xe'}
                          </p>
                        )}
                      </div>
                    </>
                  ) : null}
                </div>

                {/* Lý do từ chối nếu có */}
                {acc.status === 'rejected' && acc.rejectionReason && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
                    <strong>Lý do từ chối:</strong> {acc.rejectionReason}
                  </div>
                )}

                {/* Nút Phê duyệt / Từ chối cho hồ sơ Pending */}
                {acc.status === 'pending' && (
                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingAccount(acc);
                        setRejectReason('');
                      }}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      <XCircle className="h-4 w-4" />
                      <span>Từ chối hồ sơ</span>
                    </button>

                    <button
                      type="button"
                      disabled={approvingId === acc.id}
                      onClick={() => void handleApprove(acc)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {approvingId === acc.id
                          ? 'Đang duyệt & đồng bộ Firebase...'
                          : isParent
                            ? 'Phê duyệt & Tạo hồ sơ Học sinh'
                            : 'Phê duyệt & Phân công xe'}
                      </span>
                    </button>
                  </div>
                )}

                {acc.status === 'approved' && acc.reviewedAt && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1 font-semibold text-emerald-700">
                      <UserCheck className="h-3.5 w-3.5" />
                      Đã duyệt bởi {acc.reviewedBy ?? 'Admin'} (
                      {formatRelativeMinutes(acc.reviewedAt)})
                    </span>
                    <span className="rounded-lg bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-800 ring-1 ring-emerald-200/70">
                      Đăng nhập: {acc.email} • SĐT: {formatPhone(acc.phone)}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal nhập lý do từ chối */}
      <Modal
        open={Boolean(rejectingAccount)}
        onClose={() => setRejectingAccount(null)}
        title="Từ chối hồ sơ đăng ký"
        subtitle={`Hồ sơ: ${rejectingAccount?.displayName ?? ''} (${rejectingAccount?.email ?? ''})`}
      >
        <form onSubmit={(e) => void handleConfirmReject(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Lý do từ chối (hiển thị rõ cho người đăng ký)
            </label>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="VD: Số GPLX chưa khớp hạng D theo quy định xe đưa đón học sinh, vui lòng liên hệ Văn phòng trường bổ sung..."
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-rose-500"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setRejectingAccount(null)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-700"
            >
              Xác nhận từ chối
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingAccount)}
        onClose={() => setDeletingAccount(null)}
        onConfirm={() => {
          if (deletingAccount) void deleteRegisteredAccount(deletingAccount.id);
        }}
        title="Xóa hồ sơ tài khoản?"
        description={`Hồ sơ của "${deletingAccount?.displayName ?? ''}" (${deletingAccount?.email ?? ''}) sẽ bị xóa khỏi danh sách đăng ký.`}
        confirmLabel="Xóa hồ sơ"
      />
    </div>
  );
}
