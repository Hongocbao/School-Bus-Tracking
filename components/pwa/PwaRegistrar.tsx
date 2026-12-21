'use client';

import React, { useEffect } from 'react';
import { WifiOff } from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';

export function PwaRegistrar() {
  const { isOnline } = useTracking();

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      process.env.NODE_ENV === 'production'
    ) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Không làm gián đoạn nếu trình duyệt không hỗ trợ SW
      });
    } else if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      // Vẫn đăng ký ở localhost để kiểm thử PWA
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  if (isOnline) return null;

  return (
    <div className="flex items-center justify-center gap-2 bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white">
      <WifiOff className="h-3.5 w-3.5" />
      <span>
        Đang ở chế độ ngoại tuyến (Offline PWA) — Dữ liệu mới sẽ tự động đồng bộ khi có mạng.
      </span>
    </div>
  );
}
