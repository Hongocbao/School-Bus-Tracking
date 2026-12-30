'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  Footprints,
  Headphones,
  LocateFixed,
  MapPin,
  Radio,
  Route as RouteIcon,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import { BusMap } from '@/components/map/BusMap';
import { Modal } from '@/components/ui/Modal';
import { ContactSupportPanel } from '@/components/support/ContactSupportPanel';
import {
  findMatchingRoutesAndStops,
  GeocodedPlace,
  QUICK_PICKUP_AREAS,
  RouteMatchResult,
  searchPickupLocation,
  toLiveBusCode,
  trackingStore,
} from '@/services';
import { GeoPoint, RouteShift } from '@/types';
import { cn } from '@/lib/utils';

interface RoutePickupFinderProps {
  /** Chế độ nhúng trong Modal Đăng ký Phụ huynh */
  embedded?: boolean;
  /** Địa chỉ khởi tạo từ ô nhập địa chỉ của form Đăng ký */
  initialQuery?: string;
  /** Callback khi người dùng chọn 1 tuyến + trạm trong chế độ nhúng */
  onSelectRouteStop?: (payload: {
    routeId: string;
    stopId: string;
    addressLabel?: string;
  }) => void;
}

export function RoutePickupFinder({
  embedded = false,
  initialQuery = '',
  onSelectRouteStop,
}: RoutePickupFinderProps) {
  const router = useRouter();
  const { session } = useAuth();
  const { snapshot, updateStudent, pushToast } = useTracking();
  const [savingMatchId, setSavingMatchId] = useState<string | null>(null);

  const parentChild = useMemo(() => {
    if (!session || session.role !== 'parent') return null;
    const phoneDigits = session.parentPhone?.replace(/\D/g, '') ?? '';
    return (
      snapshot.students.find(
        (s) =>
          Boolean(session.studentIds?.includes(s.id)) ||
          (Boolean(phoneDigits) &&
            s.parentPhone.replace(/\D/g, '') === phoneDigits)
      ) ?? null
    );
  }, [session, snapshot.students]);

  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState<GeocodedPlace[]>(
    []
  );
  const [userPoint, setUserPoint] = useState<GeoPoint | null>({
    lat: 10.8018,
    lng: 106.7146,
  });
  const [pickedLabel, setPickedLabel] = useState(
    'HUTECH – Điện Biên Phủ, Bình Thạnh'
  );
  const [pickOnMap, setPickOnMap] = useState(true);
  const [locating, setLocating] = useState(false);
  const [consultContextNote, setConsultContextNote] = useState<string | null>(
    null
  );

  // Nếu mở ở chế độ nhúng kèm địa chỉ đã gõ sẵn, tự động định vị để tọa độ khớp với chữ hiển thị
  useEffect(() => {
    const clean = initialQuery.trim();
    if (!clean) return;
    let active = true;
    void searchPickupLocation(clean, snapshot.stops).then((places) => {
      if (!active || places.length === 0) return;
      const top = places[0];
      setUserPoint({ lat: top.lat, lng: top.lng });
      setPickedLabel(top.label);
    });
    return () => {
      active = false;
    };
    // Chỉ chạy khi khởi tạo với initialQuery mới
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  // Bộ lọc khung giờ & bán kính đón
  const [timeFrom, setTimeFrom] = useState('06:15');
  const [timeTo, setTimeTo] = useState('07:15');
  const [shiftFilter, setShiftFilter] = useState<'all' | RouteShift>('all');
  const [maxRadiusKm, setMaxRadiusKm] = useState<number>(2);
  const [highlightedStopId, setHighlightedStopId] = useState<string | null>(
    null
  );
  const [consultOpen, setConsultOpen] = useState(false);

  // Tự động gợi ý địa điểm khi người dùng gõ trên /find-route (debounce 350ms)
  useEffect(() => {
    const clean = query.trim();
    if (clean.length < 2 || clean === pickedLabel) {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void searchPickupLocation(clean, snapshot.stops).then((places) => {
        if (active) setSearchSuggestions(places);
      });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, pickedLabel, snapshot.stops]);

  const matches: RouteMatchResult[] = useMemo(() => {
    return findMatchingRoutesAndStops({
      routes: snapshot.routes,
      stops: snapshot.stops,
      buses: snapshot.buses,
      students: snapshot.students,
      userPoint,
      addressQuery: query,
      timeFrom,
      timeTo,
      shiftFilter,
      maxRadiusKm,
    });
  }, [
    snapshot.routes,
    snapshot.stops,
    snapshot.buses,
    snapshot.students,
    userPoint,
    query,
    timeFrom,
    timeTo,
    shiftFilter,
    maxRadiusKm,
  ]);

  const boardableCount = useMemo(
    () => matches.filter((m) => m.canBoard).length,
    [matches]
  );

  const handleSearchAddress = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) {
      setSearchSuggestions(QUICK_PICKUP_AREAS.slice(0, 5));
      return;
    }
    setSearching(true);
    try {
      const places = await searchPickupLocation(query, snapshot.stops);
      setSearchSuggestions(places);
      if (places.length > 0) {
        const top = places[0];
        setUserPoint({ lat: top.lat, lng: top.lng });
        setPickedLabel(top.label);
        pushToast({
          type: 'success',
          title: 'Đã định vị khu vực đón',
          description: `Đang tính khoảng cách các tuyến xe đi qua gần ${top.label}.`,
        });
      } else {
        pushToast({
          type: 'info',
          title: 'Không tìm thấy tên đường chính xác',
          description:
            'Bạn hãy nhấp trực tiếp lên bản đồ OpenStreetMap để chấm vị trí nhà/điểm đón.',
        });
      }
    } finally {
      setSearching(false);
    }
  };

  const handleSelectPlace = (place: GeocodedPlace) => {
    setQuery(place.label);
    setPickedLabel(place.label);
    setUserPoint({ lat: place.lat, lng: place.lng });
    setSearchSuggestions([]);
  };

  const handleUseMyGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      pushToast({
        type: 'error',
        title: 'Trình duyệt không hỗ trợ định vị GPS',
        description:
          'Vui lòng nhập tên đường hoặc chấm trực tiếp vị trí nhà lên bản đồ.',
      });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const pt = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        setUserPoint(pt);
        setPickedLabel(
          `Vị trí GPS của bạn (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`
        );
        setSearchSuggestions([]);
        pushToast({
          type: 'success',
          title: 'Đã lấy vị trí hiện tại của bạn',
          description: 'Hệ thống đã tự xếp hạng các chuyến xe đi qua gần bạn nhất.',
        });
      },
      () => {
        setLocating(false);
        pushToast({
          type: 'error',
          title: 'Không thể đọc GPS thiết bị',
          description:
            'Hãy cấp quyền Vị trí hoặc nhấp trực tiếp lên bản đồ để chọn điểm đón.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleChooseRouteStop = async (match: RouteMatchResult) => {
    if (onSelectRouteStop) {
      onSelectRouteStop({
        routeId: match.route.id,
        stopId: match.nearestStop.id,
        addressLabel: pickedLabel,
      });
      return;
    }

    if (session?.role === 'parent' && parentChild) {
      const isAlreadySame =
        parentChild.routeId === match.route.id &&
        parentChild.stopId === match.nearestStop.id;
      if (isAlreadySame) {
        router.push('/parent');
        return;
      }

      const canApplyDirectly =
        match.route.id === parentChild.routeId ||
        (Boolean(match.bus) && match.availableSeats > 0);

      if (canApplyDirectly) {
        setSavingMatchId(match.route.id);
        try {
          await updateStudent(parentChild.id, {
            studentCode: parentChild.studentCode,
            fullName: parentChild.fullName,
            grade: parentChild.grade,
            parentName: parentChild.parentName,
            parentPhone: parentChild.parentPhone,
            routeId: match.route.id,
            stopId: match.nearestStop.id,
            attendanceStatus: parentChild.attendanceStatus,
            notes: parentChild.notes,
          });
          await trackingStore.flushSnapshotToServer();
          if (typeof window !== 'undefined' && match.bus) {
            try {
              window.localStorage.setItem(
                `school_bus_selected_stop_v1_${toLiveBusCode(match.bus.id)}`,
                match.nearestStop.id
              );
            } catch {
              // ignore
            }
          }
          pushToast({
            type: 'success',
            title: `Đã lưu tuyến ${match.route.code} & trạm đón cho bé ${parentChild.fullName}`,
            description: `Trạm ${match.nearestStop.orderIndex}: ${match.nearestStop.name} (${match.scheduledTime}) đã cập nhật lên màn hình theo dõi.`,
          });
          router.push('/parent');
          return;
        } finally {
          setSavingMatchId(null);
        }
      }
    }

    if (session) {
      setConsultContextNote(
        `Tuyến ${match.route.code} (${match.route.name}) • Trạm ${match.nearestStop.orderIndex}: ${match.nearestStop.name} (${match.scheduledTime})`
      );
      setConsultOpen(true);
      return;
    }

    const params = new URLSearchParams({
      mode: 'register',
      role: 'parent',
      routeId: match.route.id,
      stopId: match.nearestStop.id,
      address: pickedLabel,
    });
    router.push(`/login?${params.toString()}`);
  };

  const bestMatch = matches[0] ?? null;

  return (
    <div
      data-ai-section={embedded ? undefined : 'page-find-route'}
      data-ai-title={embedded ? undefined : 'Tìm tuyến xe gần nhà & Khung giờ đón'}
      className={cn(
        'w-full max-w-full space-y-5 overflow-x-hidden',
        !embedded && 'mx-auto max-w-[1520px] px-4 py-6 sm:px-6'
      )}
    >
      {/* Header */}
      {!embedded && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:flex-row lg:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-amber-400">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">
                  Tra cứu chuyến xe đi qua gần đường đón &amp; Khung giờ lên xe
                </h1>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  {boardableCount} chuyến phù hợp ngay
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                Nhập tên đường, bật GPS hoặc chấm trực tiếp vị trí nhà lên bản
                đồ để xem tuyến xe đi ngang qua, khoảng cách ra trạm, giờ đón và
                số chỗ còn trống có thể đăng ký lên xe.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setConsultOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              <Headphones className="h-3.5 w-3.5" />
              <span>Đề xuất mở trạm / Tư vấn</span>
            </button>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <span>Về cổng Đăng nhập</span>
              <ArrowRight className="h-3.5 w-3.5 text-amber-400" />
            </Link>
          </div>
        </div>
      )}

      {/* Thanh tìm kiếm đường + Bộ lọc khung giờ & bán kính */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <form
          onSubmit={(e) => void handleSearchAddress(e)}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nhập tên đường / khu vực đón (VD: Hàng Xanh, Điện Biên Phủ, Phú Mỹ Hưng, Phan Xích Long)..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-4 pl-10 text-xs font-medium text-slate-900 outline-none focus:border-amber-500 focus:bg-white sm:text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={searching}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Search className="h-3.5 w-3.5 text-amber-400" />
              <span>{searching ? 'Đang tìm...' : 'Tìm tuyến'}</span>
            </button>
            <button
              type="button"
              onClick={handleUseMyGps}
              disabled={locating}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <LocateFixed className="h-3.5 w-3.5 text-emerald-600" />
              <span>{locating ? 'Đang định vị...' : 'Vị trí tôi (GPS)'}</span>
            </button>
            <button
              type="button"
              onClick={() => setPickOnMap((v) => !v)}
              className={cn(
                'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition',
                pickOnMap
                  ? 'border-violet-500 bg-violet-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              )}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>{pickOnMap ? 'Đang bật chấm bản đồ' : 'Chấm bản đồ'}</span>
            </button>
          </div>
        </form>

        {/* Kết quả gợi ý địa điểm tìm thấy */}
        {searchSuggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-xs">
            <span className="font-bold text-amber-900">Chọn điểm đón:</span>
            {searchSuggestions.map((pl) => (
              <button
                key={`${pl.lat}-${pl.lng}-${pl.label}`}
                type="button"
                onClick={() => handleSelectPlace(pl)}
                className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:border-amber-400 hover:bg-amber-100"
              >
                <MapPin className="h-3 w-3 text-amber-600" />
                <span>{pl.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Khu vực chọn nhanh 1 chạm */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-bold text-slate-400">Khu vực nhanh:</span>
          {QUICK_PICKUP_AREAS.slice(0, 6).map((area) => (
            <button
              key={area.label}
              type="button"
              onClick={() => handleSelectPlace(area)}
              className={cn(
                'rounded-full border px-2.5 py-1 font-semibold transition',
                pickedLabel === area.label
                  ? 'border-slate-900 bg-slate-900 text-amber-400'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-400 hover:bg-amber-50'
              )}
            >
              {area.label.split(',')[0]}
            </button>
          ))}
        </div>

        {/* Bộ lọc Khung giờ muốn lên xe + Bán kính */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-4">
          <div className="min-w-0">
            <label
              htmlFor="finder-time-from"
              className="mb-1 block text-[11px] font-bold text-slate-600"
            >
              Khung giờ đón từ
            </label>
            <input
              id="finder-time-from"
              type="time"
              value={timeFrom}
              onChange={(e) => setTimeFrom(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 outline-none focus:border-amber-500 focus:bg-white"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="finder-time-to"
              className="mb-1 block text-[11px] font-bold text-slate-600"
            >
              Đến khung giờ
            </label>
            <input
              id="finder-time-to"
              type="time"
              value={timeTo}
              onChange={(e) => setTimeTo(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 outline-none focus:border-amber-500 focus:bg-white"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="finder-radius"
              className="mb-1 block text-[11px] font-bold text-slate-600"
            >
              Bán kính gần nhà
            </label>
            <select
              id="finder-radius"
              value={maxRadiusKm}
              onChange={(e) => setMaxRadiusKm(Number(e.target.value))}
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
            >
              <option value={0.5}>Trong 500 m</option>
              <option value={1}>Trong 1 km</option>
              <option value={2}>Trong 2 km</option>
              <option value={5}>Trong 5 km</option>
              <option value={15}>Toàn khu vực TP.HCM</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="finder-shift"
              className="mb-1 block text-[11px] font-bold text-slate-600"
            >
              Ca di chuyển
            </label>
            <select
              id="finder-shift"
              value={shiftFilter}
              onChange={(e) =>
                setShiftFilter(e.target.value as 'all' | RouteShift)
              }
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả ca</option>
              <option value="morning">Đón sáng đến trường</option>
              <option value="afternoon">Trả chiều về nhà</option>
            </select>
          </div>
        </div>
      </div>

      {/* Bố cục chính: Bản đồ chấm điểm đón (Trái) + Danh sách chuyến phù hợp (Phải) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Bản đồ OpenStreetMap */}
        <div className="min-w-0 space-y-2.5 xl:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
              <span className="flex min-w-0 max-w-full items-start gap-1.5 font-bold text-slate-800 sm:items-center">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 sm:mt-0" />
                <span className="min-w-0 break-words">
                  Điểm đón đang kiểm tra: <strong>{pickedLabel}</strong>
                </span>
              </span>
              {userPoint && (
                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                  {userPoint.lat.toFixed(5)}, {userPoint.lng.toFixed(5)}
                </span>
              )}
            </div>

            <BusMap
              buses={snapshot.buses}
              routes={snapshot.routes}
              stops={snapshot.stops}
              highlightedStopId={
                highlightedStopId ?? bestMatch?.nearestStop.id ?? null
              }
              pickMode={pickOnMap}
              pickHintText="Nhấp trực tiếp lên đường/vị trí nhà bạn để tìm chuyến xe đi ngang qua"
              pickedPoint={userPoint}
              onPickCoordinate={(pt) => {
                setUserPoint(pt);
                setPickedLabel(
                  `Điểm chọn trên bản đồ (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`
                );
                setSearchSuggestions([]);
              }}
              heightClassName={
                embedded ? 'h-[300px] sm:h-[360px]' : 'h-[400px] sm:h-[520px]'
              }
            />
          </div>
        </div>

        {/* Cột phải: Danh sách các tuyến đi qua gần nhất & có thể lên xe */}
        <div className="min-w-0 space-y-3 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <span>
                Kết quả kiểm tra chuyến xe ({matches.length} tuyến hoạt động)
              </span>
            </h2>
            <span className="text-[11px] font-bold text-emerald-700">
              {boardableCount} tuyến khớp khung giờ
            </span>
          </div>

          <div className="space-y-3">
            {matches.map((m, idx) => {
              const distText =
                m.stopDistanceMeters < 1000
                  ? `${m.stopDistanceMeters} m`
                  : `${m.stopDistanceKm.toFixed(2)} km`;
              const corridorText =
                m.routeCorridorMeters < 1000
                  ? `${m.routeCorridorMeters} m`
                  : `${(m.routeCorridorMeters / 1000).toFixed(2)} km`;

              return (
                <div
                  key={m.route.id}
                  onMouseEnter={() => setHighlightedStopId(m.nearestStop.id)}
                  className={cn(
                    'rounded-2xl border bg-white p-4 shadow-2xs transition',
                    m.canBoard && idx === 0
                      ? 'border-emerald-400 ring-2 ring-emerald-100'
                      : m.canBoard
                        ? 'border-emerald-200'
                        : 'border-slate-200'
                  )}
                >
                  {/* Tiêu đề tuyến + trạng thái phù hợp */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-mono text-xs font-extrabold text-white"
                        style={{ backgroundColor: m.route.color }}
                      >
                        {m.route.code}
                      </span>
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900">
                          {m.route.name}
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          {m.bus
                            ? `Xe ${m.bus.plateNumber} • TX. ${m.bus.driverName}`
                            : 'Đang phân bổ xe'}{' '}
                          • Ca {m.route.shift === 'morning' ? 'Sáng' : 'Chiều'}
                        </p>
                      </div>
                    </div>

                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold',
                        m.matchLevel === 'excellent'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : m.matchLevel === 'good'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                      )}
                    >
                      {m.canBoard && <CheckCircle2 className="h-3 w-3" />}
                      <span>{m.matchLabel}</span>
                    </span>
                  </div>

                  {/* Trạm gần nhất */}
                  <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 text-xs">
                    <p className="font-bold text-slate-900">
                      Trạm đón gần nhất: Trạm {m.nearestStop.orderIndex} —{' '}
                      {m.nearestStop.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {m.nearestStop.address}
                    </p>
                  </div>

                  {/* 3 chỉ số quan trọng: Khoảng cách, Khung giờ, Chỗ trống */}
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2">
                      <p className="flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-500">
                        <Footprints className="h-3 w-3 text-violet-600" />
                        Cách trạm
                      </p>
                      <p className="mt-0.5 font-mono text-sm font-extrabold text-slate-900">
                        {distText}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        ~{m.walkMinutes}p đi bộ
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2">
                      <p className="flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-500">
                        <Clock className="h-3 w-3 text-amber-600" />
                        Giờ xe qua
                      </p>
                      <p className="mt-0.5 font-mono text-sm font-extrabold text-amber-700">
                        {m.scheduledTime}
                      </p>
                      <p
                        className={cn(
                          'text-[10px] font-bold',
                          m.withinTimeWindow
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                        )}
                      >
                        {m.withinTimeWindow
                          ? 'Khớp giờ đón'
                          : `Lệch ${m.timeDiffMinutes} phút`}
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2">
                      <p className="flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-500">
                        <Users className="h-3 w-3 text-emerald-600" />
                        Chỗ trống
                      </p>
                      <p className="mt-0.5 font-mono text-sm font-extrabold text-emerald-700">
                        {m.availableSeats}/{m.capacity}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {m.availableSeats > 0 ? 'Có thể lên xe' : 'Hết chỗ'}
                      </p>
                    </div>
                  </div>

                  {userPoint && (
                    <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
                      <RouteIcon className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                      <span>
                        Hành lang tuyến đường đi ngang cách điểm bạn chọn khoảng{' '}
                        <strong className="font-mono text-slate-800">
                          {corridorText}
                        </strong>
                        .
                      </span>
                    </p>
                  )}

                  {/* Nút hành động */}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(() => {
                      const isCurrentForChild = Boolean(
                        parentChild &&
                          parentChild.routeId === m.route.id &&
                          parentChild.stopId === m.nearestStop.id
                      );
                      const canApplyParent = Boolean(
                        session?.role === 'parent' &&
                          parentChild &&
                          (m.route.id === parentChild.routeId ||
                            (Boolean(m.bus) && m.availableSeats > 0))
                      );
                      const busy = savingMatchId === m.route.id;

                      return (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleChooseRouteStop(m)}
                          className={cn(
                            'flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition disabled:opacity-60',
                            isCurrentForChild
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                              : m.canBoard || canApplyParent
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-slate-900 text-white hover:bg-slate-800'
                          )}
                        >
                          <BusIcon className="h-3.5 w-3.5" />
                          <span>
                            {embedded
                              ? 'Chọn tuyến & trạm này'
                              : busy
                                ? 'Đang lưu tuyến & trạm...'
                                : isCurrentForChild
                                  ? 'Đang là tuyến & trạm của bé — Mở theo dõi'
                                  : canApplyParent
                                    ? 'Lưu & chọn tuyến / trạm này cho bé'
                                    : session
                                      ? 'Đề xuất đổi sang tuyến & trạm này'
                                      : 'Đăng ký lên tuyến & trạm này'}
                          </span>
                        </button>
                      );
                    })()}

                    {!embedded && m.bus && (
                      <Link
                        href={`/track?bus=${encodeURIComponent(
                          toLiveBusCode(m.bus.id)
                        )}`}
                        className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <Radio className="h-3.5 w-3.5 text-rose-600" />
                        <span>Xem live</span>
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Gợi ý đề xuất mở trạm nếu chưa có chuyến nào khớp bán kính */}
          {boardableCount === 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950">
              <p className="font-extrabold">
                Chưa có chuyến xe nào khớp cả bán kính ({maxRadiusKm} km) và
                khung giờ ({timeFrom}–{timeTo})?
              </p>
              <p className="mt-1 leading-relaxed text-amber-900/90">
                Bạn có thể mở rộng bán kính / khung giờ ở trên, hoặc gửi yêu cầu
                đề xuất mở thêm điểm đón mới tới Văn phòng điều hành nhà trường.
              </p>
              {!embedded && (
                <button
                  type="button"
                  onClick={() => setConsultOpen(true)}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-amber-400 hover:bg-slate-800"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  <span>Gửi đề xuất mở trạm cho Admin</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {!embedded && (
        <Modal
          open={consultOpen}
          onClose={() => {
            setConsultOpen(false);
            setConsultContextNote(null);
          }}
          title="Đề xuất điểm đón mới & Tư vấn tuyến xe"
          subtitle={
            consultContextNote ?? `Điểm đón đang quan tâm: ${pickedLabel}`
          }
        >
          <ContactSupportPanel
            mode={session?.role === 'parent' ? 'parent' : 'guest'}
            compact
            onSuccess={() => {
              setConsultOpen(false);
              setConsultContextNote(null);
            }}
          />
        </Modal>
      )}
    </div>
  );
}
