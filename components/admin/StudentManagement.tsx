'use client';

import React, { useMemo, useState } from 'react';
import {
  Edit2,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { AttendanceStatus, Student, StudentFormInput } from '@/types';
import {
  ATTENDANCE_STATUS_META,
  cn,
  formatPhone,
  formatTime,
} from '@/lib/utils';
import { extractFieldErrors, studentFormSchema } from '@/lib/validators';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { QuickCallButton } from '@/components/call/QuickCallButton';

export function StudentManagement() {
  const {
    snapshot,
    createStudent,
    updateStudent,
    deleteStudent,
    pushToast,
  } = useTracking();

  const [search, setSearch] = useState('');
  const [routeFilter, setRouteFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [deletingStudent, setDeletingStudent] = useState<Student | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const defaultRouteId = snapshot.routes[0]?.id ?? '';
  const defaultStopId =
    snapshot.stops.find((s) => s.routeId === defaultRouteId && !s.isSchool)
      ?.id ??
    snapshot.stops[0]?.id ??
    '';

  const [form, setForm] = useState<StudentFormInput>({
    studentCode: '',
    fullName: '',
    grade: '',
    parentName: '',
    parentPhone: '',
    routeId: defaultRouteId,
    stopId: defaultStopId,
    attendanceStatus: 'waiting',
    notes: '',
  });

  const stopsForFormRoute = useMemo(
    () =>
      snapshot.stops
        .filter((s) => s.routeId === form.routeId && !s.isSchool)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [snapshot.stops, form.routeId]
  );

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.students.filter((stu) => {
      if (routeFilter !== 'all' && stu.routeId !== routeFilter) return false;
      if (statusFilter !== 'all' && stu.attendanceStatus !== statusFilter)
        return false;
      if (!q) return true;
      return (
        stu.fullName.toLowerCase().includes(q) ||
        stu.studentCode.toLowerCase().includes(q) ||
        stu.grade.toLowerCase().includes(q) ||
        stu.parentName.toLowerCase().includes(q) ||
        stu.parentPhone.includes(q)
      );
    });
  }, [snapshot.students, search, routeFilter, statusFilter]);

  const openCreateModal = () => {
    const nextNum = String(snapshot.students.length + 1).padStart(3, '0');
    const rId = snapshot.routes[0]?.id ?? '';
    const firstStop = snapshot.stops.find(
      (s) => s.routeId === rId && !s.isSchool
    );
    setEditingStudent(null);
    setForm({
      studentCode: `HS2026-${nextNum}`,
      fullName: '',
      grade: 'Lớp 3A1',
      parentName: '',
      parentPhone: '',
      routeId: rId,
      stopId: firstStop?.id ?? '',
      attendanceStatus: 'waiting',
      notes: '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const openEditModal = (student: Student) => {
    setEditingStudent(student);
    setForm({
      studentCode: student.studentCode,
      fullName: student.fullName,
      grade: student.grade,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      routeId: student.routeId,
      stopId: student.stopId,
      attendanceStatus: student.attendanceStatus,
      notes: student.notes ?? '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = studentFormSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Hồ sơ học sinh chưa hợp lệ',
        description: 'Vui lòng kiểm tra lại các trường bị lỗi.',
      });
      return;
    }

    const codeUpper = parsed.data.studentCode.toUpperCase();
    const dup = snapshot.students.find(
      (s) =>
        s.studentCode.toUpperCase() === codeUpper &&
        s.id !== editingStudent?.id
    );
    if (dup) {
      setErrors({ studentCode: 'Mã học sinh này đã tồn tại' });
      return;
    }

    if (editingStudent) {
      await updateStudent(editingStudent.id, parsed.data);
    } else {
      await createStudent(parsed.data);
    }
    setModalOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Quản lý học sinh ({snapshot.students.length})
          </h2>
          <p className="text-sm text-slate-500">
            Phân bổ tuyến xe, điểm đón trả và theo dõi tình trạng điểm danh trong ngày.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4 text-amber-400" />
          <span>Thêm học sinh</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-12">
        <div className="relative md:col-span-6">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên học sinh, mã HS, lớp, tên phụ huynh, SĐT..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pr-4 pl-10 text-sm outline-none focus:border-amber-500 focus:bg-white focus:ring-2 focus:ring-amber-200"
          />
        </div>
        <select
          value={routeFilter}
          onChange={(e) => setRouteFilter(e.target.value)}
          aria-label="Lọc theo tuyến xe"
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 outline-none focus:border-amber-500 md:col-span-3"
        >
          <option value="all">Tất cả tuyến xe</option>
          {snapshot.routes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.code} — {r.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Lọc theo trạng thái điểm danh"
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 outline-none focus:border-amber-500 md:col-span-3"
        >
          <option value="all">Tất cả điểm danh</option>
          <option value="waiting">Chờ đón</option>
          <option value="boarded">Đã lên xe</option>
          <option value="dropped_off">Đã xuống xe</option>
          <option value="absent">Vắng mặt</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-bold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Học sinh</th>
                <th className="px-5 py-3.5">Phụ huynh liên hệ</th>
                <th className="px-5 py-3.5">Tuyến & Trạm đón</th>
                <th className="px-5 py-3.5">Điểm danh hôm nay</th>
                <th className="px-5 py-3.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.map((stu) => {
                const route = snapshot.routes.find((r) => r.id === stu.routeId);
                const stop = snapshot.stops.find((s) => s.id === stu.stopId);
                const att = ATTENDANCE_STATUS_META[stu.attendanceStatus];

                return (
                  <tr key={stu.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-amber-400">
                          {stu.fullName.split(' ').slice(-1)[0]?.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <div className="font-bold text-slate-900">
                            {stu.fullName}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-semibold text-slate-600">
                              {stu.studentCode}
                            </span>
                            <span>•</span>
                            <span>{stu.grade}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold text-slate-800">
                        {stu.parentName}
                      </div>
                      <QuickCallButton
                        target={{
                          name: `PH. ${stu.parentName}`,
                          phone: stu.parentPhone,
                          roleLabel: `Phụ huynh bé ${stu.fullName} (${stu.grade})`,
                          calleeRole: 'parent',
                        }}
                        variant="inline"
                        className="mt-0.5"
                      />
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: route?.color ?? '#64748B' }}
                        />
                        <span>{route?.code ?? '--'}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                        <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                        <span>{stop?.name ?? 'Chưa chọn trạm'}</span>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
                          att.bg,
                          att.text,
                          att.border
                        )}
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        {att.shortLabel}
                      </span>
                      {stu.boardedAt && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Lên xe: {formatTime(stu.boardedAt)}
                          {stu.droppedOffAt
                            ? ` • Xuống: ${formatTime(stu.droppedOffAt)}`
                            : ''}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(stu)}
                          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Chỉnh sửa học sinh"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingStudent(stu)}
                          className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
                          title="Xóa học sinh"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredStudents.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-12 text-center text-sm text-slate-500"
                  >
                    Không có học sinh nào khớp với bộ lọc hiện tại.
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
        title={
          editingStudent ? 'Cập nhật hồ sơ học sinh' : 'Thêm học sinh mới'
        }
        subtitle="Phân công tuyến xe và điểm đón phù hợp để phụ huynh theo dõi."
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Mã học sinh <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.studentCode}
                onChange={(e) => {
                  setForm({ ...form, studentCode: e.target.value });
                  setErrors((p) => ({ ...p, studentCode: '' }));
                }}
                placeholder="HS2026-013"
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm uppercase outline-none focus:border-amber-500"
              />
              {errors.studentCode && (
                <p className="mt-1 text-xs text-rose-600">
                  {errors.studentCode}
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Họ và tên học sinh <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) => {
                  setForm({ ...form, fullName: e.target.value });
                  setErrors((p) => ({ ...p, fullName: '' }));
                }}
                placeholder="VD: Nguyễn Minh Khôi"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {errors.fullName && (
                <p className="mt-1 text-xs text-rose-600">{errors.fullName}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Lớp học <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.grade}
                onChange={(e) => {
                  setForm({ ...form, grade: e.target.value });
                  setErrors((p) => ({ ...p, grade: '' }));
                }}
                placeholder="VD: Lớp 3A1"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {errors.grade && (
                <p className="mt-1 text-xs text-rose-600">{errors.grade}</p>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Họ tên phụ huynh <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.parentName}
                onChange={(e) => {
                  setForm({ ...form, parentName: e.target.value });
                  setErrors((p) => ({ ...p, parentName: '' }));
                }}
                placeholder="VD: Nguyễn Văn An"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {errors.parentName && (
                <p className="mt-1 text-xs text-rose-600">
                  {errors.parentName}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                SĐT phụ huynh <span className="text-rose-500">*</span>
              </label>
              <input
                type="tel"
                value={form.parentPhone}
                onChange={(e) => {
                  setForm({ ...form, parentPhone: e.target.value });
                  setErrors((p) => ({ ...p, parentPhone: '' }));
                }}
                placeholder="0909123456"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {errors.parentPhone && (
                <p className="mt-1 text-xs text-rose-600">
                  {errors.parentPhone}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tuyến xe buýt <span className="text-rose-500">*</span>
              </label>
              <select
                value={form.routeId}
                onChange={(e) => {
                  const nextRouteId = e.target.value;
                  const firstStop = snapshot.stops.find(
                    (s) => s.routeId === nextRouteId && !s.isSchool
                  );
                  setForm({
                    ...form,
                    routeId: nextRouteId,
                    stopId: firstStop?.id ?? '',
                  });
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              >
                {snapshot.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Trạm đón cố định <span className="text-rose-500">*</span>
              </label>
              <select
                value={form.stopId}
                onChange={(e) => {
                  setForm({ ...form, stopId: e.target.value });
                  setErrors((p) => ({ ...p, stopId: '' }));
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              >
                <option value="">-- Chọn trạm đón --</option>
                {stopsForFormRoute.map((s) => (
                  <option key={s.id} value={s.id}>
                    Trạm {s.orderIndex}: {s.name} ({s.scheduledTime})
                  </option>
                ))}
              </select>
              {errors.stopId && (
                <p className="mt-1 text-xs text-rose-600">{errors.stopId}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Trạng thái điểm danh
              </label>
              <select
                value={form.attendanceStatus}
                onChange={(e) =>
                  setForm({
                    ...form,
                    attendanceStatus: e.target.value as AttendanceStatus,
                  })
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              >
                <option value="waiting">Chờ đón</option>
                <option value="boarded">Đã lên xe</option>
                <option value="dropped_off">Đã xuống xe</option>
                <option value="absent">Vắng mặt</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Ghi chú đặc biệt
              </label>
              <input
                type="text"
                value={form.notes ?? ''}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="VD: Dễ say xe, dị ứng..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
            >
              {editingStudent ? 'Lưu thay đổi' : 'Thêm học sinh'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingStudent)}
        onClose={() => setDeletingStudent(null)}
        onConfirm={() => {
          if (deletingStudent) void deleteStudent(deletingStudent.id);
        }}
        title="Xóa hồ sơ học sinh?"
        description={`Bạn có chắc muốn xóa học sinh ${deletingStudent?.fullName ?? ''} (${deletingStudent?.grade ?? ''}) khỏi danh sách đưa đón?`}
        confirmLabel="Xóa học sinh"
      />
    </div>
  );
}
