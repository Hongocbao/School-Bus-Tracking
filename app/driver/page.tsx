import type { Metadata } from 'next';
import { DriverApp } from '@/components/driver/DriverApp';
import { RoleGuard } from '@/components/auth/RoleGuard';

export const metadata: Metadata = {
  title: 'Tài xế (Mobile-First) — School Bus Tracking',
  description:
    'Giao diện tài xế xe buýt học sinh: phát GPS thật ngoài đường, điểm danh lên xuống xe và báo sự cố khẩn cấp.',
};

export default function DriverPage() {
  return (
    <RoleGuard allowedRole="driver">
      <DriverApp />
    </RoleGuard>
  );
}
