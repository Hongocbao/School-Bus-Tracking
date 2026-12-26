import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { SCHOOL_INFO } from '@/data/mock';
import { DEMO_ACCOUNTS } from '@/lib/authAccounts';
import { stripUndefinedDeep } from '@/lib/firebase';
import {
  AccountApprovalStatus,
  DriverRegistrationProfile,
  ParentRegistrationProfile,
  RegisteredAccount,
} from '@/types';

export const dynamic = 'force-dynamic';

const DEFAULT_RTDB_URL =
  'https://school-bus-tracking-ac347-default-rtdb.asia-southeast1.firebasedatabase.app';

async function resolveRtdbUrl(): Promise<string> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const cfUrl = (env as Record<string, unknown>)
      ?.NEXT_PUBLIC_FIREBASE_DATABASE_URL;
    if (typeof cfUrl === 'string' && cfUrl.trim().startsWith('https://')) {
      return cfUrl.trim().replace(/\/+$/, '');
    }
  } catch {
    // Môi trường Node.js cục bộ
  }
  const envUrl = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || '';
  if (envUrl.startsWith('https://')) return envUrl.replace(/\/+$/, '');
  return DEFAULT_RTDB_URL;
}

function makeUsernameFromEmail(email: string): string {
  const local = email.split('@')[0]?.toLowerCase() ?? 'user';
  return local.replace(/[^a-z0-9._-]/g, '').slice(0, 24) || 'user';
}

function normalizeVnPhoneDigits(raw: string): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function normalizeAccount(raw: RegisteredAccount): RegisteredAccount {
  return stripUndefinedDeep({
    ...raw,
    email: (raw.email ?? '').trim().toLowerCase(),
    username: (raw.username ?? '').trim() || makeUsernameFromEmail(raw.email ?? ''),
    phone: (raw.phone ?? '').replace(/\s+/g, ''),
    displayName: (raw.displayName ?? '').trim(),
    status: raw.status ?? 'pending',
    createdAt: raw.createdAt ?? new Date().toISOString(),
    reviewedAt: raw.reviewedAt ?? null,
    reviewedBy: raw.reviewedBy ?? null,
    rejectionReason: raw.rejectionReason ?? null,
  });
}

async function fetchAllAccountsFromRtdb(
  rtdbUrl: string
): Promise<RegisteredAccount[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${rtdbUrl}/userAccounts.json`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Firebase RTDB HTTP ${res.status}`);
    }
    const val = (await res.json()) as Record<string, RegisteredAccount> | null;
    if (!val || typeof val !== 'object') return [];
    return Object.values(val)
      .filter((a) => Boolean(a?.id) && Boolean(a?.email))
      .map(normalizeAccount)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  } finally {
    clearTimeout(timer);
  }
}

async function putAccountToRtdb(
  rtdbUrl: string,
  account: RegisteredAccount
): Promise<boolean> {
  const clean = normalizeAccount(account);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `${rtdbUrl}/userAccounts/${encodeURIComponent(clean.id)}.json`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(clean),
        signal: controller.signal,
      }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function deleteAccountFromRtdb(
  rtdbUrl: string,
  id: string
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `${rtdbUrl}/userAccounts/${encodeURIComponent(id)}.json`,
      {
        method: 'DELETE',
        signal: controller.signal,
      }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  try {
    const rtdbUrl = await resolveRtdbUrl();
    const accounts = await fetchAllAccountsFromRtdb(rtdbUrl);
    return NextResponse.json(
      { ok: true, accounts },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Không thể tải danh sách tài khoản từ máy chủ.' },
      { status: 502 }
    );
  }
}

type AccountActionBody =
  | {
      action: 'register';
      account: RegisteredAccount;
    }
  | {
      action: 'login';
      identifier: string;
      password: string;
    }
  | {
      action: 'approve';
      id: string;
      reviewedBy: string;
      busId?: string;
      studentIds?: string[];
      routeIdOverride?: string;
      stopIdOverride?: string;
      fallbackAccount?: RegisteredAccount;
    }
  | {
      action: 'reject';
      id: string;
      reason: string;
      reviewedBy: string;
      fallbackAccount?: RegisteredAccount;
    }
  | {
      action: 'status';
      id: string;
      status: AccountApprovalStatus;
      reviewedBy: string;
      fallbackAccount?: RegisteredAccount;
    }
  | {
      action: 'delete';
      id: string;
    };

