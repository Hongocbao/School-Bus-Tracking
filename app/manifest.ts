import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Sao Mai Bus — Hệ thống Giám sát Xe Buýt Học Sinh',
    short_name: 'Sao Mai Bus',
    description:
      'Ứng dụng giám sát xe buýt đưa đón học sinh theo thời gian thực dành cho Quản trị viên, Tài xế và Phụ huynh.',
    start_url: '/',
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
        name: 'Quản trị viên (Admin)',
        short_name: 'Admin',
        url: '/admin',
        description: 'Giám sát tất cả xe buýt và quản lý tuyến đường',
      },
      {
        name: 'Tài xế (Mobile)',
        short_name: 'Tài xế',
        url: '/driver',
        description: 'Bắt đầu chuyến xe, điểm danh và báo sự cố',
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
