import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { stripUndefinedDeep } from '@/lib/firebase';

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
    // Node local
  }
  const envUrl = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL?.trim() || '';
  if (envUrl.startsWith('https://')) return envUrl.replace(/\/+$/, '');
  return DEFAULT_RTDB_URL;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

export async function GET() {
  const rtdbUrl = await resolveRtdbUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${rtdbUrl}/appState/snapshot.json`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Không đọc được snapshot từ Firebase.' },
        { status: 502 }
      );
    }
    const snapshot = await res.json();
    return NextResponse.json(
      { ok: true, snapshot },
      { headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout kết nối Firebase RTDB.' },
      { status: 504 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function PUT(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'JSON không hợp lệ.' },
      { status: 400 }
    );
  }

  const rtdbUrl = await resolveRtdbUrl();
  const clean = stripUndefinedDeep(payload);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${rtdbUrl}/appState/snapshot.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(clean),
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Firebase từ chối lưu snapshot.' },
        { status: 502 }
      );
    }
    return NextResponse.json(
      { ok: true },
      { headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout lưu snapshot.' },
      { status: 504 }
    );
  } finally {
    clearTimeout(timer);
  }
}
