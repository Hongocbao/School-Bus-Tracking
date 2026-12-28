import { onValue, push, ref, set, update } from 'firebase/database';
import { getFirebaseDatabase, isFirebaseConfigured, stripUndefinedDeep } from '@/lib/firebase';
import { generateId, normalizePhoneDigits } from '@/lib/utils';
import { toStoreBusId } from '@/services/liveGpsService';
import { UserRole } from '@/types';

export type VoiceCallStatus =
  | 'ringing'
  | 'connected'
  | 'rejected'
  | 'ended'
  | 'missed';

export interface VoiceCallRecord {
  id: string;
  callerDeviceId: string;
  callerRole: UserRole | 'guest';
  callerName: string;
  callerPhone: string;
  calleeRole: UserRole;
  calleeName: string;
  calleePhone: string;
  busId?: string | null;
  status: VoiceCallStatus;
  offer?: {
    type: RTCSdpType;
    sdp: string;
  };
  answer?: {
    type: RTCSdpType;
    sdp: string;
  };
  createdAt: number;
  expiresAt: number;
  connectedAt?: number | null;
  endedAt?: number | null;
}

const CALL_TTL_MS = 45_000;
const DEVICE_ID_KEY = 'school_bus_call_device_id_v1';
const TURN_CACHE_TTL_MS = 30 * 60 * 1000;

function buildFallbackIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const customTurnUrl = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  if (customTurnUrl) {
    servers.unshift({
      urls: customTurnUrl,
      username: process.env.NEXT_PUBLIC_TURN_USERNAME?.trim() || undefined,
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim() || undefined,
    });
  }

  return servers;
}

export const RTC_ICE_CONFIG: RTCConfiguration = {
  iceServers: buildFallbackIceServers(),
  iceCandidatePoolSize: 6,
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

export interface LiveRtcConfigResult {
  config: RTCConfiguration;
  hasTurnRelay: boolean;
  provider: string;
}

let cachedTurnResult: { expiresAt: number; result: LiveRtcConfigResult } | null =
  null;

/**
 * Lấy thông tin STUN/TURN động ngắn hạn từ Cloudflare Worker (/api/turn-credentials)
 * để đảm bảo cuộc gọi xuyên NAT 4G ↔ Wi-Fi (UDP/TCP/TLS 443) luôn có âm thanh 2 chiều.
 */
export async function fetchLiveRtcConfig(): Promise<LiveRtcConfigResult> {
  const now = Date.now();
  if (cachedTurnResult && cachedTurnResult.expiresAt > now) {
    return cachedTurnResult.result;
  }

  if (typeof window !== 'undefined') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch('/api/turn-credentials', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          provider?: string;
          hasTurnRelay?: boolean;
          iceServers?: RTCIceServer[];
        };
        if (
          data?.ok &&
          Array.isArray(data.iceServers) &&
          data.iceServers.length > 0
        ) {
          const result: LiveRtcConfigResult = {
            config: {
              ...RTC_ICE_CONFIG,
              iceServers: data.iceServers,
            },
            hasTurnRelay: Boolean(data.hasTurnRelay),
            provider: data.provider || 'cloudflare-turn',
          };
          // Chỉ cache lâu nếu thật sự có TURN Relay; nếu chỉ là STUN fallback thì thử lại lần gọi sau
          if (result.hasTurnRelay) {
            cachedTurnResult = {
              expiresAt: now + TURN_CACHE_TTL_MS,
              result,
            };
          }
          return result;
        }
      }
    } catch {
      // Fallback sang STUN dự phòng
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    config: RTC_ICE_CONFIG,
    hasTurnRelay: Boolean(process.env.NEXT_PUBLIC_TURN_URL?.trim()),
    provider: 'stun-fallback',
  };
}

export function getCallDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let existing = window.sessionStorage.getItem(DEVICE_ID_KEY);
    if (!existing) {
      existing = generateId('dev');
      window.sessionStorage.setItem(DEVICE_ID_KEY, existing);
    }
    return existing;
  } catch {
    return generateId('dev');
  }
}

export function isVoiceCallSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    typeof RTCPeerConnection !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

class VoiceCallSignalingService {
  public async createCall(params: {
    callerRole: UserRole | 'guest';
    callerName: string;
    callerPhone: string;
    calleeRole: UserRole;
    calleeName: string;
    calleePhone: string;
    busId?: string | null;
    offer: RTCSessionDescriptionInit;
  }): Promise<VoiceCallRecord | null> {
    if (!isFirebaseConfigured) return null;
    const db = getFirebaseDatabase();
    if (!db) return null;

    const now = Date.now();
    const record: VoiceCallRecord = {
      id: generateId('call'),
      callerDeviceId: getCallDeviceId(),
      callerRole: params.callerRole,
      callerName: params.callerName,
      callerPhone: normalizePhoneDigits(params.callerPhone) || params.callerPhone,
      calleeRole: params.calleeRole,
      calleeName: params.calleeName,
      calleePhone: normalizePhoneDigits(params.calleePhone) || params.calleePhone,
      busId: params.busId ?? null,
      status: 'ringing',
      offer: {
        type: params.offer.type as RTCSdpType,
        sdp: params.offer.sdp ?? '',
      },
      createdAt: now,
      expiresAt: now + CALL_TTL_MS,
      connectedAt: null,
      endedAt: null,
    };

    await set(ref(db, `calls/${record.id}`), stripUndefinedDeep(record));
    return record;
  }

