import type { Metadata } from 'next';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { TripHistoryReplay } from '@/components/history/TripHistoryReplay';

export const metadata: Metadata = {
  title: 'Lịch sử hành trình & Phát lại — School Bus Tracking',
  description:
    'Xem lại tuyến đường xe buýt học sinh đã chạy, thống kê tốc độ đo thực tế và phát lại hành trình trên bản đồ OpenStreetMap.',
};

export default function HistoryPage() {
  return (
    <RoleGuard allowedRoles={['admin', 'driver', 'parent']}>
      <TripHistoryReplay />
    </RoleGuard>
  );
}