export async function POST(req: NextRequest) {
  let body: AccountActionBody;
  try {
    body = (await req.json()) as AccountActionBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Dữ liệu yêu cầu không hợp lệ.' },
      { status: 400 }
    );
  }

  const rtdbUrl = await resolveRtdbUrl();

  try {
    if (body.action === 'login') {
      const cleanId = (body.identifier ?? '').trim().toLowerCase();
      const cleanDigits = normalizeVnPhoneDigits(cleanId);
      const cleanPass = (body.password ?? '').trim();

      if (!cleanId || !cleanPass) {
        return NextResponse.json(
          { ok: false, matched: false, error: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const accounts = await fetchAllAccountsFromRtdb(rtdbUrl);
      const found = accounts.find((a) => {
        if (a.email.toLowerCase() === cleanId) return true;
        if (a.username.toLowerCase() === cleanId) return true;
        const accDigits = normalizeVnPhoneDigits(a.phone);
        if (
          !cleanId.includes('@') &&
          cleanDigits.length >= 8 &&
          accDigits.length >= 8 &&
          accDigits === cleanDigits
        ) {
          return true;
        }
        return false;
      });

      if (!found) {
        return NextResponse.json(
          { ok: true, matched: false },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if ((found.password ?? '').trim() !== cleanPass) {
        return NextResponse.json(
          {
            ok: true,
            matched: true,
            error: 'Mật khẩu chưa chính xác. Vui lòng kiểm tra lại.',
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (found.status === 'pending') {
        return NextResponse.json(
          {
            ok: true,
            matched: true,
            error: `Hồ sơ "${found.displayName}" đang chờ Quản trị viên nhà trường phê duyệt. Cần hỗ trợ nhanh vui lòng gọi Hotline ${SCHOOL_INFO.hotline}.`,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (found.status === 'rejected') {
        return NextResponse.json(
          {
            ok: true,
            matched: true,
            error: `Hồ sơ đăng ký đã bị từ chối.${
              found.rejectionReason ? ` Lý do: ${found.rejectionReason}` : ''
            }`,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (found.status === 'suspended') {
        return NextResponse.json(
          {
            ok: true,
            matched: true,
            error: `Tài khoản hiện đang bị tạm khóa bởi Quản trị viên. Vui lòng liên hệ văn phòng trường (${SCHOOL_INFO.hotline}).`,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      return NextResponse.json(
        { ok: true, matched: true, account: found },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (body.action === 'register') {
      const incoming = body.account;
      if (!incoming?.id || !incoming?.email || !incoming?.password) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu thông tin bắt buộc để đăng ký.' },
          { status: 400 }
        );
      }

      const cleanEmail = incoming.email.trim().toLowerCase();
      const existingAll = await fetchAllAccountsFromRtdb(rtdbUrl);
      const existsInDemo = DEMO_ACCOUNTS.some(
        (a) => a.email.toLowerCase() === cleanEmail
      );
      const existsInRemote = existingAll.some(
        (a) => a.email.toLowerCase() === cleanEmail
      );
      if (existsInDemo || existsInRemote) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Email này đã được đăng ký trong hệ thống. Vui lòng dùng email khác hoặc đăng nhập.',
          },
          { status: 409 }
        );
      }

      const takenUsernames = new Set([
        ...DEMO_ACCOUNTS.map((a) => a.username.toLowerCase()),
        ...existingAll.map((a) => a.username.toLowerCase()),
      ]);
      const baseUsername = makeUsernameFromEmail(cleanEmail);
      let username = baseUsername;
      let suffix = 2;
      while (takenUsernames.has(username)) {
        username = `${baseUsername}${suffix}`;
        suffix += 1;
      }

      const toSave: RegisteredAccount = normalizeAccount({
        ...incoming,
        username,
        email: cleanEmail,
        password: incoming.password.trim(),
        status: 'pending',
        createdAt: incoming.createdAt || new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
        rejectionReason: null,
      });

      const saved = await putAccountToRtdb(rtdbUrl, toSave);
      if (!saved) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Không thể lưu hồ sơ đăng ký lên cơ sở dữ liệu. Vui lòng thử bấm Gửi lại.',
          },
          { status: 502 }
        );
      }

      return NextResponse.json(
        { ok: true, account: toSave },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (body.action === 'approve') {
      const existingAll = await fetchAllAccountsFromRtdb(rtdbUrl);
      const existing =
        existingAll.find((a) => a.id === body.id) ?? body.fallbackAccount;
      if (!existing) {
        return NextResponse.json(
          { ok: false, error: 'Không tìm thấy hồ sơ đăng ký cần phê duyệt.' },
          { status: 404 }
        );
      }

      const nextBusId = body.busId ?? existing.busId;
      const nextStudentIds = body.studentIds ?? existing.studentIds;
      const nextParentProfile: ParentRegistrationProfile | undefined =
        existing.parentProfile
          ? {
              ...existing.parentProfile,
              preferredRouteId:
                body.routeIdOverride ?? existing.parentProfile.preferredRouteId,
              preferredStopId:
                body.stopIdOverride ?? existing.parentProfile.preferredStopId,
            }
          : undefined;
      const nextDriverProfile: DriverRegistrationProfile | undefined =
        existing.driverProfile;

      const updated: RegisteredAccount = normalizeAccount({
        ...existing,
        status: 'approved',
        reviewedAt: new Date().toISOString(),
        reviewedBy: body.reviewedBy || 'Quản trị viên Hệ thống',
        rejectionReason: null,
        ...(nextBusId ? { busId: nextBusId } : {}),
        ...(nextStudentIds && nextStudentIds.length > 0
          ? { studentIds: nextStudentIds }
          : {}),
        ...(nextParentProfile ? { parentProfile: nextParentProfile } : {}),
        ...(nextDriverProfile ? { driverProfile: nextDriverProfile } : {}),
      });

      const saved = await putAccountToRtdb(rtdbUrl, updated);
      if (!saved) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Không thể đồng bộ trạng thái phê duyệt lên máy chủ Firebase. Vui lòng thử lại.',
          },
          { status: 502 }
        );
      }

      return NextResponse.json(
        { ok: true, account: updated },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (body.action === 'reject') {
      const existingAll = await fetchAllAccountsFromRtdb(rtdbUrl);
      const existing =
        existingAll.find((a) => a.id === body.id) ?? body.fallbackAccount;
      if (!existing) {
        return NextResponse.json(
          { ok: false, error: 'Không tìm thấy hồ sơ.' },
          { status: 404 }
        );
      }

      const updated = normalizeAccount({
        ...existing,
        status: 'rejected',
        reviewedAt: new Date().toISOString(),
        reviewedBy: body.reviewedBy || 'Quản trị viên Hệ thống',
        rejectionReason:
          body.reason?.trim() || 'Hồ sơ chưa đáp ứng đầy đủ yêu cầu xác minh.',
      });

      const saved = await putAccountToRtdb(rtdbUrl, updated);
      if (!saved) {
        return NextResponse.json(
          { ok: false, error: 'Không thể lưu trạng thái từ chối lên Firebase.' },
          { status: 502 }
        );
      }
      return NextResponse.json(
        { ok: true, account: updated },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (body.action === 'status') {
      const existingAll = await fetchAllAccountsFromRtdb(rtdbUrl);
      const existing =
        existingAll.find((a) => a.id === body.id) ?? body.fallbackAccount;
      if (!existing) {
        return NextResponse.json(
          { ok: false, error: 'Không tìm thấy tài khoản.' },
          { status: 404 }
        );
      }

      const updated = normalizeAccount({
        ...existing,
        status: body.status,
        reviewedAt: new Date().toISOString(),
        reviewedBy: body.reviewedBy || 'Quản trị viên Hệ thống',
      });

      const saved = await putAccountToRtdb(rtdbUrl, updated);
      if (!saved) {
        return NextResponse.json(
          { ok: false, error: 'Không thể cập nhật trạng thái tài khoản.' },
          { status: 502 }
        );
      }
      return NextResponse.json(
        { ok: true, account: updated },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (body.action === 'delete') {
      await deleteAccountFromRtdb(rtdbUrl, body.id);
      return NextResponse.json(
        { ok: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { ok: false, error: 'Hành động không được hỗ trợ.' },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Lỗi máy chủ khi đồng bộ tài khoản.' },
      { status: 502 }
    );
  }
}
