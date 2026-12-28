import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { stripUndefinedDeep } from '@/lib/firebase';
import { CompletedTripRecord } from '@/types';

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

export async function GET() {
  const rtdbUrl = await resolveRtdbUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${rtdbUrl}/tripRecords.json`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Không tải được lịch sử chuyến từ Firebase RTDB.' },
        { status: 502, headers: JSON_HEADERS }
      );
    }
    const raw = (await res.json()) as Record<string, CompletedTripRecord> | null;
    const trips =
      raw && typeof raw === 'object'
        ? Object.values(raw)
            .filter(
              (t) =>
                Boolean(t?.id) && Array.isArray(t.path) && t.path.length >= 2
            )
            .map((t) => ({
              ...t,
              stopArrivals: Array.isArray(t.stopArrivals) ? t.stopArrivals : [],
              attendanceSummary: t.attendanceSummary ?? {
                total: 0,
                boarded: 0,
                droppedOff: 0,
                absent: 0,
              },
            }))
            .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
        : [];
    return NextResponse.json({ ok: true, trips }, { headers: JSON_HEADERS });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout kết nối máy chủ lịch sử chuyến đi.' },
      { status: 504, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}

type TripActionBody =
  | { action: 'save'; record: CompletedTripRecord }
  | { action: 'delete'; id: string };

export async function POST(req: NextRequest) {
  let body: TripActionBody;
  try {
    body = (await req.json()) as TripActionBody;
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
      if (!body.record?.id || !Array.isArray(body.record.path)) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã chuyến hoặc chuỗi tọa độ hành trình.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const clean = stripUndefinedDeep(body.record);
      const res = await fetch(
        `${rtdbUrl}/tripRecords/${encodeURIComponent(clean.id)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(clean),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Firebase từ chối lưu lịch sử chuyến đi.' },
          { status: 502, headers: JSON_HEADERS }
        );
      }
      return NextResponse.json(
        { ok: true, record: clean },
        { headers: JSON_HEADERS }
      );
    }

    if (body.action === 'delete') {
      if (!body.id) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã chuyến cần xóa.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const res = await fetch(
        `${rtdbUrl}/tripRecords/${encodeURIComponent(body.id)}.json`,
        {
          method: 'DELETE',
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Không thể xóa chuyến đi trên Firebase.' },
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
      { ok: false, error: 'Lỗi máy chủ khi đồng bộ lịch sử chuyến đi.' },
      { status: 502, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}
