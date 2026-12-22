'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Check,
  Copy,
  Headphones,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  ShieldAlert,
  Volume2,
  Wifi,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import {
  callService,
  isVoiceCallSupported,
  RTC_ICE_CONFIG,
  VoiceCallRecord,
} from '@/services/callService';
import { isFirebaseConfigured } from '@/lib/firebase';
import { SCHOOL_INFO } from '@/data/mock';
import {
  cn,
  formatPhone,
  toSmsHref,
  toTelHref,
  toZaloHref,
} from '@/lib/utils';
import { UserRole } from '@/types';
import { Modal } from '@/components/ui/Modal';

export interface CallTargetInfo {
  name: string;
  phone: string;
  roleLabel?: string;
  calleeRole?: UserRole;
  busId?: string | null;
  smsBody?: string;
  safetyWarning?: string;
}

interface VoiceCallContextValue {
  openCallSheet: (target: CallTargetInfo) => void;
  startWebRtcCall: (target: CallTargetInfo) => Promise<void>;
  hasActiveCall: boolean;
}

const VoiceCallContext = createContext<VoiceCallContextValue | null>(null);

function formatCallDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function VoiceCallProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { session } = useAuth();
  const { pushToast } = useTracking();

  // Sheet liên hệ nghe gọi nhanh (SIM + WebRTC + SMS + Zalo + Copy)
  const [sheetTarget, setSheetTarget] = useState<CallTargetInfo | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);

  // Trạng thái cuộc gọi thoại WebRTC trực tuyến
  const [incomingCall, setIncomingCall] = useState<VoiceCallRecord | null>(
    null
  );
  const [activeCall, setActiveCall] = useState<VoiceCallRecord | null>(null);
  const [callStage, setCallStage] = useState<
    'idle' | 'ringing' | 'connecting' | 'connected'
  >('idle');
  const [callError, setCallError] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubCandRef = useRef<(() => void) | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeCallIdRef = useRef<string | null>(null);

  const cleanupPeer = useCallback(() => {
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    unsubCallRef.current?.();
    unsubCallRef.current = null;
    unsubCandRef.current?.();
    unsubCandRef.current = null;

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Bỏ qua lỗi khi đóng PeerConnection
      }
      pcRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    activeCallIdRef.current = null;
    setActiveCall(null);
    setCallStage('idle');
    setMicMuted(false);
    setElapsedSec(0);
  }, []);

  // Dọn dẹp tài nguyên mic & kết nối khi unmount
  useEffect(() => {
    return () => {
      cleanupPeer();
    };
  }, [cleanupPeer]);

  // Đếm thời lượng cuộc gọi khi đã kết nối
  useEffect(() => {
    if (callStage !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const iv = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(iv);
  }, [callStage]);

  // Lắng nghe cuộc gọi đến theo đúng vai trò đang đăng nhập (RBAC)
  useEffect(() => {
    if (!session || !isFirebaseConfigured) {
      setIncomingCall(null);
      return;
    }
    const unsub = callService.subscribeIncomingCalls(
      {
        role: session.role,
        busId: session.busId,
        phone: session.parentPhone,
      },
      (call) => {
        if (activeCallIdRef.current) {
          setIncomingCall(null);
          return;
        }
        setIncomingCall(call);
      }
    );
    return () => unsub();
  }, [session]);

  const endActiveCall = useCallback(
    async (nextStatus: 'ended' | 'missed' = 'ended') => {
      const id = activeCallIdRef.current;
      cleanupPeer();
      if (id) {
        await callService.updateStatus(id, nextStatus);
      }
    },
    [cleanupPeer]
  );

  const startWebRtcCall = useCallback(
    async (target: CallTargetInfo) => {
      setCallError(null);
      if (!isFirebaseConfigured) {
        setCallError(
          'Cần kết nối Firebase RTDB để gọi thoại Web. Vui lòng dùng nút Gọi SIM hoặc Zalo bên dưới.'
        );
        return;
      }
      if (!isVoiceCallSupported()) {
        setCallError(
          'Trình duyệt hiện tại không hỗ trợ gọi thoại WebRTC (cần HTTPS). Vui lòng bấm Gọi SIM điện thoại.'
        );
        return;
      }
      if (!target.calleeRole) {
        setCallError(
          'Số liên hệ này chỉ hỗ trợ Gọi SIM điện thoại, Nhắn SMS hoặc Zalo.'
        );
        return;
      }
      if (activeCallIdRef.current) {
        pushToast({
          type: 'info',
          title: 'Bạn đang trong một cuộc gọi khác',
        });
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Bạn chưa cấp quyền Micro. Hãy cho phép Micro hoặc bấm "Gọi SIM điện thoại" ngay bên dưới.'
            : 'Không tìm thấy Micro trên thiết bị này. Bạn vẫn có thể bấm "Gọi SIM điện thoại" hoặc "Sao chép SĐT".';
        setCallError(msg);
        pushToast({
          type: 'warning',
          title: 'Chưa thể bật Micro gọi trực tuyến',
          description: msg,
        });
        return;
      }

      try {
        const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
        pcRef.current = pc;
        localStreamRef.current = stream;

        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        pc.ontrack = (event) => {
          const [remoteStream] = event.streams;
          if (remoteAudioRef.current && remoteStream) {
            remoteAudioRef.current.srcObject = remoteStream;
            void remoteAudioRef.current.play().catch(() => undefined);
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setCallStage('connected');
          } else if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'disconnected'
          ) {
            pushToast({
              type: 'warning',
              title: 'Kết nối thoại Web bị gián đoạn',
              description:
                'Bạn có thể gọi lại bằng SIM điện thoại để ổn định hơn ngoài đường.',
            });
            void endActiveCall('ended');
          }
        };

        const pendingCandidates: RTCIceCandidateInit[] = [];
        pc.onicecandidate = (ev) => {
          if (!ev.candidate) return;
          const json = ev.candidate.toJSON();
          if (activeCallIdRef.current) {
            void callService.pushIceCandidate(
              activeCallIdRef.current,
              'caller',
              json
            );
          } else {
            pendingCandidates.push(json);
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const created = await callService.createCall({
          callerRole: session?.role ?? 'guest',
          callerName: session?.displayName ?? 'Người dùng Sao Mai Bus',
          callerPhone: session?.parentPhone ?? SCHOOL_INFO.hotline,
          calleeRole: target.calleeRole,
          calleeName: target.name,
          calleePhone: target.phone,
          busId: target.busId ?? session?.busId ?? null,
          offer,
        });

        if (!created) {
          cleanupPeer();
          setCallError('Không thể tạo phòng gọi trực tuyến. Vui lòng gọi SIM.');
          return;
        }

        activeCallIdRef.current = created.id;
        setActiveCall(created);
        setCallStage('ringing');
        setSheetTarget(null);

        for (const c of pendingCandidates) {
          void callService.pushIceCandidate(created.id, 'caller', c);
        }

        // Lắng nghe đầu dây bên kia nghe máy hoặc từ chối
        let answerApplied = false;
        unsubCallRef.current = callService.subscribeCall(created.id, (rec) => {
          if (!rec) return;
          setActiveCall(rec);
          if (rec.status === 'connected' && rec.answer && !answerApplied) {
            answerApplied = true;
            setCallStage('connecting');
            void pc
              .setRemoteDescription(new RTCSessionDescription(rec.answer))
              .then(() => {
                setCallStage('connected');
              })
              .catch(() => {
                void endActiveCall('ended');
              });
          } else if (rec.status === 'rejected') {
            pushToast({
              type: 'info',
              title: `${target.name} hiện đang bận / từ chối cuộc gọi Web`,
              description: 'Bạn có thể gửi lời nhắn hoặc gọi SIM điện thoại.',
            });
            cleanupPeer();
          } else if (rec.status === 'ended' || rec.status === 'missed') {
            cleanupPeer();
          }
        });

        unsubCandRef.current = callService.subscribeIceCandidates(
          created.id,
          'callee',
          (cand) => {
            void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        );

        // Tự động hủy sau 40s nếu không có người nghe máy
        ringTimerRef.current = setTimeout(() => {
          if (activeCallIdRef.current === created.id) {
            pushToast({
              type: 'info',
              title: 'Không có người bắt máy trên Web',
              description:
                'Đối phương có thể chưa mở ứng dụng. Hãy thử bấm Gọi SIM điện thoại.',
            });
            void endActiveCall('missed');
          }
        }, 40_000);
      } catch {
        cleanupPeer();
        setCallError(
          'Không thể khởi tạo cuộc gọi WebRTC. Vui lòng sử dụng Gọi SIM điện thoại.'
        );
      }
    },
    [session, cleanupPeer, endActiveCall, pushToast]
  );

  const acceptIncomingCall = useCallback(async () => {
    const call = incomingCall;
    if (!call || !call.offer) return;
    setIncomingCall(null);

    if (!isVoiceCallSupported()) {
      pushToast({
        type: 'error',
        title: 'Trình duyệt không hỗ trợ nghe gọi WebRTC',
      });
      await callService.updateStatus(call.id, 'rejected');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      pushToast({
        type: 'error',
        title: 'Không thể bật Micro để nghe máy',
        description: `Hãy gọi lại qua SIM số ${formatPhone(call.callerPhone)}.`,
      });
      await callService.updateStatus(call.id, 'rejected');
      return;
    }

    try {
      const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
      pcRef.current = pc;
      localStreamRef.current = stream;
      activeCallIdRef.current = call.id;
      setActiveCall(call);
      setCallStage('connecting');

      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (remoteAudioRef.current && remoteStream) {
          remoteAudioRef.current.srcObject = remoteStream;
          void remoteAudioRef.current.play().catch(() => undefined);
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void callService.pushIceCandidate(
            call.id,
            'callee',
            ev.candidate.toJSON()
          );
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setCallStage('connected');
        } else if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'disconnected'
        ) {
          void endActiveCall('ended');
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await callService.answerCall(call.id, answer);
      setCallStage('connected');

      unsubCandRef.current = callService.subscribeIceCandidates(
        call.id,
        'caller',
        (cand) => {
          void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
      );

      unsubCallRef.current = callService.subscribeCall(call.id, (rec) => {
        if (!rec) return;
        if (rec.status === 'ended' || rec.status === 'missed') {
          cleanupPeer();
        }
      });
    } catch {
      cleanupPeer();
      await callService.updateStatus(call.id, 'ended');
    }
  }, [incomingCall, cleanupPeer, endActiveCall, pushToast]);

  const rejectIncomingCall = useCallback(async () => {
    const call = incomingCall;
    setIncomingCall(null);
    if (call) {
      await callService.updateStatus(call.id, 'rejected');
    }
  }, [incomingCall]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }, [micMuted]);

  const handleCopyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone.replace(/\s+/g, ''));
      setCopiedPhone(true);
      pushToast({
        type: 'success',
        title: `Đã sao chép SĐT ${formatPhone(phone)}`,
      });
      setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      pushToast({
        type: 'info',
        title: `Số điện thoại: ${formatPhone(phone)}`,
      });
    }
  };

  const openCallSheet = useCallback((target: CallTargetInfo) => {
    setCallError(null);
    setCopiedPhone(false);
    setSheetTarget(target);
  }, []);

  const peerName =
    activeCall && session?.displayName === activeCall.callerName
      ? activeCall.calleeName
      : activeCall?.callerName ?? '';
  const peerPhone =
    activeCall && session?.displayName === activeCall.callerName
      ? activeCall.calleePhone
      : activeCall?.callerPhone ?? '';

  return (
    <VoiceCallContext.Provider
      value={{
        openCallSheet,
        startWebRtcCall,
        hasActiveCall: Boolean(activeCall),
      }}
    >
      {children}

      {/* Phát âm thanh WebRTC từ đầu dây bên kia */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Thanh thông báo CUỘC GỌI ĐẾN nổi toàn hệ thống */}
      {incomingCall && !activeCall && (
        <div
          role="dialog"
          aria-label="Cuộc gọi thoại đến"
          className="fixed top-4 right-4 left-4 z-[1200] mx-auto max-w-md rounded-2xl border-2 border-emerald-400 bg-slate-950 p-4 text-white shadow-2xl"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 animate-pulse">
              <PhoneIncoming className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Cuộc gọi thoại trực tuyến đến
              </p>
              <p className="truncate text-base font-extrabold">
                {incomingCall.callerName}
              </p>
              <p className="font-mono text-xs text-slate-300">
                {formatPhone(incomingCall.callerPhone)}
              </p>
            </div>
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void rejectIncomingCall()}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-extrabold text-white transition hover:bg-rose-700"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Từ chối</span>
            </button>
            <button
              type="button"
              onClick={() => void acceptIncomingCall()}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-emerald-400"
            >
              <PhoneCall className="h-4 w-4" />
              <span>Nghe máy ngay</span>
            </button>
          </div>
        </div>
      )}

      {/* Thẻ CUỘC GỌI ĐANG DIỄN RA nổi góc dưới trái (không đè nút AI góc phải) */}
      {activeCall && (
        <div
          role="region"
          aria-label="Cuộc gọi thoại đang diễn ra"
          className="fixed bottom-20 left-4 z-[1150] w-[calc(100vw-2rem)] max-w-xs rounded-2xl border border-emerald-400/50 bg-slate-950 p-4 text-white shadow-2xl sm:bottom-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                <Volume2 className="h-5 w-5 animate-pulse" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold">{peerName}</p>
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                  <Wifi className="h-3 w-3" />
                  <span>
                    {callStage === 'ringing'
                      ? 'Đang đổ chuông trên máy đối phương...'
                      : callStage === 'connecting'
                        ? 'Đang kết nối âm thanh...'
                        : `Đang đàm thoại • ${formatCallDuration(elapsedSec)}`}
                  </span>
                </p>
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className={cn(
                'flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition',
                micMuted
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-white hover:bg-slate-700'
              )}
            >
              {micMuted ? (
                <>
                  <MicOff className="h-4 w-4" />
                  <span>Đã tắt Mic</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  <span>Tắt Mic</span>
                </>
              )}
            </button>

            {peerPhone && (
              <a
                href={toTelHref(peerPhone)}
                title="Chuyển sang gọi SIM điện thoại"
                className="flex min-h-10 items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
              >
                <Phone className="h-3.5 w-3.5 text-emerald-400" />
                <span>SIM</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void endActiveCall('ended')}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-rose-700"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Kết thúc</span>
            </button>
          </div>
        </div>
      )}

      {/* Modal chọn kênh Nghe gọi ổn định (Gọi SIM / Gọi WebRTC / SMS / Zalo / Copy SĐT) */}
      <Modal
        open={Boolean(sheetTarget)}
        onClose={() => {
          setSheetTarget(null);
          setCallError(null);
        }}
        title={sheetTarget ? `Liên hệ ${sheetTarget.name}` : 'Liên hệ nhanh'}
        subtitle={
          sheetTarget
            ? `${sheetTarget.roleLabel ? `${sheetTarget.roleLabel} • ` : ''}SĐT: ${formatPhone(sheetTarget.phone)}`
            : undefined
        }
        size="sm"
      >
        {sheetTarget && (
          <div className="space-y-3">
            {sheetTarget.safetyWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{sheetTarget.safetyWarning}</span>
              </div>
            )}

            {callError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
              >
                {callError}
              </div>
            )}

            {/* Kênh 1: Gọi SIM trực tiếp (100% ổn định ngoài đường 4G/sóng di động) */}
            <a
              href={toTelHref(sheetTarget.phone)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white shadow-xs transition hover:bg-emerald-700"
            >
              <PhoneCall className="h-4 w-4" />
              <span>
                Gọi điện thoại trực tiếp ({formatPhone(sheetTarget.phone)})
              </span>
            </a>

            {/* Kênh 2: Gọi thoại trực tuyến WebRTC qua Firebase RTDB */}
            {sheetTarget.calleeRole && isFirebaseConfigured && (
              <button
                type="button"
                onClick={() => void startWebRtcCall(sheetTarget)}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-slate-800"
              >
                <Headphones className="h-4 w-4 text-amber-400" />
                <span>Gọi thoại trực tuyến trên Web (Miễn phí Wi-Fi/4G)</span>
              </button>
            )}

            {/* Kênh dự phòng: SMS + Zalo + Sao chép SĐT (rất tiện trên Laptop & Mobile) */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              <a
                href={toSmsHref(sheetTarget.phone, sheetTarget.smsBody)}
                className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <MessageSquare className="h-3.5 w-3.5 text-blue-600" />
                <span>Nhắn SMS</span>
              </a>
              <a
                href={toZaloHref(sheetTarget.phone)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-sky-50 hover:text-sky-800"
              >
                <MessageCircle className="h-3.5 w-3.5 text-sky-600" />
                <span>Mở Zalo</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopyPhone(sheetTarget.phone)}
                className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-amber-50 hover:text-amber-900"
              >
                {copiedPhone ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                    <span>Chép SĐT</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </VoiceCallContext.Provider>
  );
}

export function useVoiceCall(): VoiceCallContextValue {
  const ctx = useContext(VoiceCallContext);
  if (!ctx) {
    return {
      openCallSheet: () => undefined,
      startWebRtcCall: async () => undefined,
      hasActiveCall: false,
    };
  }
  return ctx;
}
