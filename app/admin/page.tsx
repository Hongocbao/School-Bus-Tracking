import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin/AdminDashboard';
import { RoleGuard } from '@/components/auth/RoleGuard';

export const metadata: Metadata = {
  title: 'Quản trị viên (Admin) — School Bus Tracking',
  description:
    'Quản lý đội xe buýt, tuyến đường, trạm dừng, học sinh, mã QR chia sẻ và giám sát GPS thời gian thực.',
};

export default function AdminPage() {
  return (
    <RoleGuard allowedRole="admin">
      <AdminDashboard />
    </RoleGuard>
  );
}
