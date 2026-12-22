'use client';

import React from 'react';
import { Phone } from 'lucide-react';
import {
  CallTargetInfo,
  useVoiceCall,
} from '@/components/call/VoiceCallProvider';
import { cn, formatPhone } from '@/lib/utils';

interface QuickCallButtonProps {
  target: CallTargetInfo;
  label?: string;
  showPhone?: boolean;
  variant?: 'primary' | 'dark' | 'subtle' | 'inline';
  className?: string;
}

export function QuickCallButton({
  target,
  label,
  showPhone = true,
  variant = 'subtle',
  className,
}: QuickCallButtonProps) {
  const { openCallSheet } = useVoiceCall();

  const text = label
    ? showPhone
      ? `${label} (${formatPhone(target.phone)})`
      : label
    : formatPhone(target.phone);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openCallSheet(target);
      }}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-bold transition',
        variant === 'primary' &&
          'min-h-11 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700',
        variant === 'dark' &&
          'min-h-11 rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800',
        variant === 'subtle' &&
          'rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800 hover:bg-emerald-100',
        variant === 'inline' &&
          'text-xs font-semibold text-blue-700 hover:text-blue-900 hover:underline',
        className
      )}
    >
      <Phone className="h-3.5 w-3.5 shrink-0" />
      <span>{text}</span>
    </button>
  );
}
