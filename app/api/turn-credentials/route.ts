import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export const dynamic = 'force-dynamic';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const FALLBACK_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

async function resolveTurnSecrets(): Promise<{
  keyId: string;
  apiToken: string;
}> {
  let keyId = '';
  let apiToken = '';
  try {
    const { env } = await getCloudflareContext({ async: true });
    const record = env as Record<string, unknown>;
    if (typeof record?.CF_TURN_KEY_ID === 'string') {
      keyId = record.CF_TURN_KEY_ID.trim();
    }
    if (typeof record?.CF_TURN_API_TOKEN === 'string') {
      apiToken = record.CF_TURN_API_TOKEN.trim();
    }
  } catch {
    // Môi trường Node.js cục bộ
  }
  if (!keyId) keyId = process.env.CF_TURN_KEY_ID?.trim() || '';
  if (!apiToken) apiToken = process.env.CF_TURN_API_TOKEN?.trim() || '';
  return { keyId, apiToken };
}

/** Loại bỏ cổng 53 khỏi danh sách URL vì Chrome/Firefox chặn cổng 53 (ERR_UNSAFE_PORT) trong WebRTC */
function sanitizeIceServers(raw: unknown): RTCIceServer[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const cleaned: RTCIceServer[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as RTCIceServer;
    const rawUrls = Array.isArray(entry.urls)
      ? entry.urls
      : typeof entry.urls === 'string'
        ? [entry.urls]
        : [];
    const safeUrls = rawUrls.filter(
      (u) => typeof u === 'string' && !/:53(\?|$)/.test(u)
    );
    if (safeUrls.length === 0) continue;

    const normalized: RTCIceServer = { urls: safeUrls };
    if (entry.username) normalized.username = entry.username;
    if (entry.credential) normalized.credential = entry.credential;
    cleaned.push(normalized);
  }

  return cleaned;
}

export async function GET() {
  const { keyId, apiToken } = await resolveTurnSecrets();

  if (!keyId || !apiToken) {
    return NextResponse.json(
      {
        ok: true,
        provider: 'stun-fallback',
        hasTurnRelay: false,
        iceServers: FALLBACK_STUN_SERVERS,
      },
      { headers: JSON_HEADERS }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 3600 }),
        cache: 'no-store',
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: true,
          provider: 'stun-fallback',
          hasTurnRelay: false,
          iceServers: FALLBACK_STUN_SERVERS,
          warning: `Cloudflare TURN HTTP ${res.status}`,
        },
        { headers: JSON_HEADERS }
      );
    }

    const data = (await res.json()) as { iceServers?: unknown };
    const cfServers = sanitizeIceServers(data?.iceServers);
    const hasTurnRelay = cfServers.some((s) => {
      const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
      return urls.some((u) => u.startsWith('turn:') || u.startsWith('turns:'));
    });

    const iceServers: RTCIceServer[] = [
      ...cfServers,
      { urls: 'stun:stun.l.google.com:19302' },
    ];

    return NextResponse.json(
      {
        ok: true,
        provider: hasTurnRelay ? 'cloudflare-turn' : 'stun-fallback',
        hasTurnRelay,
        ttl: 3600,
        iceServers: iceServers.length > 0 ? iceServers : FALLBACK_STUN_SERVERS,
      },
      { headers: JSON_HEADERS }
    );
  } catch {
    return NextResponse.json(
      {
        ok: true,
        provider: 'stun-fallback',
        hasTurnRelay: false,
        iceServers: FALLBACK_STUN_SERVERS,
      },
      { headers: JSON_HEADERS }
    );
  } finally {
    clearTimeout(timer);
  }
}
