'use client';

import dynamic from 'next/dynamic';
import type { BusMapProps } from './BusMapInner';

const DynamicBusMap = dynamic(() => import('./BusMapInner'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[480px] w-full items-center justify-center rounded-2xl border border-slate-200 bg-slate-100">
      <div className="flex flex-col items-center gap-2 text-slate-500">
        <div className="h-8 w-8 animate-spin rounded-full border-3 border-slate-300 border-t-amber-500" />
        <p className="text-sm font-medium">Đang tải bản đồ OpenStreetMap...</p>
      </div>
    </div>
  ),
});

export function BusMap(props: BusMapProps) {
  return <DynamicBusMap {...props} />;
}
