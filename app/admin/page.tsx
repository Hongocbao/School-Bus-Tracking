import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin/AdminDashboard';

export const metadata: Metadata = {
  title: 'Quản trị viên (Admin) — Sao Mai Bus',
  description:
    'Quản lý đội xe buýt, tuyến đường, trạm dừng, học sinh và giám sát GPS thời gian thực.',
};

export default function AdminPage() {
  return <AdminDashboard />;
}
