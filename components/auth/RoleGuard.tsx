'use client';

import React, { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { getRoleHomePath, ROLE_META } from '@/lib/authAccounts';
import { UserRole } from '@/types';

interface RoleGuardProps {
  allowedRole: UserRole;
  children: React.ReactNode;
}

export function RoleGuard({ allowedRole, children }: RoleGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { session, authReady, isLoggingOut } = useAuth();
  const { pushToast } = useTracking();
  const notifiedRef = useRef(false);

  useEffect(() => {
    if (!authReady || isLoggingOut) return;

    if (!session) {
      if (!notifiedRef.current) {
        notifiedRef.current = true;
        pushToast({
          type: 'info',
          title: 'Yêu cầu đăng nhập',
          description: `Vui lòng đăng nhập vai trò ${ROLE_META[allowedRole].label} để truy cập trang này.`,
        });
      }
      router.replace(
        `/login?role=${allowedRole}&next=${encodeURIComponent(pathname)}`
      );
      return;
    }

    if (session.role !== allowedRole) {
      if (!notifiedRef.current) {
        notifiedRef.current = true;
        pushToast({
          type: 'warning',
          title: 'Không đúng vai trò truy cập',
          description: `Bạn đang đăng nhập là ${ROLE_META[session.role].label}. Hệ thống tự chuyển về trang của bạn.`,
        });
      }
      router.replace(getRoleHomePath(session.role));
    }
  }, [authReady, isLoggingOut, session, allowedRole, pathname, router, pushToast]);

  if (!authReady || isLoggingOut || !session || session.role !== allowedRole) {
    return (
      <div className="flex min-h-[65vh] flex-col items-center justify-center gap-3 px-4 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 shadow-sm">
          <ShieldCheck className="h-6 w-6 animate-pulse" />
        </div>
        <p className="text-sm font-bold text-slate-800">
          {!authReady
            ? 'Đang xác thực phiên đăng nhập...'
            : isLoggingOut
              ? 'Đang đăng xuất an toàn...'
              : !session
                ? 'Đang chuyển về cổng đăng nhập...'
                : 'Đang chuyển về đúng trang vai trò của bạn...'}
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
