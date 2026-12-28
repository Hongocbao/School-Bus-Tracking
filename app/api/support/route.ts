import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { stripUndefinedDeep } from '@/lib/firebase';
import { SupportTicket } from '@/types';

export const dynamic = 'force-dynamic';

const DEFAULT_RTDB_URL =
  'https://school-bus-tracking-ac347-default-rtdb.asia-southeast1.firebasedatabase.app';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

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

function normalizeTicket(t: SupportTicket): SupportTicket {
  return {
    ...t,
    replies: Array.isArray(t.replies) ? t.replies : [],
  };
}

export async function GET() {
  const rtdbUrl = await resolveRtdbUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${rtdbUrl}/supportTickets.json`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Không tải được phiếu hỗ trợ từ Firebase RTDB.' },
        { status: 502, headers: JSON_HEADERS }
      );
    }
    const raw = (await res.json()) as Record<string, SupportTicket> | null;
    const tickets =
      raw && typeof raw === 'object'
        ? Object.values(raw)
            .filter((t) => Boolean(t?.id) && Boolean(t?.subject))
            .map(normalizeTicket)
            .sort(
              (a, b) =>
                new Date(b.updatedAt || 0).getTime() -
                new Date(a.updatedAt || 0).getTime()
            )
        : [];
    return NextResponse.json({ ok: true, tickets }, { headers: JSON_HEADERS });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout kết nối máy chủ phiếu hỗ trợ.' },
      { status: 504, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}

type SupportActionBody =
  | { action: 'save'; ticket: SupportTicket }
  | { action: 'delete'; id: string };

export async function POST(req: NextRequest) {
  let body: SupportActionBody;
  try {
    body = (await req.json()) as SupportActionBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Dữ liệu JSON không hợp lệ.' },
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const rtdbUrl = await resolveRtdbUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);

  try {
    if (body.action === 'save') {
      if (!body.ticket?.id || !body.ticket?.subject) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã phiếu hoặc tiêu đề hỗ trợ.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const clean = stripUndefinedDeep(normalizeTicket(body.ticket));
      const res = await fetch(
        `${rtdbUrl}/supportTickets/${encodeURIComponent(clean.id)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(clean),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Firebase từ chối lưu phiếu hỗ trợ.' },
          { status: 502, headers: JSON_HEADERS }
        );
      }
      return NextResponse.json(
        { ok: true, ticket: clean },
        { headers: JSON_HEADERS }
      );
    }

    if (body.action === 'delete') {
      if (!body.id) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã phiếu hỗ trợ cần xóa.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const res = await fetch(
        `${rtdbUrl}/supportTickets/${encodeURIComponent(body.id)}.json`,
        {
          method: 'DELETE',
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Không thể xóa phiếu hỗ trợ trên Firebase.' },
          { status: 502, headers: JSON_HEADERS }
        );
      }
      return NextResponse.json({ ok: true }, { headers: JSON_HEADERS });
    }

    return NextResponse.json(
      { ok: false, error: 'Hành động không hỗ trợ.' },
      { status: 400, headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Lỗi máy chủ khi đồng bộ phiếu hỗ trợ.' },
      { status: 502, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}
