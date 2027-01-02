import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { stripUndefinedDeep } from '@/lib/firebase';
import type { CustomSpeedZone, SafetyTelemetryEvent } from '@/types';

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
    // Node.js local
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
    const res = await fetch(`${rtdbUrl}/safety.json`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, error: 'Không tải được dữ liệu An toàn & Tốc độ từ Firebase.' },
        { status: 502, headers: JSON_HEADERS }
      );
    }
    const raw = (await res.json()) as {
      speedZones?: Record<string, CustomSpeedZone> | null;
      logs?: Record<string, SafetyTelemetryEvent> | null;
    } | null;

    const speedZones: CustomSpeedZone[] =
      raw?.speedZones && typeof raw.speedZones === 'object'
        ? Object.values(raw.speedZones)
            .filter((z) => Boolean(z?.id && z?.name))
            .sort(
              (a, b) =>
                new Date(b.createdAt || 0).getTime() -
                new Date(a.createdAt || 0).getTime()
            )
        : [];

    const logs: SafetyTelemetryEvent[] =
      raw?.logs && typeof raw.logs === 'object'
        ? Object.values(raw.logs)
            .filter((ev) => Boolean(ev?.id && ev?.type))
            .sort((a, b) => (b.occurredAt ?? 0) - (a.occurredAt ?? 0))
            .slice(0, 400)
        : [];

    return NextResponse.json(
      { ok: true, speedZones, logs },
      { headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout kết nối dữ liệu An toàn & Tốc độ.' },
      { status: 504, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}

type SafetyPostBody =
  | { action: 'save_zone'; zone: CustomSpeedZone }
  | { action: 'delete_zone'; id: string }
  | { action: 'log_event'; event: SafetyTelemetryEvent }
  | { action: 'delete_log'; id: string }
  | { action: 'clear_logs' };

export async function POST(req: NextRequest) {
  let body: SafetyPostBody;
  try {
    body = (await req.json()) as SafetyPostBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload JSON không hợp lệ.' },
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const rtdbUrl = await resolveRtdbUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    if (body.action === 'save_zone') {
      const z = body.zone;
      if (
        !z?.id ||
        !z?.name?.trim() ||
        !Number.isFinite(z.lat) ||
        !Number.isFinite(z.lng) ||
        z.speedLimitKmh < 10 ||
        z.speedLimitKmh > 120 ||
        z.radiusMeters < 30 ||
        z.radiusMeters > 3000
      ) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Thông số vùng tốc độ chưa hợp lệ (tốc độ 10–120 km/h, bán kính 30–3000m).',
          },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const clean = stripUndefinedDeep({
        ...z,
        name: z.name.trim(),
        lat: Number(z.lat.toFixed(6)),
        lng: Number(z.lng.toFixed(6)),
        radiusMeters: Math.round(z.radiusMeters),
        speedLimitKmh: Math.round(z.speedLimitKmh),
      });
      const res = await fetch(
        `${rtdbUrl}/safety/speedZones/${encodeURIComponent(clean.id)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(clean),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Firebase từ chối lưu vùng tốc độ.' },
          { status: 502, headers: JSON_HEADERS }
        );
      }
      return NextResponse.json({ ok: true, zone: clean }, { headers: JSON_HEADERS });
    }

    if (body.action === 'delete_zone') {
      if (!body.id) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã vùng tốc độ cần xóa.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const res = await fetch(
        `${rtdbUrl}/safety/speedZones/${encodeURIComponent(body.id)}.json`,
        { method: 'DELETE', signal: controller.signal }
      );
      return NextResponse.json({ ok: res.ok }, { headers: JSON_HEADERS });
    }

    if (body.action === 'log_event') {
      const ev = body.event;
      if (!ev?.id || !ev?.type || !ev?.busCode) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu thông tin sự kiện an toàn.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const clean = stripUndefinedDeep({
        ...ev,
        lat: Number(ev.lat.toFixed(6)),
        lng: Number(ev.lng.toFixed(6)),
        occurredAt: ev.occurredAt || Date.now(),
      });
      const res = await fetch(
        `${rtdbUrl}/safety/logs/${encodeURIComponent(clean.id)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(clean),
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: 'Không ghi được nhật ký vi phạm lên Firebase.' },
          { status: 502, headers: JSON_HEADERS }
        );
      }
      return NextResponse.json({ ok: true, event: clean }, { headers: JSON_HEADERS });
    }

    if (body.action === 'delete_log') {
      if (!body.id) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu mã bản ghi nhật ký cần xóa.' },
          { status: 400, headers: JSON_HEADERS }
        );
      }
      const res = await fetch(
        `${rtdbUrl}/safety/logs/${encodeURIComponent(body.id)}.json`,
        { method: 'DELETE', signal: controller.signal }
      );
      return NextResponse.json({ ok: res.ok }, { headers: JSON_HEADERS });
    }

    if (body.action === 'clear_logs') {
      const res = await fetch(`${rtdbUrl}/safety/logs.json`, {
        method: 'DELETE',
        signal: controller.signal,
      });
      return NextResponse.json({ ok: res.ok }, { headers: JSON_HEADERS });
    }

    return NextResponse.json(
      { ok: false, error: 'Hành động không được hỗ trợ.' },
      { status: 400, headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Timeout khi đồng bộ dữ liệu An toàn & Tốc độ.' },
      { status: 504, headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}
