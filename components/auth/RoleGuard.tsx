'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { getRoleHomePath, ROLE_META } from '@/lib/authAccounts';
import { UserRole } from '@/types';

interface RoleGuardProps {
  allowedRole?: UserRole;
  allowedRoles?: UserRole[];
  children: React.ReactNode;
}

export function RoleGuard({
  allowedRole,
  allowedRoles,
  children,
}: RoleGuardProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { session, authReady, isLoggingOut } = useAuth();
  const { pushToast } = useTracking();
  const notifiedRef = useRef(false);

  const rolesKey =
    allowedRoles && allowedRoles.length > 0
      ? allowedRoles.join(',')
      : allowedRole ?? 'admin,driver,parent';

  const permittedRoles = useMemo<UserRole[]>(
    () => rolesKey.split(',') as UserRole[],
    [rolesKey]
  );

  const primaryRole: UserRole = permittedRoles[0] ?? 'driver';
  const isAuthorized = Boolean(session && permittedRoles.includes(session.role));

  useEffect(() => {
    if (!authReady || isLoggingOut) return;

    if (!session) {
      if (!notifiedRef.current) {
        notifiedRef.current = true;
        pushToast({
          type: 'info',
          title: 'Yêu cầu đăng nhập',
          description:
            permittedRoles.length === 1
              ? `Vui lòng đăng nhập vai trò ${ROLE_META[primaryRole].label} để truy cập trang này.`
              : 'Vui lòng đăng nhập tài khoản để truy cập trang này.',
        });
      }
      router.replace(
        `/login?role=${primaryRole}&next=${encodeURIComponent(pathname)}`
      );
      return;
    }

    if (!permittedRoles.includes(session.role)) {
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
  }, [
    authReady,
    isLoggingOut,
    session,
    primaryRole,
    pathname,
    router,
    pushToast,
    permittedRoles,
  ]);

  if (!authReady || isLoggingOut || !isAuthorized) {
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
