'use client';

import React, { useMemo, useState } from 'react';
import {
  Bus as BusIcon,
  Edit2,
  Phone,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { Bus, BusFormInput, BusStatus } from '@/types';
import { BUS_STATUS_META, cn, formatPhone } from '@/lib/utils';
import { busFormSchema, extractFieldErrors } from '@/lib/validators';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { QuickCallButton } from '@/components/call/QuickCallButton';

const STALE_SHIFT_MS = 45 * 60 * 1000;

function getEffectiveBusStatus(bus: Bus, simRunning: boolean): BusStatus {
  if (bus.status === 'maintenance') return 'maintenance';
  if (
    !simRunning &&
    (bus.status === 'running' || bus.status === 'delayed') &&
    bus.lastUpdatedAt
  ) {
    const ageMs = Date.now() - Date.parse(bus.lastUpdatedAt);
    if (Number.isFinite(ageMs) && ageMs > STALE_SHIFT_MS) {
      return 'idle';
    }
  }
  return bus.status;
}

const EMPTY_FORM: BusFormInput = {
  plateNumber: '',
  name: '',
  capacity: 16,
  driverName: '',
  driverPhone: '',
  routeId: null,
  status: 'idle',
};

export function BusManagement() {
  const { snapshot, simRunning, createBus, updateBus, deleteBus, pushToast } =
    useTracking();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBus, setEditingBus] = useState<Bus | null>(null);
  const [form, setForm] = useState<BusFormInput>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [deletingBus, setDeletingBus] = useState<Bus | null>(null);

  const filteredBuses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.buses.filter((bus) => {
      const effectiveStatus = getEffectiveBusStatus(bus, simRunning);
      if (statusFilter !== 'all' && effectiveStatus !== statusFilter)
        return false;
      if (!q) return true;
      return (
        bus.plateNumber.toLowerCase().includes(q) ||
        bus.name.toLowerCase().includes(q) ||
        bus.driverName.toLowerCase().includes(q) ||
        bus.driverPhone.includes(q)
      );
    });
  }, [snapshot.buses, simRunning, search, statusFilter]);

  const openCreateModal = () => {
    setEditingBus(null);
    setForm({
      ...EMPTY_FORM,
      routeId: snapshot.routes[0]?.id ?? null,
    });
    setErrors({});
    setModalOpen(true);
  };

  const openEditModal = (bus: Bus) => {
    setEditingBus(bus);
    setForm({
      plateNumber: bus.plateNumber,
      name: bus.name,
      capacity: bus.capacity,
      driverName: bus.driverName,
      driverPhone: bus.driverPhone,
      routeId: bus.routeId,
      status: getEffectiveBusStatus(bus, simRunning),
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = busFormSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Thông tin xe buýt chưa hợp lệ',
        description: 'Vui lòng kiểm tra lại các trường được đánh dấu màu đỏ.',
      });
      return;
    }

    // Kiểm tra trùng biển số
    const normalizedPlate = parsed.data.plateNumber.toUpperCase();
    const duplicate = snapshot.buses.find(
      (b) =>
        b.plateNumber.toUpperCase() === normalizedPlate &&
        b.id !== editingBus?.id
    );
    if (duplicate) {
      setErrors({ plateNumber: 'Biển số xe này đã tồn tại trong hệ thống' });
      pushToast({
        type: 'error',
        title: 'Trùng biển số xe',
        description: `Xe mang biển số ${normalizedPlate} đã có trong danh sách.`,
      });
      return;
    }

    setSubmitting(true);
    try {
      if (editingBus) {
        await updateBus(editingBus.id, parsed.data);
      } else {
        await createBus(parsed.data);
      }
      setModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Quản lý đội xe buýt ({snapshot.buses.length})
          </h2>
          <p className="text-sm text-slate-500">
            Quản lý thông tin phương tiện, tài xế phụ trách và phân công tuyến đường.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4 text-amber-400" />
          <span>Thêm xe buýt mới</span>
        </button>
      </div>

      {/* Filter bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo biển số, tên xe, tài xế hoặc số điện thoại..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-4 pl-10 text-sm text-slate-900 outline-none transition focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Lọc theo trạng thái xe"
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="running">Đang chạy</option>
          <option value="idle">Chờ khởi hành</option>
          <option value="delayed">Chậm lịch trình</option>
          <option value="maintenance">Đang bảo trì</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-bold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Biển số & Phương tiện</th>
                <th className="px-5 py-3.5">Tài xế phụ trách</th>
                <th className="px-5 py-3.5">Tuyến đường</th>
                <th className="px-5 py-3.5">Sức chứa</th>
                <th className="px-5 py-3.5">Trạng thái</th>
                <th className="px-5 py-3.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredBuses.map((bus) => {
                const route = snapshot.routes.find((r) => r.id === bus.routeId);
                const effectiveStatus = getEffectiveBusStatus(bus, simRunning);
                const statusMeta = BUS_STATUS_META[effectiveStatus];
                const studentCount = snapshot.students.filter(
                  (s) => s.routeId === bus.routeId
                ).length;

                return (
                  <tr key={bus.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                          <BusIcon className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="whitespace-nowrap font-mono text-sm font-extrabold text-slate-900">
                            {bus.plateNumber}
                          </div>
                          <div className="text-xs text-slate-500">
                            {bus.name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="whitespace-nowrap font-semibold text-slate-900">
                        {bus.driverName}
                      </div>
                      <div className="mt-0.5">
                        <QuickCallButton
                          target={{
                            name: `TX. ${bus.driverName}`,
                            phone: bus.driverPhone,
                            roleLabel: `Tài xế xe ${bus.plateNumber}`,
                            calleeRole: 'driver',
                            busId: bus.id,
                          }}
                          variant="inline"
                          className="whitespace-nowrap"
                        />
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      {route ? (
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: route.color }}
                          />
                          <div>
                            <div className="font-semibold text-slate-800">
                              {route.code} — {route.name}
                            </div>
                            <div className="text-xs text-slate-500">
                              {route.startTime} – {route.endTime}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs italic text-slate-400">
                          Chưa gắn tuyến
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                        <Users className="h-4 w-4 shrink-0 text-slate-400" />
                        <span>
                          {studentCount}/{bus.capacity} chỗ
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-bold',
                          statusMeta.bg,
                          statusMeta.text,
                          statusMeta.border
                        )}
                      >
                        <span
                          className={cn('h-1.5 w-1.5 rounded-full', statusMeta.dot)}
                        />
                        {statusMeta.label}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(bus)}
                          className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                          title="Chỉnh sửa xe buýt"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingBus(bus)}
                          className="rounded-lg border border-rose-200 p-2 text-rose-600 transition hover:bg-rose-50"
                          title="Xóa xe buýt"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredBuses.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-12 text-center text-sm text-slate-500"
                  >
                    Không tìm thấy xe buýt nào phù hợp với từ khóa tìm kiếm.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingBus ? 'Cập nhật thông tin xe buýt' : 'Thêm xe buýt mới'}
        subtitle="Vui lòng nhập đầy đủ thông tin phương tiện và tài xế phụ trách."
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Biển số xe <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.plateNumber}
                onChange={(e) => {
                  setForm({ ...form, plateNumber: e.target.value });
                  setErrors((p) => ({ ...p, plateNumber: '' }));
                }}
                placeholder="VD: 51B-248.19"
                className={cn(
                  'w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm uppercase outline-none transition',
                  errors.plateNumber
                    ? 'border-rose-400 bg-rose-50/40 focus:ring-2 focus:ring-rose-200'
                    : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-200'
                )}
              />
              {errors.plateNumber && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {errors.plateNumber}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Sức chứa (số chỗ) <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min={4}
                max={60}
                value={form.capacity}
                onChange={(e) => {
                  setForm({ ...form, capacity: Number(e.target.value) });
                  setErrors((p) => ({ ...p, capacity: '' }));
                }}
                className={cn(
                  'w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition',
                  errors.capacity
                    ? 'border-rose-400 bg-rose-50/40'
                    : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-200'
                )}
              />
              {errors.capacity && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {errors.capacity}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Tên xe / Dòng xe <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => {
                setForm({ ...form, name: e.target.value });
                setErrors((p) => ({ ...p, name: '' }));
              }}
              placeholder="VD: Xe Buýt 04 (Ford Transit)"
              className={cn(
                'w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition',
                errors.name
                  ? 'border-rose-400 bg-rose-50/40'
                  : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-200'
              )}
            />
            {errors.name && (
              <p className="mt-1 text-xs font-medium text-rose-600">
                {errors.name}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Họ tên tài xế <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.driverName}
                onChange={(e) => {
                  setForm({ ...form, driverName: e.target.value });
                  setErrors((p) => ({ ...p, driverName: '' }));
                }}
                placeholder="VD: Phạm Văn Tuấn"
                className={cn(
                  'w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition',
                  errors.driverName
                    ? 'border-rose-400 bg-rose-50/40'
                    : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-200'
                )}
              />
              {errors.driverName && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {errors.driverName}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Số điện thoại tài xế <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                value={form.driverPhone}
                onChange={(e) => {
                  setForm({ ...form, driverPhone: e.target.value });
                  setErrors((p) => ({ ...p, driverPhone: '' }));
                }}
                placeholder="VD: 0903456789"
                className={cn(
                  'w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition',
                  errors.driverPhone
                    ? 'border-rose-400 bg-rose-50/40'
                    : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-200'
                )}
              />
              {errors.driverPhone && (
                <p className="mt-1 text-xs font-medium text-rose-600">
                  {errors.driverPhone}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Phân công tuyến đường
              </label>
              <select
                value={form.routeId ?? ''}
                onChange={(e) =>
                  setForm({ ...form, routeId: e.target.value || null })
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
              >
                <option value="">-- Chưa phân tuyến --</option>
                {snapshot.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Trạng thái hoạt động
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as BusStatus })
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
              >
                <option value="idle">Chờ khởi hành</option>
                <option value="running">Đang chạy</option>
                <option value="delayed">Chậm lịch trình</option>
                <option value="maintenance">Đang bảo trì</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy bỏ
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {submitting
                ? 'Đang lưu...'
                : editingBus
                  ? 'Lưu thay đổi'
                  : 'Thêm xe buýt'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingBus)}
        onClose={() => setDeletingBus(null)}
        onConfirm={() => {
          if (deletingBus) void deleteBus(deletingBus.id);
        }}
        title="Xác nhận xóa xe buýt"
        description={`Bạn có chắc muốn xóa xe ${deletingBus?.plateNumber ?? ''} (${deletingBus?.name ?? ''}) khỏi hệ thống? Thao tác này không thể hoàn tác.`}
        confirmLabel="Xóa xe buýt"
      />
    </div>
  );
}
