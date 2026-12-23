import type { Metadata } from 'next';
import { RoutePickupFinder } from '@/components/finder/RoutePickupFinder';

export const metadata: Metadata = {
  title: 'Tìm chuyến xe đi qua gần nhà & Khung giờ đón — School Bus Tracking',
  description:
    'Kiểm tra tuyến xe buýt trường học đi ngang gần địa chỉ của bạn, tính khoảng cách đi bộ ra trạm, khung giờ xe qua và số chỗ còn trống để đăng ký lên xe.',
};

export default function FindRoutePage() {
  return <RoutePickupFinder />;
}
