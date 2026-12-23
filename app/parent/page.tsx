import type { Metadata } from 'next';
import { ParentApp } from '@/components/parent/ParentApp';
import { RoleGuard } from '@/components/auth/RoleGuard';

export const metadata: Metadata = {
  title: 'Phụ huynh — Theo dõi xe buýt & điểm danh của con | School Bus Tracking',
  description:
    'Theo dõi vị trí xe buýt đưa đón học sinh theo thời gian thực, ước tính ETA đến trạm đón và trạng thái điểm danh của con.',
};

export default function ParentPage() {
  return (
    <RoleGuard allowedRole="parent">
      <ParentApp />
    </RoleGuard>
  );
}
