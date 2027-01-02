'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Camera,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  ScanEye,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import {
  ActiveDomScreenState,
  buildRoleScopedScreenContext,
  getContextualQuickPrompts,
  readLiveDomScreenState,
} from '@/lib/aiScreenContext';
import { cn, generateId } from '@/lib/utils';
import {
  AiChatMessage,
  AiGuideResponsePayload,
  AiRole,
} from '@/types/ai';
import { MarkdownMessage } from './MarkdownMessage';

const MAX_CAPTURE_WIDTH = 1080;

async function downscaleImageDataUrl(
  dataUrl: string,
  maxWidth = MAX_CAPTURE_WIDTH,
  quality = 0.72
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('Không thể xử lý ảnh đính kèm.'));
    img.src = dataUrl;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
    reader.readAsDataURL(file);
  });
}

/** Chụp nhanh màn hình hiện tại (bỏ qua khung AI) với giới hạn timeout để không bao giờ làm chậm hội thoại */
async function captureCurrentScreenJpeg(
  timeoutMs = 2000
): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  const target: HTMLElement =
    (Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))
      .filter((el) => !el.closest('[data-ai-assistant-ui="true"]'))
      .pop()) ??
    document.querySelector<HTMLElement>('main') ??
    document.body;

  try {
    const { domToJpeg } = await import('modern-screenshot');
    const capturePromise = domToJpeg(target, {
      quality: 0.7,
      scale: Math.min(1, MAX_CAPTURE_WIDTH / Math.max(window.innerWidth, 1)),
      backgroundColor: '#F8FAFC',
      filter: (node) => {
        if (
          node instanceof HTMLElement &&
          node.dataset?.aiAssistantUi === 'true'
        ) {
          return false;
        }
        return true;
      },
    });
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), timeoutMs)
    );
    const rawDataUrl = await Promise.race([capturePromise, timeoutPromise]);
    if (!rawDataUrl) return null;
    return await downscaleImageDataUrl(rawDataUrl, MAX_CAPTURE_WIDTH, 0.72);
  } catch {
    return null;
  }
}

