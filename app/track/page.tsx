import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { LiveTrackViewer } from '@/components/track/LiveTrackViewer';

export const metadata: Metadata = {
  title: 'Theo dõi GPS Trực Tiếp (/track) — School Bus Tracking',
  description:
    'Bản đồ Leaflet theo dõi xe buýt thời gian thực qua Firebase Realtime Database: vệt đường đi, tốc độ km/h, cảnh báo mất tín hiệu và ETA đến trạm đích.',
};

export default function TrackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center text-sm font-medium text-slate-500">
          Đang khởi tạo bản đồ theo dõi GPS trực tiếp...
        </div>
      }
    >
      <LiveTrackViewer />
    </Suspense>
  );
}
