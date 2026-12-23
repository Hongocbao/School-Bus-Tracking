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
  VolumeX,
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

/** Phát một âm báo ngắn nhẹ bằng Web Audio (chạy trong user gesture để mở khóa loa di động) */
function playSoftTone(freq = 580, durationMs = 110) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      ctx.currentTime + durationMs / 1000
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, durationMs + 120);
  } catch {
    // Bỏ qua nếu thiết bị tắt âm thanh
  }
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
  const [iceStatusText, setIceStatusText] = useState<string>('');
  const [callError, setCallError] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [audioPlayBlocked, setAudioPlayBlocked] = useState(false);
  const [localAudioLevel, setLocalAudioLevel] = useState(0);
  const [remoteAudioLevel, setRemoteAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteCandidateQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescAppliedRef = useRef(false);
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubCandRef = useRef<(() => void) | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const activeCallIdRef = useRef<string | null>(null);

  const stopAudioMeters = useCallback(() => {
    if (meterTimerRef.current) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (meterCtxRef.current) {
      void meterCtxRef.current.close().catch(() => undefined);
      meterCtxRef.current = null;
    }
    setLocalAudioLevel(0);
    setRemoteAudioLevel(0);
  }, []);

  /** Đo biên độ sóng âm thanh thực tế của Mic & Loa đối phương (KHÔNG nối ra loa để giữ nguyên khử vọng AEC) */
  const startAudioMeters = useCallback(
    (localStream: MediaStream | null, remoteStream: MediaStream | null) => {
      stopAudioMeters();
      if (typeof window === 'undefined') return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
        meterCtxRef.current = ctx;

        let localAnalyser: AnalyserNode | null = null;
        let remoteAnalyser: AnalyserNode | null = null;

        if (localStream && localStream.getAudioTracks().length > 0) {
          const src = ctx.createMediaStreamSource(localStream);
          localAnalyser = ctx.createAnalyser();
          localAnalyser.fftSize = 256;
          src.connect(localAnalyser);
        }

        if (remoteStream && remoteStream.getAudioTracks().length > 0) {
          const src = ctx.createMediaStreamSource(remoteStream);
          remoteAnalyser = ctx.createAnalyser();
          remoteAnalyser.fftSize = 256;
          src.connect(remoteAnalyser);
        }

        const bufL = new Uint8Array(128);
        const bufR = new Uint8Array(128);

        meterTimerRef.current = setInterval(() => {
          if (localAnalyser) {
            localAnalyser.getByteTimeDomainData(bufL);
            let peak = 0;
            for (let i = 0; i < bufL.length; i++) {
              const v = Math.abs(bufL[i] - 128);
              if (v > peak) peak = v;
            }
            setLocalAudioLevel(Math.min(100, Math.round((peak / 48) * 100)));
          }
          if (remoteAnalyser) {
            remoteAnalyser.getByteTimeDomainData(bufR);
            let peak = 0;
            for (let i = 0; i < bufR.length; i++) {
              const v = Math.abs(bufR[i] - 128);
              if (v > peak) peak = v;
            }
            setRemoteAudioLevel(Math.min(100, Math.round((peak / 48) * 100)));
          }
        }, 180);
      } catch {
        // Không ảnh hưởng luồng nghe gọi chính nếu trình duyệt hạn chế AudioContext
      }
    },
    [stopAudioMeters]
  );

  /** Cố gắng phát âm thanh ra loa — nếu trình duyệt di động chặn autoplay sẽ bật nút 1 chạm Bật loa */
  const ensureRemoteAudioPlaying = useCallback(async () => {
    const audioEl = remoteAudioRef.current;
    const stream = remoteStreamRef.current;
    if (!audioEl) return;

    if (stream && audioEl.srcObject !== stream) {
      audioEl.srcObject = stream;
    }
    audioEl.muted = false;
    audioEl.volume = 1;
    setSpeakerMuted(false);

    try {
      await audioEl.play();
      setAudioPlayBlocked(false);
    } catch {
      setAudioPlayBlocked(true);
    }
  }, []);

  /** Đẩy toàn bộ ICE candidate đã nhận sớm trước khi setRemoteDescription hoàn tất */
  const flushQueuedRemoteCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...remoteCandidateQueueRef.current];
    remoteCandidateQueueRef.current = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Bỏ qua candidate đã hết hạn
      }
    }
  }, []);

  const cleanupPeer = useCallback(() => {
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (disconnectTimerRef.current) {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
    stopAudioMeters();

    unsubCallRef.current?.();
    unsubCallRef.current = null;
    unsubCandRef.current?.();
    unsubCandRef.current = null;

    remoteCandidateQueueRef.current = [];
    remoteDescAppliedRef.current = false;

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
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

    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.pause();
      remoteAudioRef.current.srcObject = null;
    }

    activeCallIdRef.current = null;
    setActiveCall(null);
    setCallStage('idle');
    setIceStatusText('');
    setMicMuted(false);
    setSpeakerMuted(false);
    setAudioPlayBlocked(false);
    setElapsedSec(0);
  }, [stopAudioMeters]);

  useEffect(() => {
    return () => {
      cleanupPeer();
    };
  }, [cleanupPeer]);

  // Đếm thời lượng thực tế chỉ khi đường truyền âm thanh ICE đã kết nối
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

  /** Gắn listener media & trạng thái ICE chuẩn xác cho cả Caller và Callee */
  const attachPeerHandlers = useCallback(
    (pc: RTCPeerConnection, localStream: MediaStream) => {
      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current.volume = 1;
      }

      pc.ontrack = (event) => {
        const incomingTracks =
          event.streams?.[0]?.getAudioTracks() ??
          (event.track ? [event.track] : []);

        for (const track of incomingTracks) {
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
          }
          track.onunmute = () => {
            void ensureRemoteAudioPlaying();
          };
        }

        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          void ensureRemoteAudioPlaying();
        }
        startAudioMeters(localStream, remoteStream);
      };

      const handleConnectionHealth = () => {
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;

        if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
          if (disconnectTimerRef.current) {
            clearTimeout(disconnectTimerRef.current);
            disconnectTimerRef.current = null;
          }
          setCallStage('connected');
          setIceStatusText('Âm thanh HD (STUN/TURN)');
          void ensureRemoteAudioPlaying();
          startAudioMeters(localStream, remoteStream);
        } else if (ice === 'checking' || conn === 'connecting') {
          setCallStage('connecting');
          setIceStatusText('Đang xuyên NAT kết nối loa & mic...');
        } else if (ice === 'disconnected' || conn === 'disconnected') {
          setIceStatusText('Tín hiệu 3G/4G yếu, đang tự nối lại...');
          if (!disconnectTimerRef.current) {
            disconnectTimerRef.current = setTimeout(() => {
              if (
                pcRef.current &&
                (pcRef.current.iceConnectionState === 'disconnected' ||
                  pcRef.current.connectionState === 'disconnected')
              ) {
                pushToast({
                  type: 'warning',
                  title: 'Đường truyền thoại Web bị gián đoạn',
                  description:
                    'Mạng di động yếu — bạn có thể bấm nút SIM để gọi trực tiếp.',
                });
                void endActiveCall('ended');
              }
            }, 8500);
          }
        } else if (ice === 'failed' || conn === 'failed') {
          setIceStatusText('Không thể nối âm thanh qua mạng hiện tại');
          pushToast({
            type: 'warning',
            title: 'Mạng chặn luồng âm thanh WebRTC',
            description:
              'Tường lửa mạng hiện tại chặn kết nối thoại Web — hãy bấm nút Gọi SIM ngay bên cạnh.',
          });
          void endActiveCall('ended');
        }
      };

      pc.oniceconnectionstatechange = handleConnectionHealth;
      pc.onconnectionstatechange = handleConnectionHealth;
    },
    [endActiveCall, ensureRemoteAudioPlaying, pushToast, startAudioMeters]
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

      // Mở khóa âm thanh ngay trong sự kiện bấm nút (quan trọng cho Safari iOS & Chrome Android)
      playSoftTone(620, 90);

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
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
        remoteCandidateQueueRef.current = [];
        remoteDescAppliedRef.current = false;

        stream.getTracks().forEach((track) => {
          track.enabled = true;
          pc.addTrack(track, stream);
        });

        attachPeerHandlers(pc, stream);
        startAudioMeters(stream, null);

        const pendingLocalCandidates: RTCIceCandidateInit[] = [];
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
            pendingLocalCandidates.push(json);
          }
        };

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: false,
        });
        await pc.setLocalDescription(offer);

        const created = await callService.createCall({
          callerRole: session?.role ?? 'guest',
          callerName: session?.displayName ?? 'Người dùng School Bus',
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
        setIceStatusText('Đang chờ đầu dây bên kia nghe máy...');
        setSheetTarget(null);

        for (const c of pendingLocalCandidates) {
          void callService.pushIceCandidate(created.id, 'caller', c);
        }

        // Lắng nghe đầu dây bên kia nghe máy hoặc từ chối
        unsubCallRef.current = callService.subscribeCall(created.id, (rec) => {
          if (!rec) return;
          setActiveCall(rec);
          if (
            rec.status === 'connected' &&
            rec.answer &&
            !remoteDescAppliedRef.current
          ) {
            remoteDescAppliedRef.current = true;
            setCallStage('connecting');
            setIceStatusText('Đang thiết lập đường truyền âm thanh...');
            void pc
              .setRemoteDescription(new RTCSessionDescription(rec.answer))
              .then(async () => {
                await flushQueuedRemoteCandidates(pc);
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

        // Hứng ICE candidate của Callee: xếp hàng đợi nếu remoteDescription chưa set xong!
        unsubCandRef.current = callService.subscribeIceCandidates(
          created.id,
          'callee',
          (cand) => {
            if (remoteDescAppliedRef.current && pc.remoteDescription) {
              void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            } else {
              remoteCandidateQueueRef.current.push(cand);
            }
          }
        );

        ringTimerRef.current = setTimeout(() => {
          if (
            activeCallIdRef.current === created.id &&
            !remoteDescAppliedRef.current
          ) {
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
    [
      session,
      attachPeerHandlers,
      cleanupPeer,
      endActiveCall,
      flushQueuedRemoteCandidates,
      pushToast,
      startAudioMeters,
    ]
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

    // Mở khóa âm thanh trong user gesture bấm "Nghe máy ngay"
    playSoftTone(740, 100);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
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
      remoteCandidateQueueRef.current = [];
      remoteDescAppliedRef.current = false;
      activeCallIdRef.current = call.id;
      setActiveCall(call);
      setCallStage('connecting');
      setIceStatusText('Đang nối đường truyền âm thanh...');

      stream.getTracks().forEach((t) => {
        t.enabled = true;
        pc.addTrack(t, stream);
      });

      attachPeerHandlers(pc, stream);
      startAudioMeters(stream, null);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void callService.pushIceCandidate(
            call.id,
            'callee',
            ev.candidate.toJSON()
          );
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
      remoteDescAppliedRef.current = true;

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await callService.answerCall(call.id, answer);

      // Lắng nghe ICE candidates từ Caller (đã có remoteDescription sẵn)
      unsubCandRef.current = callService.subscribeIceCandidates(
        call.id,
        'caller',
        (cand) => {
          void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
      );

      await flushQueuedRemoteCandidates(pc);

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
  }, [
    incomingCall,
    attachPeerHandlers,
    cleanupPeer,
    flushQueuedRemoteCandidates,
    pushToast,
    startAudioMeters,
  ]);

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

  const toggleSpeaker = useCallback(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    const nextMuted = !speakerMuted;
    audioEl.muted = nextMuted;
    if (!nextMuted) {
      audioEl.volume = 1;
      void audioEl
        .play()
        .then(() => setAudioPlayBlocked(false))
        .catch(() => setAudioPlayBlocked(true));
    }
    setSpeakerMuted(nextMuted);
  }, [speakerMuted]);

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

      {/* Bắt buộc có controls bên trong khung 1px vô hình để vượt luật UA audio:not([controls]){display:none!important} */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 left-0 h-px w-px overflow-hidden opacity-0"
      >
        <audio
          ref={remoteAudioRef}
          autoPlay
          playsInline
          controls
          className="block h-px w-px"
        />
      </div>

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
                  <Wifi className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    {callStage === 'ringing'
                      ? 'Đang đổ chuông trên máy đối phương...'
                      : callStage === 'connecting'
                        ? iceStatusText || 'Đang nối đường truyền âm thanh...'
                        : `Đang đàm thoại • ${formatCallDuration(elapsedSec)}`}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Nút bật loa khẩn cấp nếu trình duyệt di động chặn tự động phát âm thanh */}
          {audioPlayBlocked && (
            <button
              type="button"
              onClick={() => void ensureRemoteAudioPlaying()}
              className="mt-2.5 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-extrabold text-slate-950 animate-pulse hover:bg-amber-400"
            >
              <Volume2 className="h-4 w-4" />
              <span>Chạm để bật tiếng loa đối phương</span>
            </button>
          )}

          {/* Thanh đo mức sóng Mic & Âm thanh nhận thực tế */}
          <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl bg-slate-900/90 px-2.5 py-2 text-[10px]">
            <div>
              <div className="mb-1 flex justify-between text-slate-400">
                <span>Mic của bạn</span>
                <span className="font-mono text-emerald-400">
                  {micMuted ? 'TẮT' : `${localAudioLevel}%`}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-150"
                  style={{ width: `${micMuted ? 0 : Math.max(4, localAudioLevel)}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 flex justify-between text-slate-400">
                <span>Tiếng đối phương</span>
                <span className="font-mono text-amber-400">
                  {speakerMuted ? 'TẮT' : `${remoteAudioLevel}%`}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all duration-150"
                  style={{
                    width: `${speakerMuted ? 0 : Math.max(4, remoteAudioLevel)}%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              className={cn(
                'flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition',
                micMuted
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-white hover:bg-slate-700'
              )}
            >
              {micMuted ? (
                <>
                  <MicOff className="h-3.5 w-3.5" />
                  <span>Bật Mic</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>Tắt Mic</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={toggleSpeaker}
              title="Bật hoặc tắt tiếng loa ngoài"
              className={cn(
                'flex min-h-10 items-center justify-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold transition',
                speakerMuted
                  ? 'bg-rose-500/25 text-rose-200'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              )}
            >
              {speakerMuted ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4 text-emerald-400" />
              )}
            </button>

            {peerPhone && (
              <a
                href={toTelHref(peerPhone)}
                title="Chuyển sang gọi SIM điện thoại"
                className="flex min-h-10 items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
              >
                <Phone className="h-3.5 w-3.5 text-emerald-400" />
                <span>SIM</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void endActiveCall('ended')}
              className="flex min-h-10 items-center justify-center gap-1 rounded-xl bg-rose-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-rose-700"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Tắt</span>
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

            {/* Kênh 2: Gọi thoại trực tuyến WebRTC qua Firebase RTDB + TURN Relay */}
            {sheetTarget.calleeRole && isFirebaseConfigured && (
              <button
                type="button"
                onClick={() => void startWebRtcCall(sheetTarget)}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-slate-800"
              >
                <Headphones className="h-4 w-4 text-amber-400" />
                <span>Gọi thoại trực tuyến trên Web (STUN/TURN HD)</span>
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
