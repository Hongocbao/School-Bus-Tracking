import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  AttendanceStatus,
  BusStatus,
  IncidentSeverity,
  IncidentType,
  TripStatus,
} from '@/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function generateId(prefix: string): string {
  const random = Math.random().toString(36).substring(2, 7);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  return date.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  });
}

export function formatRelativeMinutes(iso: string | null | undefined): string {
  if (!iso) return 'Chưa cập nhật';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 60_000) return 'Vừa xong';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return formatDateTime(iso);
}

export function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length >= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function formatPhone(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length === 10) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return phone;
}

export function toTelHref(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  return `tel:${digits || phone.replace(/\s+/g, '')}`;
}

export function toSmsHref(phone: string, body?: string): string {
  const digits = normalizePhoneDigits(phone);
  if (!body) return `sms:${digits}`;
  return `sms:${digits}?body=${encodeURIComponent(body)}`;
}

export function toZaloHref(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  return `https://zalo.me/${digits}`;
}

export const BUS_STATUS_META: Record<
  BusStatus,
  { label: string; bg: string; text: string; dot: string; border: string }
> = {
  running: {
    label: 'Đang chạy',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    dot: 'bg-emerald-500',
    border: 'border-emerald-200',
  },
  idle: {
    label: 'Chờ khởi hành',
    bg: 'bg-slate-100',
    text: 'text-slate-700',
    dot: 'bg-slate-400',
    border: 'border-slate-200',
  },
  delayed: {
    label: 'Chậm lịch trình',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    dot: 'bg-amber-500',
    border: 'border-amber-200',
  },
  maintenance: {
    label: 'Bảo trì',
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    dot: 'bg-rose-500',
    border: 'border-rose-200',
  },
};

export const TRIP_STATUS_META: Record<
  TripStatus,
  { label: string; bg: string; text: string; border: string }
> = {
  not_started: {
    label: 'Chưa bắt đầu',
    bg: 'bg-slate-100',
    text: 'text-slate-700',
    border: 'border-slate-200',
  },
  in_progress: {
    label: 'Đang thực hiện chuyến',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
  },
  completed: {
    label: 'Đã hoàn thành chuyến',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
  },
};

export const ATTENDANCE_STATUS_META: Record<
  AttendanceStatus,
  { label: string; shortLabel: string; bg: string; text: string; border: string }
> = {
  waiting: {
    label: 'Chờ đón tại trạm',
    shortLabel: 'Chờ đón',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    border: 'border-amber-200',
  },
  boarded: {
    label: 'Đã lên xe buýt',
    shortLabel: 'Đã lên xe',
    bg: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-200',
  },
  dropped_off: {
    label: 'Đã xuống xe an toàn',
    shortLabel: 'Đã xuống xe',
    bg: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-200',
  },
  absent: {
    label: 'Nghỉ học / Vắng mặt',
    shortLabel: 'Vắng mặt',
    bg: 'bg-slate-100',
    text: 'text-slate-600',
    border: 'border-slate-200',
  },
};

export const INCIDENT_TYPE_META: Record<IncidentType, { label: string }> = {
  traffic_jam: { label: 'Kẹt xe / Ùn tắc' },
  breakdown: { label: 'Sự cố kỹ thuật / Hỏng xe' },
  weather: { label: 'Thời tiết xấu' },
  medical: { label: 'Y tế / Sức khỏe học sinh' },
  off_route: { label: 'Xe lệch tuyến quy định' },
  signal_lost: { label: 'Mất kết nối GPS' },
  overspeed: { label: 'Vượt tốc độ cho phép' },
  unexpected_stop: { label: 'Xe dừng bất chợt giữa đường' },
  other: { label: 'Sự cố khác' },
};

export const INCIDENT_SEVERITY_META: Record<
  IncidentSeverity,
  { label: string; bg: string; text: string; border: string }
> = {
  low: {
    label: 'Mức độ thấp',
    bg: 'bg-sky-50',
    text: 'text-sky-700',
    border: 'border-sky-200',
  },
  medium: {
    label: 'Cần lưu ý',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    border: 'border-amber-200',
  },
  critical: {
    label: 'Khẩn cấp',
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    border: 'border-rose-200',
  },
};
