'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  authenticateDemoAccount,
  AuthSession,
  findDemoAccountByRole,
  getRoleHomePath,
  ROLE_META,
} from '@/lib/authAccounts';
import { UserRole } from '@/types';
import { useTracking } from '@/hooks/useTracking';

const AUTH_STORAGE_KEY = 'saomai_bus_auth_session_v1';

interface AuthContextValue {
  session: AuthSession | null;
  authReady: boolean;
  loginWithCredentials: (
    identifier: string,
    password: string
  ) => { ok: boolean; error?: string; session?: AuthSession };
  quickLogin: (role: UserRole) => AuthSession;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (
      parsed &&
      typeof parsed.username === 'string' &&
      (parsed.role === 'admin' ||
        parsed.role === 'driver' ||
        parsed.role === 'parent')
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { pushToast } = useTracking();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    setSession(readStoredSession());
    setAuthReady(true);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === AUTH_STORAGE_KEY) {
        setSession(readStoredSession());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const persistSession = useCallback((next: AuthSession | null) => {
    setSession(next);
    if (typeof window === 'undefined') return;
    try {
      if (next) {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
      } else {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Bỏ qua lỗi quota
    }
  }, []);

  const loginWithCredentials = useCallback(
    (identifier: string, password: string) => {
      const { account, error } = authenticateDemoAccount(identifier, password);
      if (!account || error) {
        return { ok: false, error: error ?? 'Đăng nhập không thành công.' };
      }

      const next: AuthSession = {
        username: account.username,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        busId: account.busId,
        studentId: account.studentId,
        loggedInAt: new Date().toISOString(),
      };

      persistSession(next);
      pushToast({
        type: 'success',
        title: `Chào mừng ${next.displayName}`,
        description: `Đăng nhập thành công với vai trò ${ROLE_META[next.role].label}.`,
      });
      router.replace(getRoleHomePath(next.role));
      return { ok: true, session: next };
    },
    [persistSession, pushToast, router]
  );

  const quickLogin = useCallback(
    (role: UserRole): AuthSession => {
      const account = findDemoAccountByRole(role);
      const next: AuthSession = {
        username: account.username,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        busId: account.busId,
        studentId: account.studentId,
        loggedInAt: new Date().toISOString(),
      };
      persistSession(next);
      pushToast({
        type: 'success',
        title: `Đã đăng nhập nhanh (${ROLE_META[role].label})`,
        description: `Tài khoản demo: ${account.displayName} (${account.username}).`,
      });
      router.replace(getRoleHomePath(role));
      return next;
    },
    [persistSession, pushToast, router]
  );

  const logout = useCallback(() => {
    persistSession(null);
    pushToast({
      type: 'info',
      title: 'Đã đăng xuất khỏi hệ thống',
      description: 'Bạn có thể đăng nhập lại bằng vai trò khác bất cứ lúc nào.',
    });
    router.replace('/login');
  }, [persistSession, pushToast, router]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      authReady,
      loginWithCredentials,
      quickLogin,
      logout,
    }),
    [session, authReady, loginWithCredentials, quickLogin, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được dùng bên trong AuthProvider');
  }
  return ctx;
}
