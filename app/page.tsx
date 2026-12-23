import React, { Suspense } from 'react';
import { LoginPortal } from '@/components/auth/LoginPortal';

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
          Đang mở cổng School Bus Tracking...
        </div>
      }
    >
      <LoginPortal />
    </Suspense>
  );
}
