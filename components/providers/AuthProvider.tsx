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
import { accountService, trackingStore } from '@/services';
import { UserRole } from '@/types';
import { useTracking } from '@/hooks/useTracking';

const AUTH_STORAGE_KEY = 'school_bus_auth_session_v1';

interface AuthContextValue {
  session: AuthSession | null;
  authReady: boolean;
  isLoggingOut: boolean;
  loginWithCredentials: (
    identifier: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; session?: AuthSession }>;
  quickLogin: (role: UserRole) => AuthSession;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeSession(raw: AuthSession & { studentId?: string }): AuthSession {
  // Chỉ dùng thông tin dự phòng demo nếu phiên thật sự thuộc tài khoản demo
  // (tuyệt đối KHÔNG gán nhầm học sinh demo cho phụ huynh đăng ký thật!)
  const demoFallback = findDemoAccountByRole(raw.role);
  const isDemoUser =
    raw.username === demoFallback.username ||
    raw.email?.toLowerCase() === demoFallback.email.toLowerCase();

  const studentIds =
    Array.isArray(raw.studentIds) && raw.studentIds.length > 0
      ? raw.studentIds
      : raw.studentId
        ? [raw.studentId]
        : raw.role === 'parent' && isDemoUser
          ? demoFallback.studentIds
          : undefined;

  return {
    username: raw.username,
    email: raw.email,
    displayName: raw.displayName,
    role: raw.role,
    busId:
      raw.busId ?? (raw.role === 'driver' && isDemoUser ? demoFallback.busId : undefined),
    studentIds,
    parentPhone:
      raw.parentPhone ??
      (raw.role === 'parent' && isDemoUser ? demoFallback.parentPhone : undefined),
    loggedInAt: raw.loggedInAt,
  };
}

function readStoredSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession & { studentId?: string };
    if (
      parsed &&
      typeof parsed.username === 'string' &&
      (parsed.role === 'admin' ||
        parsed.role === 'driver' ||
        parsed.role === 'parent')
    ) {
      return normalizeSession(parsed);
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
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    setSession(readStoredSession());
    setAuthReady(true);

    // Chủ động kéo danh sách tài khoản mới nhất từ Firebase ngay khi mở ứng dụng
    void accountService.syncFromFirebaseOnce();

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
    async (identifier: string, password: string) => {
      // 1. Kiểm tra tài khoản đăng ký (Phụ huynh / Tài xế) đồng bộ trực tiếp trạng thái duyệt từ Firebase RTDB
      const regResult = await accountService.authenticateRegisteredAccountAsync(
        identifier,
        password
      );
      if (regResult.matched) {
        if (!regResult.account || regResult.error) {
          return {
            ok: false,
            error: regResult.error ?? 'Đăng nhập không thành công.',
          };
        }
        const reg = regResult.account;
        // Kéo ngay snapshot mới nhất từ /api/snapshot để Xe buýt / Học sinh vừa được Admin tạo khi duyệt hiện ngay lập tức
        await trackingStore.syncFromServerSnapshot();
        const next: AuthSession = {
          username: reg.username,
          email: reg.email,
          displayName: reg.displayName,
          role: reg.role,
          busId: reg.busId,
          studentIds: reg.studentIds,
          parentPhone: reg.phone,
          loggedInAt: new Date().toISOString(),
        };

        setIsLoggingOut(false);
        persistSession(next);
        pushToast({
          type: 'success',
          title: `Chào mừng ${next.displayName}`,
          description: `Đăng nhập thành công với vai trò ${ROLE_META[next.role].label}.`,
        });
        router.replace(getRoleHomePath(next.role));
        return { ok: true, session: next };
      }

      // 2. Kiểm tra tài khoản Demo có sẵn (admin, driver01, parent01)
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
        studentIds: account.studentIds,
        parentPhone: account.parentPhone,
        loggedInAt: new Date().toISOString(),
      };

      setIsLoggingOut(false);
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
        studentIds: account.studentIds,
        parentPhone: account.parentPhone,
        loggedInAt: new Date().toISOString(),
      };
      setIsLoggingOut(false);
      persistSession(next);
      pushToast({
        type: 'success',
        title: `Đã đăng nhập nhanh (${ROLE_META[role].label})`,
        description: `Tài khoản demo: ${account.displayName} (${account.email}).`,
      });
      router.replace(getRoleHomePath(role));
      return next;
    },
    [persistSession, pushToast, router]
  );

  const logout = useCallback(() => {
    setIsLoggingOut(true);
    persistSession(null);
    pushToast({
      type: 'info',
      title: 'Đã đăng xuất khỏi hệ thống',
      description: 'Bạn có thể đăng nhập lại bằng vai trò khác bất cứ lúc nào.',
    });
    router.replace('/login');
    setTimeout(() => setIsLoggingOut(false), 600);
  }, [persistSession, pushToast, router]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      authReady,
      isLoggingOut,
      loginWithCredentials,
      quickLogin,
      logout,
    }),
    [session, authReady, isLoggingOut, loginWithCredentials, quickLogin, logout]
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