export function AiGuideAssistant() {
  const pathname = usePathname() || '/';
  const { session } = useAuth();
  const {
    snapshot,
    tripRecords,
    registeredAccounts,
    supportTickets,
    simRunning,
    pushToast,
  } = useTracking();

  const [open, setOpen] = useState(false);
  const [shareContext, setShareContext] = useState(true);
  const [autoVision, setAutoVision] = useState(true);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [attachedLabel, setAttachedLabel] = useState<string>('');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);

  const role: AiRole = session?.role ?? 'guest';

  // Trạng thái màn hình sống (cập nhật tức thời mỗi khi đổi trang, đổi tab con, hoặc mở Modal)
  const [domState, setDomState] = useState<ActiveDomScreenState>(() =>
    readLiveDomScreenState(pathname, role)
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastRoleRef = useRef<AiRole>(role);

  const refreshDomState = useCallback(() => {
    const next = readLiveDomScreenState(pathname, role);
    setDomState((prev) => {
      if (
        prev.sectionId === next.sectionId &&
        prev.sectionTitle === next.sectionTitle &&
        prev.modalTitle === next.modalTitle &&
        prev.visibleErrors.join('|') === next.visibleErrors.join('|') &&
        prev.visibleHeadings.join('|') === next.visibleHeadings.join('|')
      ) {
        return prev;
      }
      return next;
    });
  }, [pathname, role]);

  // Theo dõi trực tiếp thay đổi DOM (chuyển tab con, mở/đóng Modal, đổi route) giống Chrome Gemini Side Panel
  useEffect(() => {
    if (typeof document === 'undefined') return;
    refreshDomState();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refreshDomState, 120);
    };

    const observer = new MutationObserver((mutations) => {
      const hasExternalMutation = mutations.some((m) => {
        const targetEl =
          m.target instanceof HTMLElement
            ? m.target
            : m.target.parentElement;
        return !targetEl?.closest('[data-ai-assistant-ui="true"]');
      });
      if (hasExternalMutation) {
        scheduleRefresh();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-ai-section', 'data-ai-title', 'aria-selected'],
    });

    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [refreshDomState, pathname, role]);

  // Chế độ Side-Panel đẩy trang sang trái trên màn hình lớn (>=1024px) để không che nút của trang
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('ai-panel-docked', open);
    const resizeTimer = setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 220);
    return () => {
      clearTimeout(resizeTimer);
      document.documentElement.classList.remove('ai-panel-docked');
    };
  }, [open]);

  // Tự động làm mới hội thoại khi đổi tài khoản / đăng xuất để không lẫn dữ liệu vai trò khác
  useEffect(() => {
    if (lastRoleRef.current !== role) {
      lastRoleRef.current = role;
      setMessages([]);
      setAttachedImage(null);
      setAttachedLabel('');
      setAttachMenuOpen(false);
    }
  }, [role]);

  const screenContext = useMemo(
    () =>
      buildRoleScopedScreenContext({
        pathname,
        session,
        snapshot,
        simRunning,
        tripRecords,
        registeredAccounts,
        supportTickets,
        domState,
      }),
    [
      pathname,
      session,
      snapshot,
      simRunning,
      tripRecords,
      registeredAccounts,
      supportTickets,
      domState,
    ]
  );

  // Câu hỏi gợi ý tự đổi tức thời theo đúng trang / tab con / Modal đang mở!
  const quickPrompts = useMemo(
    () =>
      getContextualQuickPrompts(role, domState.sectionId, domState.modalTitle),
    [role, domState.sectionId, domState.modalTitle]
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, open]);

  // Đóng menu đính kèm khi bấm Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (attachMenuOpen) {
          setAttachMenuOpen(false);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, attachMenuOpen]);

  const handleCaptureScreen = async () => {
    setAttachMenuOpen(false);
    setCapturing(true);
    try {
      const compressed = await captureCurrentScreenJpeg(3500);
      if (!compressed) {
        pushToast({
          type: 'warning',
          title: 'Không thể chụp tự động trang này',
          description:
            'Một số ô bản đồ ngoài có giới hạn CORS. Bạn vẫn có thể hỏi trực tiếp (AI đã tự đọc nội dung màn hình) hoặc tải ảnh từ máy qua nút "+".',
        });
        return;
      }
      setAttachedImage(compressed);
      setAttachedLabel(
        `Ảnh chụp: ${domState.modalTitle ?? domState.sectionTitle}`
      );
      pushToast({
        type: 'success',
        title: 'Đã chụp màn hình trang hiện tại',
        description:
          'Nhập câu hỏi để Trợ lý AI nhìn ảnh và hướng dẫn chi tiết.',
      });
    } finally {
      setCapturing(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setAttachMenuOpen(false);
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      pushToast({
        type: 'error',
        title: 'Định dạng tệp chưa hỗ trợ',
        description: 'Vui lòng chọn tệp ảnh (PNG, JPG hoặc WebP).',
      });
      return;
    }

    try {
      const raw = await readFileAsDataUrl(file);
      const compressed = await downscaleImageDataUrl(
        raw,
        MAX_CAPTURE_WIDTH,
        0.78
      );
      setAttachedImage(compressed);
      setAttachedLabel(file.name);
      pushToast({
        type: 'success',
        title: 'Đã đính kèm ảnh thành công',
        description: file.name,
      });
    } catch {
      pushToast({
        type: 'error',
        title: 'Không thể đọc ảnh đã chọn',
      });
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if ((!text && !attachedImage) || loading) return;

    const finalText =
      text ||
      'Hãy xem màn hình hiện tại và hướng dẫn tôi thao tác bước tiếp theo.';

    const manualImage = attachedImage;
    const userMsg: AiChatMessage = {
      id: generateId('ai-u'),
      role: 'user',
      text: finalText,
      imagePreview: manualImage ?? undefined,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setAttachedImage(null);
    setAttachedLabel('');
    setAttachMenuOpen(false);
    setLoading(true);

    try {
      // Đọc tức thời đúng tab con / Modal / văn bản hiển thị ngay thời điểm bấm Gửi
      const liveDom = readLiveDomScreenState(pathname, role);
      setDomState(liveDom);

      const freshContext = shareContext
        ? buildRoleScopedScreenContext({
            pathname,
            session,
            snapshot,
            simRunning,
            tripRecords,
            registeredAccounts,
            supportTickets,
            domState: liveDom,
          })
        : null;

      // Giống Google Gemini Side Panel: khi đang bật chia sẻ màn hình + Tự nhìn màn hình,
      // tự động chụp nhanh khung hình hiện tại gửi kèm ngữ cảnh DOM (có timeout ngắn 1.8s an toàn)
      let imageToSend = manualImage;
      if (!imageToSend && shareContext && autoVision) {
        imageToSend = await captureCurrentScreenJpeg(1800);
      }

      const response = await fetch('/api/ai-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.slice(-10).map((m) => ({
            role: m.role,
            text: m.text,
          })),
          screenContext: freshContext,
          imageBase64: imageToSend,
          imageMimeType: imageToSend ? 'image/jpeg' : null,
        }),
      });

      const data = (await response.json()) as AiGuideResponsePayload;
      const replyText =
        data.reply ||
        'Xin lỗi, trợ lý AI chưa nhận được phản hồi rõ ràng. Bạn vui lòng thử hỏi lại nhé.';

      setMessages((prev) => [
        ...prev,
        {
          id: generateId('ai-m'),
          role: 'model',
          text: replyText,
          createdAt: new Date().toISOString(),
          isError: !response.ok,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: generateId('ai-err'),
          role: 'model',
          text: 'Không thể kết nối tới máy chủ Trợ lý AI lúc này. Bạn vui lòng kiểm tra kết nối mạng rồi thử gửi lại nhé.',
          createdAt: new Date().toISOString(),
          isError: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleResetChat = () => {
    setMessages([]);
    setAttachedImage(null);
    setAttachedLabel('');
    setInput('');
    setAttachMenuOpen(false);
  };

  const sendMessageRef = useRef<((overrideText?: string) => Promise<void>) | null>(
    null
  );
  sendMessageRef.current = handleSend;

  // Lắng nghe sự kiện từ nút "Hỏi AI" trên các thẻ tốc độ / điểm dừng bất chợt / lệch tuyến
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onAskAi = (e: Event) => {
      const detail = (e as CustomEvent<{ prompt?: string }>).detail;
      const prompt = detail?.prompt?.trim();
      refreshDomState();
      setOpen(true);
      if (prompt) {
        setTimeout(() => {
          void sendMessageRef.current?.(prompt);
        }, 120);
      }
    };
    window.addEventListener('schoolbus:ask-ai', onAskAi);
    return () => window.removeEventListener('schoolbus:ask-ai', onAskAi);
  }, [refreshDomState]);

  const isDriverRoute = pathname.startsWith('/driver');

  return (
    <>
      {/* Nút nổi mở Trợ lý AI góc phải dưới (tự tránh thanh tab đáy của /driver trên mobile) */}
      {!open && (
        <button
          type="button"
          data-ai-assistant-ui="true"
          onClick={() => {
            refreshDomState();
            setOpen(true);
          }}
          aria-label="Mở Trợ lý AI hướng dẫn"
          className={cn(
            'fixed right-4 z-[1050] inline-flex min-h-12 items-center gap-2 rounded-full border border-amber-400/40 bg-slate-900 px-4 py-2.5 text-sm font-extrabold text-white shadow-xl shadow-slate-900/25 transition hover:scale-[1.02] hover:bg-slate-800 active:scale-95',
            isDriverRoute ? 'bottom-20 sm:bottom-5' : 'bottom-5'
          )}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-tr from-amber-400 via-amber-300 to-sky-400 text-slate-950">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span>Hỏi AI hướng dẫn</span>
        </button>
      )}

      {/* Khung Side-Panel gắn bên phải kiểu Google Gemini */}
      {open && (
        <div
          data-ai-assistant-ui="true"
          className="fixed inset-0 z-[1150] flex justify-end bg-slate-950/35 backdrop-blur-[1px] lg:pointer-events-none lg:bg-transparent lg:backdrop-blur-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <aside
            role="dialog"
            aria-label="Trợ lý AI Xe Buýt"
            className="pointer-events-auto flex h-[88dvh] w-full flex-col self-end overflow-hidden rounded-t-3xl border-t border-slate-700/80 bg-slate-950 text-slate-100 shadow-2xl sm:h-full sm:w-[400px] sm:max-w-[92vw] sm:self-stretch sm:rounded-none sm:border-t-0 sm:border-l"
          >
            {/* Header cập nhật trực tiếp theo màn hình/tab đang mở */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-amber-500 via-amber-400 to-sky-400 text-slate-950 shadow-xs">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-sm font-extrabold text-white">
                      Trợ lý AI Xe Buýt
                    </h2>
                    <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                      Gemini Live
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-emerald-300">
                    {shareContext && (
                      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                    <span className="truncate">
                      {shareContext
                        ? `Đang xem: ${domState.modalTitle ?? domState.sectionTitle}`
                        : 'Đang tạm tắt theo dõi màn hình'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={handleResetChat}
                  title="Làm mới hội thoại"
                  aria-label="Làm mới hội thoại"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Đóng trợ lý AI"
                  aria-label="Đóng trợ lý AI"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Khu vực tin nhắn */}
            <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-4">
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
                    <p className="text-sm font-bold text-white">
                      Xin chào! Mình đang nhìn màn hình của bạn
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                      Mình đang theo dõi trực tiếp{' '}
                      <strong className="text-amber-300">
                        {screenContext.shareLabel}
                      </strong>
                      . Khi bạn chuyển sang trang, tab hay mở hộp thoại khác,
                      mình sẽ tự động cập nhật ngữ cảnh theo ngay giống Google
                      Gemini!
                    </p>
                  </div>

                  {/* Câu hỏi gợi ý động thay đổi ngay theo đúng tab/màn hình đang mở */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Gợi ý cho mục &quot;
                      {domState.modalTitle ?? domState.sectionTitle}&quot;
                    </p>
                    <div className="flex flex-col gap-2">
                      {quickPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void handleSend(prompt)}
                          className="rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-200 transition hover:border-amber-500/50 hover:bg-slate-800 hover:text-white"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={cn(
                        'flex flex-col gap-1.5',
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      )}
                    >
                      <div
                        className={cn(
                          'max-w-[90%] rounded-2xl px-3.5 py-2.5',
                          msg.role === 'user'
                            ? 'bg-amber-500 text-slate-950'
                            : msg.isError
                              ? 'border border-rose-500/40 bg-rose-950/60 text-rose-100'
                              : 'border border-slate-800 bg-slate-900 text-slate-100'
                        )}
                      >
                        {msg.imagePreview && (
                          <div className="mb-2 overflow-hidden rounded-xl border border-slate-950/20">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={msg.imagePreview}
                              alt="Ảnh màn hình đính kèm"
                              className="max-h-36 w-full object-cover"
                            />
                          </div>
                        )}
                        {msg.role === 'user' ? (
                          <p className="whitespace-pre-wrap text-[13px] font-semibold leading-relaxed">
                            {msg.text}
                          </p>
                        ) : (
                          <MarkdownMessage content={msg.text} />
                        )}
                      </div>
                    </div>
                  ))}

                  {loading && (
                    <div className="flex items-start">
                      <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-xs text-slate-300">
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                        <span>
                          Đang nhìn &quot;
                          {domState.modalTitle ?? domState.sectionTitle}&quot; và
                          soạn hướng dẫn...
                        </span>
                      </div>
                    </div>
                  )}
                  <div ref={scrollEndRef} />
                </>
              )}
            </div>

            {/* Gợi ý rút gọn tự đổi theo tab hiện tại ngay cả khi đang chat dở */}
            {messages.length > 0 && !loading && (
              <div className="flex gap-1.5 overflow-x-auto border-t border-slate-800/80 px-3 py-2">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    className="shrink-0 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-amber-500/50 hover:text-white"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            {/* Composer phía dưới */}
            <div className="relative border-t border-slate-800 bg-slate-900/95 p-3">
              {/* Chip chia sẻ ngữ cảnh sống + nút bật/tắt Tự nhìn ảnh màn hình */}
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                {shareContext ? (
                  <>
                    <div className="inline-flex min-w-0 max-w-full flex-1 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                      <Eye className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        Đang chia sẻ: {screenContext.shareLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShareContext(false)}
                        title="Tạm tắt chia sẻ ngữ cảnh màn hình"
                        aria-label="Tắt chia sẻ ngữ cảnh màn hình"
                        className="ml-0.5 shrink-0 rounded-full p-0.5 text-emerald-200 hover:bg-emerald-500/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAutoVision((v) => !v)}
                      title={
                        autoVision
                          ? 'Đang bật tự chụp khung hình gửi AI mỗi khi bạn hỏi'
                          : 'Chỉ đọc văn bản & dữ liệu màn hình (tắt tự chụp ảnh)'
                      }
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold transition',
                        autoVision
                          ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                          : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                      )}
                    >
                      <ScanEye className="h-3 w-3" />
                      <span>{autoVision ? 'Nhìn ảnh: BẬT' : 'Nhìn ảnh: TẮT'}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShareContext(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:border-amber-400/50 hover:text-white"
                  >
                    <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                    <span>Đã tắt chia sẻ màn hình • Nhấn để bật lại</span>
                  </button>
                )}
              </div>

              {/* Ảnh đính kèm xem trước */}
              {attachedImage && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-800/90 p-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={attachedImage}
                      alt="Xem trước ảnh đính kèm"
                      className="h-10 w-14 shrink-0 rounded-lg object-cover ring-1 ring-slate-600"
                    />
                    <span className="truncate text-xs font-semibold text-slate-200">
                      {attachedLabel || 'Ảnh đính kèm'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachedImage(null);
                      setAttachedLabel('');
                    }}
                    aria-label="Gỡ ảnh đính kèm"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Menu thả lên của nút "+" */}
              {attachMenuOpen && (
                <div className="absolute bottom-16 left-3 z-20 w-64 overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => void handleCaptureScreen()}
                    disabled={capturing}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-slate-100 transition hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Camera className="h-4 w-4 text-amber-400" />
                    <span>
                      {capturing
                        ? 'Đang chụp màn hình...'
                        : 'Chụp màn hình trang này'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-slate-100 transition hover:bg-slate-800"
                  >
                    <ImagePlus className="h-4 w-4 text-sky-400" />
                    <span>Tải ảnh chụp lỗi từ thiết bị</span>
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleFileSelected(e)}
              />

              {/* Ô nhập + nút "+" + nút Gửi */}
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  disabled={capturing || loading}
                  title="Chụp màn hình hoặc đính kèm ảnh"
                  aria-label="Chụp màn hình hoặc đính kèm ảnh"
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition',
                    attachMenuOpen
                      ? 'border-amber-400 bg-amber-500 text-slate-950'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  )}
                >
                  {capturing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-5 w-5" />
                  )}
                </button>

                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={`Hỏi về "${domState.modalTitle ?? domState.sectionTitle}"...`}
                  className="max-h-28 min-h-11 flex-1 resize-none rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400"
                />

                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={loading || (!input.trim() && !attachedImage)}
                  aria-label="Gửi câu hỏi"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
