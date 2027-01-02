'use client';

import React from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Gauge,
  MapPin,
  Sparkles,
} from 'lucide-react';
import { askAiAssistantPrompt } from '@/services';
import { RoadSegmentInfo, SpeedComplianceResult } from '@/types';
import { cn } from '@/lib/utils';

interface SpeedLimitWidgetProps {
  roadInfo: RoadSegmentInfo | null;
  loadingRoad?: boolean;
  compliance: SpeedComplianceResult;
  busPlate?: string;
  /** Giao diện nền tối (trong panel Telemetry Live) hay nền sáng (card Phụ huynh / Tài xế) */
  theme?: 'dark' | 'light';
  compact?: boolean;
}

/**
 * Biển báo tốc độ cho phép kiểu Google Maps (tròn viền đỏ nền trắng) kèm tên đường thật
 * và đánh giá vượt tốc / dưới tốc độ / dừng bất chợt giữa đường.
 */
export function SpeedLimitWidget({
  roadInfo,
  loadingRoad = false,
  compliance,
  busPlate = 'Xe buýt',
  theme = 'dark',
  compact = false,
}: SpeedLimitWidgetProps) {
  const isDark = theme === 'dark';
  const isDanger = compliance.severity === 'danger';
  const isWarning = compliance.severity === 'warning';

  const handleAskAiRoad = () => {
    const addr = roadInfo?.address || roadInfo?.roadName || 'vị trí hiện tại';
    const prompt =
      compliance.state === 'overspeed' || compliance.state === 'warning_overspeed'
        ? `Xe ${busPlate} đang chạy ${compliance.speedKmh} km/h trên đường ${addr} (giới hạn ${compliance.limitKmh} km/h — ${compliance.label}). Hướng dẫn cách xử lý an toàn ngay lúc này?`
        : compliance.state === 'unexpected_stop'
          ? `Xe ${busPlate} đang dừng bất chợt giữa đường tại ${addr} (${compliance.label}). Hãy phân tích địa điểm này và hướng dẫn cách kiểm tra/liên hệ an toàn?`
          : `Cho tôi biết chi tiết về địa điểm hiện tại của xe ${busPlate} tại "${addr}" (loại đường: ${roadInfo?.highwayLabel ?? 'đường đô thị'}, giới hạn tốc độ ${compliance.limitKmh} km/h, tốc độ xe ${compliance.speedKmh} km/h).`;
    askAiAssistantPrompt(prompt);
  };

  return (
    <div
      className={cn(
        'rounded-xl border p-3 transition',
        isDanger
          ? isDark
            ? 'border-rose-500/70 bg-rose-950/60'
            : 'border-rose-300 bg-rose-50'
          : isWarning
            ? isDark
              ? 'border-amber-500/60 bg-amber-950/40'
              : 'border-amber-300 bg-amber-50'
            : isDark
              ? 'border-slate-700/80 bg-slate-800/70'
              : 'border-slate-200 bg-slate-50'
      )}
    >
      <div className="flex items-center gap-3">
        {/* Biển báo giới hạn tốc độ tròn viền đỏ chuẩn Việt Nam / Google Maps */}
        <div
          title={`Tốc độ tối đa cho phép: ${compliance.limitKmh} km/h (${roadInfo?.sourceLabel ?? 'Chuẩn VN'})`}
          className={cn(
            'relative flex shrink-0 flex-col items-center justify-center rounded-full border-[4px] border-rose-600 bg-white text-slate-950 shadow-sm',
            compact ? 'h-12 w-12' : 'h-14 w-14',
            isDanger && 'animate-pulse ring-4 ring-rose-500/40'
          )}
        >
          <span
            className={cn(
              'font-mono font-black leading-none tracking-tighter',
              compact ? 'text-base' : 'text-lg'
            )}
          >
            {compliance.limitKmh}
          </span>
          <span className="mt-0.5 text-[7.5px] font-extrabold uppercase tracking-tight text-slate-500">
            km/h
          </span>
        </div>

        {/* Tên đường thật + Trạng thái tuân thủ tốc độ */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                isDanger
                  ? 'bg-rose-600 text-white'
                  : isWarning
                    ? 'bg-amber-500 text-slate-950'
                    : compliance.severity === 'ok'
                      ? isDark
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-emerald-100 text-emerald-800'
                      : isDark
                        ? 'bg-slate-700 text-slate-200'
                        : 'bg-slate-200 text-slate-700'
              )}
            >
              {isDanger || isWarning ? (
                <AlertTriangle className="h-2.5 w-2.5" />
              ) : (
                <Gauge className="h-2.5 w-2.5" />
              )}
              <span>{compliance.label}</span>
            </span>

            {roadInfo && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold',
                  roadInfo.speedLimitSource === 'admin_zone'
                    ? 'bg-violet-600 text-white'
                    : isDark
                      ? 'bg-slate-700/80 text-slate-300'
                      : 'bg-white text-slate-600 border border-slate-200'
                )}
              >
                {roadInfo.speedLimitSource === 'admin_zone'
                  ? 'Vùng Admin'
                  : roadInfo.speedLimitSource === 'osm_maxspeed'
                    ? 'OSM thật'
                    : 'TT38/2024'}
              </span>
            )}
          </div>

          <p
            className={cn(
              'mt-1 flex items-start gap-1 text-xs font-bold leading-snug',
              isDark ? 'text-white' : 'text-slate-900'
            )}
          >
            <MapPin
              className={cn(
                'mt-0.5 h-3.5 w-3.5 shrink-0',
                isDark ? 'text-amber-400' : 'text-amber-600'
              )}
            />
            <span className="line-clamp-2">
              {loadingRoad && !roadInfo
                ? 'Đang tra tên đường & tốc độ bản đồ...'
                : roadInfo?.address || roadInfo?.roadName || 'Chưa xác định đoạn đường'}
            </span>
          </p>

          {!compact && (
            <p
              className={cn(
                'mt-0.5 text-[10.5px] leading-snug',
                isDark ? 'text-slate-300' : 'text-slate-600'
              )}
            >
              {compliance.detail}
            </p>
          )}
        </div>
      </div>

      {/* Thanh thao tác nhanh: Hỏi AI về đoạn đường + Mở Google Maps */}
      {roadInfo && (
        <div
          className={cn(
            'mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[10.5px]',
            isDark ? 'border-slate-700/80' : 'border-slate-200/80'
          )}
        >
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>
            {roadInfo.highwayLabel}
            {roadInfo.minSpeedKmh
              ? ` • Tối thiểu ${roadInfo.minSpeedKmh} km/h`
              : ''}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleAskAiRoad}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold transition',
                isDark
                  ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                  : 'bg-slate-900 text-amber-400 hover:bg-slate-800'
              )}
            >
              <Sparkles className="h-3 w-3" />
              <span>Hỏi AI đoạn này</span>
            </button>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${roadInfo.lat},${roadInfo.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold transition',
                isDark
                  ? 'bg-slate-700/90 text-slate-200 hover:bg-slate-700'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              )}
            >
              <ExternalLink className="h-3 w-3" />
              <span>Google Maps</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
