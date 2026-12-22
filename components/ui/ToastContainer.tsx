'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useTracking } from '@/hooks/useTracking';
import { cn } from '@/lib/utils';

const styleMap = {
  success: {
    container: 'border-emerald-200 bg-white text-slate-900',
    iconWrap: 'bg-emerald-50 text-emerald-600',
    Icon: CheckCircle2,
  },
  error: {
    container: 'border-rose-200 bg-white text-slate-900',
    iconWrap: 'bg-rose-50 text-rose-600',
    Icon: XCircle,
  },
  warning: {
    container: 'border-amber-200 bg-white text-slate-900',
    iconWrap: 'bg-amber-50 text-amber-600',
    Icon: AlertTriangle,
  },
  info: {
    container: 'border-sky-200 bg-white text-slate-900',
    iconWrap: 'bg-sky-50 text-sky-600',
    Icon: Info,
  },
};

export function ToastContainer() {
  const { toasts, dismissToast } = useTracking();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[1200] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2.5 sm:right-5 sm:bottom-5"
    >
      {toasts.map((toast) => {
        const meta = styleMap[toast.type];
        const Icon = meta.Icon;
        return (
          <div
            key={toast.id}
            className={cn(
              'pointer-events-auto flex items-start gap-3 rounded-2xl border p-3.5 shadow-lg transition-all',
              meta.container
            )}
          >
            <div
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl',
                meta.iconWrap
              )}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Đóng thông báo"
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