  public async answerCall(
    callId: string,
    answer: RTCSessionDescriptionInit
  ): Promise<void> {
    if (!isFirebaseConfigured) return;
    const db = getFirebaseDatabase();
    if (!db) return;
    await update(ref(db, `calls/${callId}`), {
      status: 'connected',
      connectedAt: Date.now(),
      answer: {
        type: answer.type,
        sdp: answer.sdp ?? '',
      },
    });
  }

  public async updateStatus(
    callId: string,
    status: VoiceCallStatus
  ): Promise<void> {
    if (!isFirebaseConfigured) return;
    const db = getFirebaseDatabase();
    if (!db) return;
    try {
      await update(ref(db, `calls/${callId}`), {
        status,
        endedAt: status === 'connected' ? null : Date.now(),
      });
    } catch {
      // Bỏ qua lỗi mạng khi dọn cuộc gọi
    }
  }

  public async pushIceCandidate(
    callId: string,
    side: 'caller' | 'callee',
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    if (!isFirebaseConfigured) return;
    const db = getFirebaseDatabase();
    if (!db) return;
    try {
      const node =
        side === 'caller'
          ? `calls/${callId}/callerCandidates`
          : `calls/${callId}/calleeCandidates`;
      await push(ref(db, node), {
        candidate: candidate.candidate ?? '',
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    } catch {
      // Bỏ qua candidate lỗi
    }
  }

  public subscribeCall(
    callId: string,
    cb: (record: VoiceCallRecord | null) => void
  ): () => void {
    if (!isFirebaseConfigured) return () => {};
    const db = getFirebaseDatabase();
    if (!db) return () => {};
    return onValue(ref(db, `calls/${callId}`), (snap) => {
      cb((snap.val() as VoiceCallRecord | null) ?? null);
    });
  }

  public subscribeIceCandidates(
    callId: string,
    side: 'caller' | 'callee',
    onCandidate: (candidate: RTCIceCandidateInit) => void
  ): () => void {
    if (!isFirebaseConfigured) return () => {};
    const db = getFirebaseDatabase();
    if (!db) return () => {};
    const seen = new Set<string>();
    const node =
      side === 'caller'
        ? `calls/${callId}/callerCandidates`
        : `calls/${callId}/calleeCandidates`;

    return onValue(ref(db, node), (snap) => {
      const val = snap.val() as Record<string, RTCIceCandidateInit> | null;
      if (!val) return;
      for (const [k, cand] of Object.entries(val)) {
        if (!seen.has(k) && cand?.candidate) {
          seen.add(k);
          onCandidate(cand);
        }
      }
    });
  }

  /** Lắng nghe cuộc gọi đến theo đúng vai trò & phạm vi (RBAC) */
  public subscribeIncomingCalls(
    params: {
      role: UserRole;
      busId?: string | null;
      phone?: string | null;
    },
    onIncoming: (call: VoiceCallRecord | null) => void
  ): () => void {
    if (!isFirebaseConfigured) return () => {};
    const db = getFirebaseDatabase();
    if (!db) return () => {};
    const myDevice = getCallDeviceId();
    const myPhone = params.phone ? normalizePhoneDigits(params.phone) : '';

    return onValue(ref(db, 'calls'), (snap) => {
      const raw = snap.val() as Record<string, VoiceCallRecord> | null;
      if (!raw) {
        onIncoming(null);
        return;
      }
      const now = Date.now();
      const activeRinging = Object.values(raw)
        .filter((c) => {
          if (!c || c.status !== 'ringing') return false;
          if (!c.expiresAt || c.expiresAt < now) return false;
          if (c.callerDeviceId === myDevice) return false;
          if (c.calleeRole !== params.role) return false;

          if (params.role === 'admin') return true;
          if (params.role === 'driver') {
            if (
              params.busId &&
              c.busId &&
              toStoreBusId(params.busId) === toStoreBusId(c.busId)
            ) {
              return true;
            }
            return (
              Boolean(myPhone) &&
              normalizePhoneDigits(c.calleePhone) === myPhone
            );
          }
          // Parent chỉ nhận cuộc gọi đúng số điện thoại của mình
          return (
            Boolean(myPhone) &&
            normalizePhoneDigits(c.calleePhone) === myPhone
          );
        })
        .sort((a, b) => b.createdAt - a.createdAt);

      onIncoming(activeRinging[0] ?? null);
    });
  }
}

export const callService = new VoiceCallSignalingService();
