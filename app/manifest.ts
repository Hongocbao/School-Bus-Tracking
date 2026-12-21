import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Sao Mai Bus — Hệ thống Giám sát Xe Buýt Học Sinh',
    short_name: 'Sao Mai Bus',
    description:
      'Ứng dụng giám sát xe buýt đưa đón học sinh theo thời gian thực dành cho Quản trị viên, Tài xế và Phụ huynh.',
    start_url: '/login',
    scope: '/',
    display: 'standalone',
    background_color: '#F8FAFC',
    theme_color: '#0F172A',
    orientation: 'portrait-primary',
    lang: 'vi',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
    shortcuts: [
      {
        name: 'Đăng nhập hệ thống',
        short_name: 'Đăng nhập',
        url: '/login',
        description: 'Cổng đăng nhập Tài xế, Phụ huynh và Quản trị viên',
      },
      {
        name: 'Theo dõi GPS Trực Tiếp',
        short_name: 'Live GPS',
        url: '/track?bus=BUS-01',
        description: 'Xem vị trí xe, vệt đường đi và ETA theo thời gian thực',
      },
      {
        name: 'Tài xế (Mobile)',
        short_name: 'Tài xế',
        url: '/driver',
        description: 'Phát GPS ngoài đường, điểm danh và báo sự cố',
      },
      {
        name: 'Phụ huynh',
        short_name: 'Phụ huynh',
        url: '/parent',
        description: 'Theo dõi vị trí xe và trạng thái điểm danh của con',
      },
    ],
  };
}
