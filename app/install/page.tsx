import type { Metadata } from 'next';
import { InstallAppHub } from '@/components/pwa/InstallAppHub';

export const metadata: Metadata = {
  title: 'Tải App School Bus (Điện thoại & Máy tính) — PWA',
  description:
    'Cài đặt ứng dụng giám sát xe buýt đưa đón học sinh School Bus trực tiếp lên điện thoại iPhone, Android và máy tính Windows/macOS.',
};

export default function InstallPage() {
  return <InstallAppHub />;
}
