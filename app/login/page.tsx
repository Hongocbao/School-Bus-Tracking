import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { LoginPortal } from '@/components/auth/LoginPortal';

export const metadata: Metadata = {
  title: 'Đăng nhập — School Bus Tracking',
  description:
    'Cổng đăng nhập phân quyền Tài xế, Phụ huynh và Quản trị viên hệ thống giám sát xe buýt đưa đón học sinh.',
};

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
          Đang tải cổng đăng nhập...
        </div>
      }
    >
      <LoginPortal />
    </Suspense>
  );
}
