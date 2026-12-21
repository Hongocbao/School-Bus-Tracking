import type { Metadata } from 'next';
import { DriverApp } from '@/components/driver/DriverApp';

export const metadata: Metadata = {
  title: 'Tài xế (Mobile-First) — Sao Mai Bus',
  description:
    'Giao diện tài xế xe buýt học sinh: bắt đầu/kết thúc chuyến, điểm danh lên xuống xe và báo sự cố khẩn cấp.',
};

export default function DriverPage() {
  return <DriverApp />;
}
