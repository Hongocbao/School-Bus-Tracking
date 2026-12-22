'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Bus as BusIcon,
  CheckCircle2,
  Clock,
  Crosshair,
  Edit2,
  Flag,
  Gauge,
  LocateFixed,
  MapPin,
  Navigation,
  Play,
  Plus,
  Radio,
  Route as RouteIcon,
  School,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useTracking } from '@/hooks/useTracking';
import {
  accountService,
  addMinutesToHHmm,
  estimateRouteStopSchedule,
  fetchRoadRouteOptions,
  GeocodedPlace,
  haversineDistanceKm,
  reverseGeocodePoint,
  RoadRouteOption,
  searchPickupLocation,
  toLiveBusCode,
} from '@/services';
import {
  Bus,
  BusRoute,
  GeoPoint,
  RouteAlternativePath,
  RouteFormInput,
  RouteShift,
  Stop,
  StopFormInput,
} from '@/types';
import { cn, formatPhone } from '@/lib/utils';
import {
  extractFieldErrors,
  routeFormSchema,
  stopFormSchema,
} from '@/lib/validators';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { BusMap } from '@/components/map/BusMap';
import { QuickCallButton } from '@/components/call/QuickCallButton';
import { SCHOOL_INFO } from '@/data/mock';

const ROUTE_COLORS = [
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#0891B2',
];

const EMPTY_ROUTE_FORM: RouteFormInput = {
  code: '',
  name: '',
  description: '',
  color: '#2563EB',
  shift: 'morning',
  startTime: '06:30',
  endTime: '07:20',
  isActive: true,
};

interface DraftRouteStop {
  tempId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  scheduledTime: string;
  isOrigin: boolean;
  isSchool: boolean;
}

interface PendingPinInfo {
  lat: number;
  lng: number;
  name: string;
  address: string;
  resolving: boolean;
}

type BusAssignMode = 'none' | 'existing_bus' | 'new_bus_driver';

export function RouteStopManagement() {
  const { session } = useAuth();
  const {
    snapshot,
    tripRecords,
    registeredAccounts,
    createRoute,
    updateRoute,
    updateRouteWaypoints,
    deleteRoute,
    createStop,
    updateStop,
    deleteStop,
    createBus,
    updateBus,
    pushToast,
  } = useTracking();

  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    snapshot.routes[0]?.id ?? ''
  );
  const [planningSpeedKmh, setPlanningSpeedKmh] = useState<number>(26);

  // Chấm nhanh ngay trên bản đồ chính của tuyến đang xem
  const [mapQuickPickMode, setMapQuickPickMode] = useState<boolean>(true);
  const [mainPendingPin, setMainPendingPin] = useState<PendingPinInfo | null>(
    null
  );
  const [routingMain, setRoutingMain] = useState(false);

  // Modal tạo/sửa tuyến đường (có chấm bản đồ + lưu trạm / điểm đích + gán xe & tài xế mới đăng ký)
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<BusRoute | null>(null);
  const [routeForm, setRouteForm] = useState<RouteFormInput>(EMPTY_ROUTE_FORM);
  const [routeErrors, setRouteErrors] = useState<Record<string, string>>({});
  const [deletingRoute, setDeletingRoute] = useState<BusRoute | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);

  // Trạng thái chấm trạm & điểm đích trực tiếp trong Modal Tạo tuyến mới
  const [draftStops, setDraftStops] = useState<DraftRouteStop[]>([]);
  const [draftPin, setDraftPin] = useState<PendingPinInfo | null>(null);
  const [draftMapQuery, setDraftMapQuery] = useState('');
  const [draftSearching, setDraftSearching] = useState(false);
  const [draftSearchResults, setDraftSearchResults] = useState<GeocodedPlace[]>(
    []
  );
  // Các phương án tuyến đường bám phố thực tế (Tuyến chính nét đậm & Tuyến phụ nét nhạt kiểu Google Maps)
  const [draftRoadOptions, setDraftRoadOptions] = useState<RoadRouteOption[]>(
    []
  );
  const [selectedDraftRoadId, setSelectedDraftRoadId] = useState<string>('');
  const [routingDraft, setRoutingDraft] = useState(false);

  // Tìm kiếm địa chỉ trong Modal Thêm/Sửa trạm dừng
  const [stopMapQuery, setStopMapQuery] = useState('');
  const [stopSearching, setStopSearching] = useState(false);
  const [stopSearchResults, setStopSearchResults] = useState<GeocodedPlace[]>(
    []
  );

  // Trạng thái gán xe buýt / tài xế mới đăng ký ngay khi tạo tuyến
  const [busAssignMode, setBusAssignMode] = useState<BusAssignMode>('none');
  const [selectedExistingBusId, setSelectedExistingBusId] = useState<string>('');
  const [selectedRegDriverId, setSelectedRegDriverId] = useState<string>('');
  const [newBusPlate, setNewBusPlate] = useState('');
  const [newBusName, setNewBusName] = useState('');
  const [newBusDriverName, setNewBusDriverName] = useState('');
  const [newBusDriverPhone, setNewBusDriverPhone] = useState('');
  const [newBusCapacity, setNewBusCapacity] = useState<number>(16);

  // Modal gán nhanh xe / tài xế mới đăng ký cho tuyến ĐÃ CÓ
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignModeExisting, setAssignModeExisting] = useState<
    'existing_bus' | 'new_bus_driver'
  >('new_bus_driver');
  const [assignBusId, setAssignBusId] = useState('');
  const [assignRegDriverId, setAssignRegDriverId] = useState('');
  const [assignPlate, setAssignPlate] = useState('');
  const [assignDriverName, setAssignDriverName] = useState('');
  const [assignDriverPhone, setAssignDriverPhone] = useState('');
  const [assignCapacity, setAssignCapacity] = useState<number>(16);
  const [assigningBus, setAssigningBus] = useState(false);

  // Modal thêm/sửa trạm dừng
  const [stopModalOpen, setStopModalOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<Stop | null>(null);
  const [stopForm, setStopForm] = useState<StopFormInput>({
    routeId: '',
    name: '',
    address: '',
    lat: SCHOOL_INFO.lat,
    lng: SCHOOL_INFO.lng,
    orderIndex: 1,
    scheduledTime: '06:45',
    isSchool: false,
  });
  const [stopErrors, setStopErrors] = useState<Record<string, string>>({});
  const [deletingStop, setDeletingStop] = useState<Stop | null>(null);

  const selectedRoute =
    snapshot.routes.find((r) => r.id === selectedRouteId) ??
    snapshot.routes[0] ??
    null;

  const routeStops = useMemo(() => {
    if (!selectedRoute) return [];
    return snapshot.stops
      .filter((s) => s.routeId === selectedRoute.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [snapshot.stops, selectedRoute]);

  const routeBuses = useMemo(() => {
    if (!selectedRoute) return [];
    return snapshot.buses.filter((b) => b.routeId === selectedRoute.id);
  }, [snapshot.buses, selectedRoute]);

  // Danh sách Tài xế mới đăng ký (chờ duyệt hoặc đã duyệt) để Admin gắn ngay vào tuyến mới
  const registeredDrivers = useMemo(
    () =>
      registeredAccounts.filter(
        (a) => a.role === 'driver' && a.status !== 'rejected' && a.status !== 'suspended'
      ),
    [registeredAccounts]
  );

  // Tốc độ trung bình đo được từ lịch sử các chuyến gần nhất của tuyến này
  const measuredRouteSpeedKmh = useMemo(() => {
    if (!selectedRoute) return null;
    const matched = tripRecords.filter(
      (t) => t.routeId === selectedRoute.id && t.avgSpeedKmh >= 6
    );
    if (matched.length === 0) return null;
    const avg =
      matched.reduce((sum, t) => sum + t.avgSpeedKmh, 0) / matched.length;
    return Number(avg.toFixed(1));
  }, [selectedRoute, tripRecords]);

  // Bảng ước lượng khoảng cách & thời gian giữa các trạm theo tốc độ thiết lập / tốc độ đo
  const routeScheduleEstimate = useMemo(() => {
    if (!selectedRoute || routeStops.length === 0) {
      return { totalDistanceKm: 0, totalMinutes: 0, items: [] };
    }
    return estimateRouteStopSchedule(
      routeStops,
      selectedRoute.startTime || '06:30',
      planningSpeedKmh
    );
  }, [selectedRoute, routeStops, planningSpeedKmh]);

  const scheduleItemByStopId = useMemo(
    () => new Map(routeScheduleEstimate.items.map((i) => [i.stopId, i])),
    [routeScheduleEstimate.items]
  );

  // Dự tính nhanh ETA khi Admin chấm 1 điểm trên bản đồ chính
  const mainPinEtaPreview = useMemo(() => {
    if (!mainPendingPin || !selectedRoute || routeStops.length === 0) {
      return null;
    }
    const prev = routeStops[routeStops.length - 1];
    const segKm =
      haversineDistanceKm(
        { lat: prev.lat, lng: prev.lng },
        { lat: mainPendingPin.lat, lng: mainPendingPin.lng }
      ) * 1.22;
    const minutes = Math.max(
      1,
      Math.round((segKm / Math.max(10, planningSpeedKmh)) * 60)
    );
    const suggestedTime = addMinutesToHHmm(
      prev.scheduledTime || selectedRoute.startTime,
      minutes
    );
    return {
      prevStopName: prev.name,
      distanceKm: Number(segKm.toFixed(2)),
      minutes,
      suggestedTime,
    };
  }, [mainPendingPin, selectedRoute, routeStops, planningSpeedKmh]);

  // Dự tính nhanh ETA khi Admin chấm trạm mới trong Modal Tạo tuyến mới
  const draftPinEtaPreview = useMemo(() => {
    if (!draftPin) return null;
    const pickupDrafts = draftStops.filter((s) => !s.isSchool);
    const prev = pickupDrafts[pickupDrafts.length - 1];
    if (!prev) {
      return {
        prevStopName: null,
        distanceKm: 0,
        minutes: 0,
        suggestedTime: routeForm.startTime || '06:30',
      };
    }
    const segKm =
      haversineDistanceKm(
        { lat: prev.lat, lng: prev.lng },
        { lat: draftPin.lat, lng: draftPin.lng }
      ) * 1.22;
    const minutes = Math.max(
      1,
      Math.round((segKm / Math.max(10, planningSpeedKmh)) * 60)
    );
    const suggestedTime = addMinutesToHHmm(
      prev.scheduledTime || routeForm.startTime || '06:30',
      minutes
    );
    return {
      prevStopName: prev.name,
      distanceKm: Number(segKm.toFixed(2)),
      minutes,
      suggestedTime,
    };
  }, [draftPin, draftStops, routeForm.startTime, planningSpeedKmh]);

  // Sắp xếp chuẩn: Điểm xuất bến (1) -> Trạm đón trung gian (2, 3...) -> Điểm đích đến (cuối)
  const orderedDraftStops = useMemo(() => {
    const origins = draftStops.filter((s) => s.isOrigin);
    const pickups = draftStops.filter((s) => !s.isOrigin && !s.isSchool);
    const dests = draftStops.filter((s) => s.isSchool);
    return [...origins, ...pickups, ...dests];
  }, [draftStops]);

  const draftStopsCoordsKey = useMemo(
    () =>
      orderedDraftStops
        .map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`)
        .join('|'),
    [orderedDraftStops]
  );

  // Tự động dò đường bám sát đường phố thật qua OSRM (Tuyến chính + Tuyến phụ) mỗi khi có >= 2 điểm
  useEffect(() => {
    if (!routeModalOpen || editingRoute) return;
    if (orderedDraftStops.length < 2) {
      setDraftRoadOptions([]);
      setSelectedDraftRoadId('');
      setRoutingDraft(false);
      return;
    }

    let active = true;
    setRoutingDraft(true);
    const pts = orderedDraftStops.map((s) => ({ lat: s.lat, lng: s.lng }));
    void fetchRoadRouteOptions(pts, planningSpeedKmh)
      .then((options) => {
        if (!active) return;
        setDraftRoadOptions(options);
        if (options.length > 0) {
          setSelectedDraftRoadId(options[0].id);
          const estEnd = addMinutesToHHmm(
            routeForm.startTime || '06:30',
            options[0].durationMin
          );
          setRouteForm((prev) => ({ ...prev, endTime: estEnd }));
        }
      })
      .finally(() => {
        if (active) setRoutingDraft(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftStopsCoordsKey, routeModalOpen, editingRoute, planningSpeedKmh]);

  const activeDraftRoad = useMemo(
    () =>
      draftRoadOptions.find((o) => o.id === selectedDraftRoadId) ??
      draftRoadOptions[0] ??
      null,
    [draftRoadOptions, selectedDraftRoadId]
  );

  const alternativeDraftRoads: RouteAlternativePath[] = useMemo(
    () =>
      draftRoadOptions
        .filter((o) => o.id !== activeDraftRoad?.id)
        .map((o) => ({
          id: o.id,
          label: o.label,
          summary: o.summary,
          distanceKm: o.distanceKm,
          durationMin: o.durationMin,
          waypoints: o.waypoints,
        })),
    [draftRoadOptions, activeDraftRoad]
  );

  // Chuyển danh sách draftStops sang Route/Stop tạm (bám sát đường phố thật + tuyến phụ nét nhạt)
  const draftMapPreview = useMemo(() => {
    const ordered = orderedDraftStops;
    const previewStops: Stop[] = ordered.map((d, idx) => ({
      id: d.tempId,
      routeId: 'draft-route',
      name: d.name,
      address: d.address,
      lat: d.lat,
      lng: d.lng,
      orderIndex: idx + 1,
      scheduledTime: d.scheduledTime,
      isOrigin: d.isOrigin,
      isSchool: d.isSchool,
    }));
    const snappedWaypoints =
      activeDraftRoad && activeDraftRoad.waypoints.length >= 2
        ? activeDraftRoad.waypoints
        : ordered.map((s) => ({ lat: s.lat, lng: s.lng }));
    const previewRoutes: BusRoute[] =
      ordered.length >= 2
        ? [
            {
              id: 'draft-route',
              code: routeForm.code || 'MỚI',
              name: routeForm.name || 'Lộ trình đang thiết lập',
              description: routeForm.description,
              color: routeForm.color,
              shift: routeForm.shift,
              startTime: routeForm.startTime,
              endTime: routeForm.endTime,
              isActive: true,
              waypoints: snappedWaypoints,
            },
          ]
        : [];
    return { previewStops, previewRoutes, ordered };
  }, [orderedDraftStops, routeForm, activeDraftRoad]);

  // Ước lượng trực tiếp ngay khi Admin chấm tọa độ trạm mới trên bản đồ trong modal Sửa/Thêm trạm
  const draftStopEtaPreview = useMemo(() => {
    if (!selectedRoute || routeStops.length === 0) return null;
    const prevStop =
      routeStops
        .filter(
          (s) => s.id !== editingStop?.id && s.orderIndex < stopForm.orderIndex
        )
        .sort((a, b) => b.orderIndex - a.orderIndex)[0] ??
      routeStops[routeStops.length - 1];
    if (!prevStop) return null;
    const segKm =
      haversineDistanceKm(
        { lat: prevStop.lat, lng: prevStop.lng },
        { lat: stopForm.lat, lng: stopForm.lng }
      ) * 1.22;
    const minutes = Math.max(
      1,
      Math.round((segKm / Math.max(10, planningSpeedKmh)) * 60)
    );
    const suggestedTime = addMinutesToHHmm(
      prevStop.scheduledTime || selectedRoute.startTime,
      minutes
    );
    return {
      prevStopName: prevStop.name,
      distanceKm: Number(segKm.toFixed(2)),
      minutes,
      suggestedTime,
    };
  }, [
    selectedRoute,
    routeStops,
    editingStop?.id,
    stopForm.orderIndex,
    stopForm.lat,
    stopForm.lng,
    planningSpeedKmh,
  ]);

  // Chấm điểm trên bản đồ chính -> tự tra địa chỉ OpenStreetMap miễn phí
  const handlePickOnMainMap = (pt: GeoPoint) => {
    const initial: PendingPinInfo = {
      lat: pt.lat,
      lng: pt.lng,
      name: `Điểm chấm (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`,
      address: `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`,
      resolving: true,
    };
    setMainPendingPin(initial);
    void reverseGeocodePoint(pt.lat, pt.lng).then((geo) => {
      setMainPendingPin((cur) => {
        if (!cur || cur.lat !== pt.lat || cur.lng !== pt.lng) return cur;
        return {
          ...cur,
          name: geo?.name ?? cur.name,
          address: geo?.address ?? cur.address,
          resolving: false,
        };
      });
    });
  };

  // Chấm điểm trong Modal Tạo tuyến đường mới
  const handlePickInCreateRouteModal = (pt: GeoPoint) => {
    const initial: PendingPinInfo = {
      lat: pt.lat,
      lng: pt.lng,
      name: `Điểm chấm (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`,
      address: `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`,
      resolving: true,
    };
    setDraftPin(initial);
    void reverseGeocodePoint(pt.lat, pt.lng).then((geo) => {
      setDraftPin((cur) => {
        if (!cur || cur.lat !== pt.lat || cur.lng !== pt.lng) return cur;
        return {
          ...cur,
          name: geo?.name ?? cur.name,
          address: geo?.address ?? cur.address,
          resolving: false,
        };
      });
    });
  };

  // Tự động gợi ý địa điểm khi Admin gõ tên đường / KTX / trường học trong Modal Tạo tuyến mới
  useEffect(() => {
    if (!routeModalOpen || editingRoute) return;
    const clean = draftMapQuery.trim();
    if (clean.length < 2) {
      setDraftSearchResults([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setDraftSearching(true);
      void searchPickupLocation(clean, snapshot.stops)
        .then((places) => {
          if (active) setDraftSearchResults(places);
        })
        .finally(() => {
          if (active) setDraftSearching(false);
        });
    }, 320);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [draftMapQuery, routeModalOpen, editingRoute, snapshot.stops]);

  // Tự động gợi ý địa điểm khi Admin gõ tìm đường trong Modal Thêm/Sửa trạm
  useEffect(() => {
    if (!stopModalOpen) return;
    const clean = stopMapQuery.trim();
    if (clean.length < 2) {
      setStopSearchResults([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setStopSearching(true);
      void searchPickupLocation(clean, snapshot.stops)
        .then((places) => {
          if (active) setStopSearchResults(places);
        })
        .finally(() => {
          if (active) setStopSearching(false);
        });
    }, 320);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [stopMapQuery, stopModalOpen, snapshot.stops]);

  const selectDraftPlace = (pl: GeocodedPlace) => {
    const cleanName = pl.name?.trim() || pl.label.split('—')[0]?.split(',')[0]?.trim() || pl.label;
    const cleanAddr = pl.address?.trim() || pl.label;
    setDraftPin({
      lat: pl.lat,
      lng: pl.lng,
      name: cleanName,
      address: cleanAddr,
      resolving: false,
    });
    setDraftSearchResults([]);
  };

  const selectStopPlace = (pl: GeocodedPlace) => {
    const cleanName = pl.name?.trim() || pl.label.split('—')[0]?.split(',')[0]?.trim() || pl.label;
    const cleanAddr = pl.address?.trim() || pl.label;
    setStopForm((prev) => ({
      ...prev,
      lat: pl.lat,
      lng: pl.lng,
      name: cleanName,
      address: cleanAddr,
    }));
    setStopErrors((p) => ({ ...p, name: '', address: '' }));
    setStopSearchResults([]);
  };

  const handleSearchInCreateModal = async () => {
    if (!draftMapQuery.trim()) return;
    setDraftSearching(true);
    try {
      const places = await searchPickupLocation(draftMapQuery, snapshot.stops);
      setDraftSearchResults(places);
      if (places.length > 0) {
        const top = places[0];
        const cleanName =
          top.name?.trim() ||
          top.label.split('—')[0]?.split(',')[0]?.trim() ||
          top.label;
        setDraftPin({
          lat: top.lat,
          lng: top.lng,
          name: cleanName,
          address: top.address?.trim() || top.label,
          resolving: false,
        });
      } else {
        pushToast({
          type: 'info',
          title: 'Không tìm thấy địa điểm khớp chính xác',
          description:
            'Hãy thử gõ ngắn gọn hơn (VD: Ký túc xá Khu A, HUTECH, Thủ Đức) hoặc chấm trực tiếp lên bản đồ.',
        });
      }
    } finally {
      setDraftSearching(false);
    }
  };

  const handleSearchInStopModal = async () => {
    if (!stopMapQuery.trim()) return;
    setStopSearching(true);
    try {
      const places = await searchPickupLocation(stopMapQuery, snapshot.stops);
      setStopSearchResults(places);
      if (places.length > 0) {
        selectStopPlace(places[0]);
      } else {
        pushToast({
          type: 'info',
          title: 'Không tìm thấy địa điểm khớp chính xác',
          description: 'Hãy chấm trực tiếp vị trí trạm lên bản đồ bên dưới.',
        });
      }
    } finally {
      setStopSearching(false);
    }
  };

  const handleUseMyGpsInCreateModal = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      pushToast({
        type: 'error',
        title: 'Thiết bị không hỗ trợ định vị GPS',
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handlePickInCreateRouteModal({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => {
        pushToast({
          type: 'error',
          title: 'Không đọc được vị trí GPS hiện tại',
          description: 'Hãy cấp quyền Vị trí hoặc chấm trực tiếp trên bản đồ.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Dò lại lộ trình bám đường phố thật (Tuyến chính nét đậm & Tuyến phụ nét nhạt) cho tuyến đang chọn
  const snapExistingRouteToRoads = async (
    targetRouteId: string,
    stopsOverride?: Stop[]
  ) => {
    const stopsList = (
      stopsOverride ??
      snapshot.stops.filter((s) => s.routeId === targetRouteId)
    )
      .slice()
      .sort((a, b) => a.orderIndex - b.orderIndex);
    if (stopsList.length < 2) return;

    setRoutingMain(true);
    try {
      const options = await fetchRoadRouteOptions(
        stopsList.map((s) => ({ lat: s.lat, lng: s.lng })),
        planningSpeedKmh
      );
      if (options.length > 0) {
        const primary = options[0];
        const alts: RouteAlternativePath[] = options.slice(1).map((o) => ({
          id: o.id,
          label: o.label,
          summary: o.summary,
          distanceKm: o.distanceKm,
          durationMin: o.durationMin,
          waypoints: o.waypoints,
        }));
        await updateRouteWaypoints(targetRouteId, primary.waypoints, alts);
      }
    } finally {
      setRoutingMain(false);
    }
  };

  // Đổi 1 Tuyến phụ (nét nhạt) lên làm Tuyến chính (nét đậm) ngay trên bản đồ chính
  const handlePromoteAlternativeOnMainRoute = async (altId: string) => {
    if (!selectedRoute?.alternativePaths?.length) return;
    const chosen = selectedRoute.alternativePaths.find((a) => a.id === altId);
    if (!chosen) return;
    const prevPrimaryAsAlt: RouteAlternativePath = {
      id: `prev-primary-${Date.now()}`,
      label: 'Tuyến dự phòng (Trước đó)',
      summary: 'Lộ trình trước khi đổi',
      distanceKm: routeScheduleEstimate.totalDistanceKm || chosen.distanceKm,
      durationMin: routeScheduleEstimate.totalMinutes || chosen.durationMin,
      waypoints: selectedRoute.waypoints,
    };
    const nextAlts = [
      ...selectedRoute.alternativePaths.filter((a) => a.id !== altId),
      prevPrimaryAsAlt,
    ].slice(0, 2);
    await updateRouteWaypoints(selectedRoute.id, chosen.waypoints, nextAlts);
  };

  const commitDraftPin = (kind: 'origin' | 'pickup' | 'destination') => {
    if (!draftPin) return;
    const pickupCount = draftStops.filter(
      (s) => !s.isOrigin && !s.isSchool
    ).length;
    const isOrigin = kind === 'origin';
    const isSchool = kind === 'destination';
    const suggestedTime = isOrigin
      ? routeForm.startTime || '06:30'
      : (draftPinEtaPreview?.suggestedTime ??
        (isSchool ? routeForm.endTime : routeForm.startTime));

    const newItem: DraftRouteStop = {
      tempId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name:
        draftPin.name.trim() ||
        (isOrigin
          ? 'Điểm bắt đầu xuất bến'
          : isSchool
            ? 'Điểm đích đến cuối tuyến'
            : `Trạm đón ${pickupCount + 1}`),
      address:
        draftPin.address.trim() ||
        `${draftPin.lat.toFixed(5)}, ${draftPin.lng.toFixed(5)}`,
      lat: draftPin.lat,
      lng: draftPin.lng,
      scheduledTime: suggestedTime,
      isOrigin,
      isSchool,
    };

    setDraftStops((prev) => {
      if (isOrigin) {
        return [newItem, ...prev.filter((s) => !s.isOrigin)];
      }
      if (isSchool) {
        return [...prev.filter((s) => !s.isSchool), newItem];
      }
      const origins = prev.filter((s) => s.isOrigin);
      const pickups = prev.filter((s) => !s.isOrigin && !s.isSchool);
      const dests = prev.filter((s) => s.isSchool);
      return [...origins, ...pickups, newItem, ...dests];
    });

    if (isSchool && suggestedTime) {
      setRouteForm((prev) => ({ ...prev, endTime: suggestedTime }));
    }
    setDraftPin(null);
  };

  const addDefaultSchoolDestination = () => {
    const destItem: DraftRouteStop = {
      tempId: `draft-school-${Date.now()}`,
      name: SCHOOL_INFO.name,
      address: SCHOOL_INFO.address,
      lat: SCHOOL_INFO.lat,
      lng: SCHOOL_INFO.lng,
      scheduledTime: routeForm.endTime || '07:20',
      isOrigin: false,
      isSchool: true,
    };
    setDraftStops((prev) => [...prev.filter((s) => !s.isSchool), destItem]);
  };

  const applyRegisteredDriverToForm = (
    driverId: string,
    target: 'create' | 'assign'
  ) => {
    const acc = registeredDrivers.find((d) => d.id === driverId);
    if (target === 'create') {
      setSelectedRegDriverId(driverId);
      if (acc) {
        setNewBusDriverName(acc.displayName);
        setNewBusDriverPhone(acc.phone);
        setNewBusPlate(
          acc.driverProfile?.proposedPlateNumber ||
            `51B-${Math.floor(100 + Math.random() * 899)}.${Math.floor(10 + Math.random() * 89)}`
        );
        setNewBusCapacity(acc.driverProfile?.licenseClass === 'E' ? 29 : 16);
        setNewBusName(
          `Xe Sao Mai ${String(snapshot.buses.length + 1).padStart(2, '0')}`
        );
      }
    } else {
      setAssignRegDriverId(driverId);
      if (acc) {
        setAssignDriverName(acc.displayName);
        setAssignDriverPhone(acc.phone);
        setAssignPlate(
          acc.driverProfile?.proposedPlateNumber ||
            `51B-${Math.floor(100 + Math.random() * 899)}.${Math.floor(10 + Math.random() * 89)}`
        );
        setAssignCapacity(acc.driverProfile?.licenseClass === 'E' ? 29 : 16);
      }
    }
  };

  const openCreateRoute = () => {
    setEditingRoute(null);
    const nextCode = `T0${snapshot.routes.length + 1}`;
    setRouteForm({
      ...EMPTY_ROUTE_FORM,
      code: nextCode,
      color: ROUTE_COLORS[snapshot.routes.length % ROUTE_COLORS.length],
    });
    setRouteErrors({});
    setDraftStops([]);
    setDraftPin(null);
    setDraftMapQuery('');
    setDraftSearchResults([]);
    setDraftRoadOptions([]);
    setSelectedDraftRoadId('');
    setBusAssignMode('none');
    setSelectedExistingBusId(snapshot.buses[0]?.id ?? '');
    setSelectedRegDriverId('');
    setNewBusPlate('');
    setNewBusName(
      `Xe Sao Mai ${String(snapshot.buses.length + 1).padStart(2, '0')}`
    );
    setNewBusDriverName('');
    setNewBusDriverPhone('');
    setNewBusCapacity(16);
    setRouteModalOpen(true);
  };

  const openEditRoute = (route: BusRoute) => {
    setEditingRoute(route);
    setRouteForm({
      code: route.code,
      name: route.name,
      description: route.description,
      color: route.color,
      shift: route.shift,
      startTime: route.startTime,
      endTime: route.endTime,
      isActive: route.isActive,
    });
    setRouteErrors({});
    setRouteModalOpen(true);
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = routeFormSchema.safeParse(routeForm);
    if (!parsed.success) {
      setRouteErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Dữ liệu tuyến đường chưa hợp lệ',
        description: 'Vui lòng kiểm tra lại các trường báo lỗi.',
      });
      return;
    }

    if (!editingRoute && busAssignMode === 'new_bus_driver') {
      if (!newBusPlate.trim() || !newBusDriverName.trim() || !newBusDriverPhone.trim()) {
        pushToast({
          type: 'error',
          title: 'Thiếu thông tin xe / tài xế',
          description:
            'Vui lòng chọn Tài xế mới đăng ký hoặc nhập đầy đủ Biển số, Tên và SĐT tài xế.',
        });
        return;
      }
    }

    setSavingRoute(true);
    try {
      if (editingRoute) {
        await updateRoute(editingRoute.id, parsed.data);
        setRouteModalOpen(false);
        return;
      }

      // Chuẩn hóa thứ tự: Điểm xuất bến -> Trạm đón trung gian -> Điểm đích cuối cùng
      const orderedDrafts = orderedDraftStops.map((d, idx) => ({
        name: d.name,
        address: d.address,
        lat: d.lat,
        lng: d.lng,
        orderIndex: idx + 1,
        scheduledTime: d.scheduledTime || parsed.data.startTime,
        isOrigin: d.isOrigin,
        isSchool: d.isSchool,
      }));

      // Đảm bảo lưu đường bám phố thật OSRM (nếu chưa kịp fetch xong trước khi bấm Lưu thì dò luôn)
      let primaryWaypoints = activeDraftRoad?.waypoints;
      let altPaths = alternativeDraftRoads;
      if (
        (!primaryWaypoints || primaryWaypoints.length < 2) &&
        orderedDrafts.length >= 2
      ) {
        const computed = await fetchRoadRouteOptions(
          orderedDrafts.map((s) => ({ lat: s.lat, lng: s.lng })),
          planningSpeedKmh
        );
        if (computed.length > 0) {
          primaryWaypoints = computed[0].waypoints;
          altPaths = computed.slice(1).map((o) => ({
            id: o.id,
            label: o.label,
            summary: o.summary,
            distanceKm: o.distanceKm,
            durationMin: o.durationMin,
            waypoints: o.waypoints,
          }));
        }
      }

      const createdRoute = await createRoute(parsed.data, {
        initialStops: orderedDrafts.length > 0 ? orderedDrafts : undefined,
        waypoints: primaryWaypoints,
        alternativePaths: altPaths,
      });
      setSelectedRouteId(createdRoute.id);

      // Gán xe buýt / tài xế mới đăng ký đi tuyến vừa tạo nếu Admin chọn
      if (busAssignMode === 'existing_bus' && selectedExistingBusId) {
        const bus = snapshot.buses.find((b) => b.id === selectedExistingBusId);
        if (bus) {
          await updateBus(bus.id, {
            plateNumber: bus.plateNumber,
            name: bus.name,
            capacity: bus.capacity,
            driverName: bus.driverName,
            driverPhone: bus.driverPhone,
            routeId: createdRoute.id,
            status: bus.status,
          });
        }
      } else if (busAssignMode === 'new_bus_driver') {
        const createdBus = await createBus({
          plateNumber: newBusPlate.trim().toUpperCase(),
          name:
            newBusName.trim() ||
            `Xe Sao Mai ${String(snapshot.buses.length + 1).padStart(2, '0')}`,
          capacity: Number(newBusCapacity) || 16,
          driverName: newBusDriverName.trim(),
          driverPhone: newBusDriverPhone.trim(),
          routeId: createdRoute.id,
          status: 'idle',
        });

        if (selectedRegDriverId) {
          await accountService.approveAccount({
            id: selectedRegDriverId,
            reviewedBy: session?.displayName ?? 'Quản trị viên',
            busId: createdBus.id,
          });
          pushToast({
            type: 'success',
            title: `Đã duyệt & gắn Tài xế ${createdBus.driverName}`,
            description: `Mã phát GPS live: ${toLiveBusCode(createdBus.id)}. Tài xế có thể đăng nhập /driver chạy thực tế ngay!`,
          });
        }
      }

      setRouteModalOpen(false);
    } finally {
      setSavingRoute(false);
    }
  };

  const openAssignBusModal = () => {
    if (!selectedRoute) return;
    setAssignModeExisting(
      registeredDrivers.length > 0 ? 'new_bus_driver' : 'existing_bus'
    );
    setAssignBusId(
      snapshot.buses.find((b) => b.routeId !== selectedRoute.id)?.id ??
        snapshot.buses[0]?.id ??
        ''
    );
    if (registeredDrivers.length > 0) {
      applyRegisteredDriverToForm(registeredDrivers[0].id, 'assign');
    } else {
      setAssignRegDriverId('');
      setAssignPlate('');
      setAssignDriverName('');
      setAssignDriverPhone('');
      setAssignCapacity(16);
    }
    setAssignModalOpen(true);
  };

  const handleAssignBusToSelectedRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute) return;

    setAssigningBus(true);
    try {
      if (assignModeExisting === 'existing_bus') {
        const bus = snapshot.buses.find((b) => b.id === assignBusId);
        if (!bus) return;
        await updateBus(bus.id, {
          plateNumber: bus.plateNumber,
          name: bus.name,
          capacity: bus.capacity,
          driverName: bus.driverName,
          driverPhone: bus.driverPhone,
          routeId: selectedRoute.id,
          status: bus.status,
        });
      } else {
        if (
          !assignPlate.trim() ||
          !assignDriverName.trim() ||
          !assignDriverPhone.trim()
        ) {
          pushToast({
            type: 'error',
            title: 'Thiếu thông tin xe buýt / tài xế',
            description: 'Vui lòng nhập đầy đủ Biển số, Tên tài xế và SĐT.',
          });
          return;
        }
        const createdBus = await createBus({
          plateNumber: assignPlate.trim().toUpperCase(),
          name: `Xe Sao Mai ${String(snapshot.buses.length + 1).padStart(2, '0')}`,
          capacity: Number(assignCapacity) || 16,
          driverName: assignDriverName.trim(),
          driverPhone: assignDriverPhone.trim(),
          routeId: selectedRoute.id,
          status: 'idle',
        });
        if (assignRegDriverId) {
          await accountService.approveAccount({
            id: assignRegDriverId,
            reviewedBy: session?.displayName ?? 'Quản trị viên',
            busId: createdBus.id,
          });
          pushToast({
            type: 'success',
            title: `Đã duyệt & phân công TX. ${createdBus.driverName}`,
            description: `Xe ${createdBus.plateNumber} (${toLiveBusCode(createdBus.id)}) đã gắn vào tuyến ${selectedRoute.code}.`,
          });
        }
      }
      setAssignModalOpen(false);
    } finally {
      setAssigningBus(false);
    }
  };

  const openCreateStop = (prefill?: {
    lat: number;
    lng: number;
    name?: string;
    address?: string;
    scheduledTime?: string;
    isOrigin?: boolean;
    isSchool?: boolean;
  }) => {
    if (!selectedRoute) return;
    setEditingStop(null);
    const isOrigin = Boolean(prefill?.isOrigin);
    const isDest = !isOrigin && Boolean(prefill?.isSchool);
    const nonSchoolCount = routeStops.filter((s) => !s.isSchool).length;
    setStopForm({
      routeId: selectedRoute.id,
      name: prefill?.name ?? '',
      address: prefill?.address ?? '',
      lat: prefill?.lat ?? Number((SCHOOL_INFO.lat + 0.005).toFixed(6)),
      lng: prefill?.lng ?? Number((SCHOOL_INFO.lng - 0.005).toFixed(6)),
      orderIndex: isOrigin
        ? 1
        : isDest
          ? routeStops.length + 1
          : nonSchoolCount + 1,
      scheduledTime:
        prefill?.scheduledTime ??
        (isOrigin
          ? selectedRoute.startTime
          : isDest
            ? selectedRoute.endTime
            : '06:45'),
      isOrigin,
      isSchool: isDest,
    });
    setStopErrors({});
    setStopMapQuery('');
    setStopSearchResults([]);
    setStopModalOpen(true);
  };

  const openEditStop = (stop: Stop) => {
    setEditingStop(stop);
    setStopForm({
      routeId: stop.routeId,
      name: stop.name,
      address: stop.address,
      lat: stop.lat,
      lng: stop.lng,
      orderIndex: stop.orderIndex,
      scheduledTime: stop.scheduledTime,
      isOrigin: Boolean(stop.isOrigin),
      isSchool: Boolean(stop.isSchool),
    });
    setStopErrors({});
    setStopMapQuery('');
    setStopSearchResults([]);
    setStopModalOpen(true);
  };

  const handleSaveStop = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = stopFormSchema.safeParse(stopForm);
    if (!parsed.success) {
      setStopErrors(extractFieldErrors(parsed.error));
      pushToast({
        type: 'error',
        title: 'Thông tin trạm dừng chưa hợp lệ',
        description: 'Vui lòng kiểm tra tên trạm, địa chỉ và tọa độ GPS.',
      });
      return;
    }

    let nextRouteStops: Stop[];
    if (editingStop) {
      await updateStop(editingStop.id, parsed.data);
      nextRouteStops = routeStops.map((s) =>
        s.id === editingStop.id ? { ...s, ...parsed.data } : s
      );
    } else {
      const created = await createStop(parsed.data);
      nextRouteStops = [...routeStops, created];
    }
    setMainPendingPin(null);
    setStopModalOpen(false);

    // Tự động tính lại đường bám phố thật (Tuyến chính & Tuyến phụ) sau khi thêm/sửa trạm
    if (nextRouteStops.length >= 2) {
      void snapExistingRouteToRoads(parsed.data.routeId, nextRouteStops);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Quản lý tuyến đường, trạm dừng &amp; điểm đích
          </h2>
          <p className="text-sm text-slate-500">
            Chấm trực tiếp trên bản đồ OpenStreetMap để lưu Trạm đón hoặc Điểm
            đích đến, đồng thời phân công xe buýt &amp; tài xế mới đăng ký.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateRoute}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4 text-amber-400" />
          <span>Tạo tuyến mới</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Cột trái: Danh sách tuyến đường */}
        <div className="space-y-3 xl:col-span-4">
          {snapshot.routes.map((route) => {
            const countStops = snapshot.stops.filter(
              (s) => s.routeId === route.id
            ).length;
            const countStudents = snapshot.students.filter(
              (s) => s.routeId === route.id
            ).length;
            const assignedBuses = snapshot.buses.filter(
              (b) => b.routeId === route.id
            );
            const active = selectedRoute?.id === route.id;

            return (
              <div
                key={route.id}
                onClick={() => {
                  setSelectedRouteId(route.id);
                  setMainPendingPin(null);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedRouteId(route.id);
                    setMainPendingPin(null);
                  }
                }}
                className={cn(
                  'cursor-pointer rounded-2xl border p-4 transition',
                  active
                    ? 'border-amber-400 bg-amber-50/40 ring-2 ring-amber-200/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white"
                      style={{ backgroundColor: route.color }}
                    >
                      {route.code}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {route.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Ca {route.shift === 'morning' ? 'Sáng' : 'Chiều'} •{' '}
                        {route.startTime} – {route.endTime}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditRoute(route);
                      }}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-900"
                      title="Sửa tuyến"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingRoute(route);
                      }}
                      className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                      title="Xóa tuyến"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {route.description && (
                  <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                    {route.description}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-600">
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {countStops} trạm
                  </span>
                  <span className="flex items-center gap-1">
                    <RouteIcon className="h-3.5 w-3.5 text-slate-400" />
                    {countStudents} học sinh
                  </span>
                  <span className="flex items-center gap-1 text-emerald-700">
                    <BusIcon className="h-3.5 w-3.5" />
                    {assignedBuses.length} xe
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Cột phải: Bản đồ chấm trực tiếp + Xe phụ trách + Danh sách trạm */}
        <div className="min-w-0 space-y-4 xl:col-span-8">
          {selectedRoute ? (
            <>
              {/* Bản đồ tuyến với chế độ chấm điểm trực tiếp */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <p className="font-extrabold text-slate-900">
                      Bản đồ thiết lập lộ trình — {selectedRoute.code}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {mapQuickPickMode
                        ? 'Nhấp trực tiếp vào bất kỳ vị trí nào trên bản đồ để chọn Lưu làm Trạm đón hoặc Điểm đích đến.'
                        : 'Bật nút "Chấm bản đồ" để thêm trạm trực tiếp bằng chuột.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {routeStops.length >= 2 && (
                      <button
                        type="button"
                        disabled={routingMain}
                        onClick={() =>
                          void snapExistingRouteToRoads(selectedRoute.id)
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 transition hover:bg-blue-100 disabled:opacity-60"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        <span>
                          {routingMain
                            ? 'Đang dò đường bám phố...'
                            : 'Dò đường bám phố (Chính & Phụ)'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMapQuickPickMode((v) => !v);
                        setMainPendingPin(null);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition',
                        mapQuickPickMode
                          ? 'border-violet-500 bg-violet-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      )}
                    >
                      <Crosshair className="h-3.5 w-3.5" />
                      <span>
                        {mapQuickPickMode
                          ? 'Chấm bản đồ: ĐANG BẬT'
                          : 'Bật chấm bản đồ'}
                      </span>
                    </button>
                  </div>
                </div>

                <BusMap
                  buses={routeBuses}
                  routes={[selectedRoute]}
                  stops={routeStops}
                  students={snapshot.students}
                  pickMode={
                    mapQuickPickMode && !routeModalOpen && !stopModalOpen
                  }
                  pickHintText="Nhấp vào bản đồ để đặt Điểm xuất bến, Trạm đón hoặc Điểm đích đến"
                  pickedPoint={
                    mainPendingPin
                      ? { lat: mainPendingPin.lat, lng: mainPendingPin.lng }
                      : null
                  }
                  onPickCoordinate={handlePickOnMainMap}
                  onSelectAlternativeRoute={(altId) =>
                    void handlePromoteAlternativeOnMainRoute(altId)
                  }
                  heightClassName="h-[340px]"
                />

                {/* Chú thích & chuyển đổi Tuyến chính (Nét đậm) / Tuyến phụ (Nét nhạt) kiểu Google Maps */}
                {selectedRoute.alternativePaths &&
                  selectedRoute.alternativePaths.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/90 px-3 py-2 text-[11.5px]">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-900">
                        <span
                          className="h-1.5 w-5 rounded-full"
                          style={{ backgroundColor: selectedRoute.color }}
                        />
                        Tuyến chính (Nét đậm)
                      </span>
                      <span className="text-slate-300">|</span>
                      {selectedRoute.alternativePaths.map((alt) => (
                        <button
                          key={alt.id}
                          type="button"
                          onClick={() =>
                            void handlePromoteAlternativeOnMainRoute(alt.id)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-blue-400 hover:text-slate-900"
                        >
                          <span className="w-5 border-t-2 border-dashed border-slate-400" />
                          <span>
                            {alt.label}: {alt.distanceKm} km (~{alt.durationMin}
                            p) — Chọn làm chính
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                {/* Thanh lựa chọn trường hợp ngay sau khi Admin chấm 1 điểm trên bản đồ */}
                {mainPendingPin && (
                  <div className="mt-3 rounded-xl border-2 border-violet-300 bg-violet-50/80 p-3.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 font-extrabold text-violet-950">
                          <MapPin className="h-4 w-4 shrink-0 text-violet-600" />
                          <span>
                            Đã chấm tọa độ:{' '}
                            <code className="font-mono">
                              {mainPendingPin.lat.toFixed(5)},{' '}
                              {mainPendingPin.lng.toFixed(5)}
                            </code>
                          </span>
                        </p>
                        <p className="mt-1 text-slate-700">
                          {mainPendingPin.resolving
                            ? 'Đang tự tra tên đường từ OpenStreetMap...'
                            : mainPendingPin.address}
                        </p>
                        {mainPinEtaPreview && (
                          <p className="mt-1 text-[11px] font-semibold text-amber-900">
                            Cách trạm trước ({mainPinEtaPreview.prevStopName}):{' '}
                            <strong className="font-mono">
                              {mainPinEtaPreview.distanceKm} km
                            </strong>{' '}
                            • Ước lượng ~{mainPinEtaPreview.minutes} phút → Giờ
                            gợi ý{' '}
                            <strong className="font-mono">
                              {mainPinEtaPreview.suggestedTime}
                            </strong>
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setMainPendingPin(null)}
                        className="rounded-lg p-1 text-slate-500 hover:bg-white"
                        aria-label="Đóng điểm chấm"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          openCreateStop({
                            lat: mainPendingPin.lat,
                            lng: mainPendingPin.lng,
                            name: mainPendingPin.name,
                            address: mainPendingPin.address,
                            scheduledTime: selectedRoute.startTime,
                            isOrigin: true,
                            isSchool: false,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-2xs hover:bg-emerald-700"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Đặt làm Điểm xuất bến (Bắt đầu)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openCreateStop({
                            lat: mainPendingPin.lat,
                            lng: mainPendingPin.lng,
                            name: mainPendingPin.name,
                            address: mainPendingPin.address,
                            scheduledTime: mainPinEtaPreview?.suggestedTime,
                            isOrigin: false,
                            isSchool: false,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow-2xs hover:bg-amber-400"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        <span>
                          Lưu làm Trạm đón (#
                          {routeStops.filter((s) => !s.isSchool).length + 1})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openCreateStop({
                            lat: mainPendingPin.lat,
                            lng: mainPendingPin.lng,
                            name: mainPendingPin.name,
                            address: mainPendingPin.address,
                            scheduledTime:
                              mainPinEtaPreview?.suggestedTime ??
                              selectedRoute.endTime,
                            isOrigin: false,
                            isSchool: true,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-extrabold text-amber-400 shadow-2xs hover:bg-slate-800"
                      >
                        <Flag className="h-3.5 w-3.5" />
                        <span>Đặt làm Điểm đích đến (Cuối tuyến)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Thẻ Xe buýt & Tài xế phụ trách tuyến này */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BusIcon className="h-4 w-4 text-amber-600" />
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Xe buýt &amp; Tài xế chạy tuyến {selectedRoute.code} (
                      {routeBuses.length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={openAssignBusModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-800 hover:bg-emerald-100"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Gán xe / Tài xế mới đăng ký</span>
                  </button>
                </div>

                {routeBuses.length > 0 ? (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {routeBuses.map((b) => {
                      const code = toLiveBusCode(b.id);
                      return (
                        <div
                          key={b.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-400">
                                {code}
                              </span>
                              <span className="font-mono font-extrabold text-slate-900">
                                {b.plateNumber}
                              </span>
                            </div>
                            <p className="mt-1 font-semibold text-slate-700">
                              TX. {b.driverName} • {b.capacity} chỗ
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <QuickCallButton
                              target={{
                                name: `TX. ${b.driverName}`,
                                phone: b.driverPhone,
                                roleLabel: `Tài xế xe ${b.plateNumber}`,
                                calleeRole: 'driver',
                                busId: b.id,
                              }}
                              label="Gọi"
                              showPhone={false}
                              variant="subtle"
                            />
                            <Link
                              href={`/track?bus=${encodeURIComponent(code)}`}
                              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                            >
                              <Radio className="h-3.5 w-3.5 text-rose-600" />
                              <span>Live</span>
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-2.5 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 px-3.5 py-2.5 text-xs text-amber-950">
                    Tuyến <strong>{selectedRoute.code}</strong> chưa có xe buýt
                    phụ trách. Bấm <strong>Gán xe / Tài xế mới đăng ký</strong>{' '}
                    để gán xe ngay và chạy GPS thực tế trên điện thoại!
                  </p>
                )}
              </div>

              {/* Danh sách trạm dừng */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Danh sách trạm dừng — {selectedRoute.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Tổng cộng {routeStops.length} điểm dừng •{' '}
                      <strong className="text-slate-700">
                        {routeScheduleEstimate.totalDistanceKm} km
                      </strong>{' '}
                      • Ước lượng{' '}
                      <strong className="text-amber-700">
                        ~{routeScheduleEstimate.totalMinutes} phút
                      </strong>{' '}
                      ở tốc độ {planningSpeedKmh} km/h.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateStop()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Thêm trạm / điểm đích</span>
                  </button>
                </div>

                {/* Thanh tính toán ước lượng thời gian đến từng trạm theo tốc độ đo */}
                <div className="mb-4 flex flex-col gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-xs">
                    <Gauge className="h-4 w-4 shrink-0 text-amber-600" />
                    <span className="font-bold text-slate-800">
                      Tốc độ ước lượng ETA trạm:
                    </span>
                    <span className="rounded-full bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-400">
                      {planningSpeedKmh} km/h
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="range"
                      min={15}
                      max={50}
                      step={1}
                      value={planningSpeedKmh}
                      onChange={(e) =>
                        setPlanningSpeedKmh(Number(e.target.value))
                      }
                      aria-label="Điều chỉnh tốc độ ước lượng thời gian giữa các trạm"
                      className="h-1.5 w-32 cursor-pointer accent-amber-500"
                    />
                    {measuredRouteSpeedKmh && (
                      <button
                        type="button"
                        onClick={() =>
                          setPlanningSpeedKmh(Math.round(measuredRouteSpeedKmh))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>
                          Dùng tốc độ đo TB ({measuredRouteSpeedKmh} km/h)
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  {routeStops.map((stop) => {
                    const stuCount = snapshot.students.filter(
                      (s) => s.stopId === stop.id
                    ).length;
                    const est = scheduleItemByStopId.get(stop.id);
                    return (
                      <div
                        key={stop.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3.5 sm:flex-row sm:items-center"
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
                            style={{
                              backgroundColor: stop.isOrigin
                                ? '#059669'
                                : stop.isSchool
                                  ? '#0F172A'
                                  : selectedRoute.color,
                            }}
                          >
                            {stop.isOrigin ? (
                              <Play className="h-3.5 w-3.5 fill-current text-white" />
                            ) : stop.isSchool ? (
                              <School className="h-4 w-4 text-amber-400" />
                            ) : (
                              stop.orderIndex
                            )}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">
                                {stop.name}
                              </span>
                              {stop.isOrigin ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Điểm xuất bến (Bắt đầu)
                                </span>
                              ) : stop.isSchool ? (
                                <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                                  Điểm đích đến (Cuối tuyến)
                                </span>
                              ) : (
                                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                                  Trạm đón #{stop.orderIndex}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500">
                              {stop.address}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                              <span className="flex items-center gap-1 font-semibold text-slate-700">
                                <Clock className="h-3 w-3" />
                                Lịch: {stop.scheduledTime}
                              </span>
                              {est && est.segmentDistanceKm > 0 && (
                                <span className="rounded-full bg-amber-100/80 px-2 py-0.5 font-mono font-bold text-amber-900">
                                  +{est.segmentDistanceKm} km • ~
                                  {est.segmentMinutes}p (tới lúc{' '}
                                  {est.suggestedTime})
                                </span>
                              )}
                              <span className="font-mono">
                                {stop.lat.toFixed(4)}, {stop.lng.toFixed(4)}
                              </span>
                              {!stop.isSchool && (
                                <span className="font-semibold text-blue-700">
                                  {stuCount} học sinh đón tại đây
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => openEditStop(stop)}
                            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            title="Sửa trạm"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingStop(stop)}
                            className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"
                            title="Xóa trạm"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
              Chưa có tuyến đường nào. Hãy nhấn &quot;Tạo tuyến mới&quot; để bắt
              đầu.
            </div>
          )}
        </div>
      </div>

      {/* MODAL TẠO / SỬA TUYẾN ĐƯỜNG (CHẤM BẢN ĐỒ TRẠM + ĐIỂM ĐÍCH + GÁN XE & TÀI XẾ MỚI ĐĂNG KÝ) */}
      <Modal
        open={routeModalOpen}
        onClose={() => setRouteModalOpen(false)}
        title={
          editingRoute
            ? 'Cập nhật tuyến đường'
            : 'Tạo tuyến đường mới & Thiết lập bản đồ'
        }
        subtitle={
          editingRoute
            ? 'Chỉnh sửa thông tin hành trình, giờ chạy và màu tuyến.'
            : 'Bước 1: Nhập thông tin tuyến • Bước 2: Chấm bản đồ lưu Trạm đón / Điểm đích • Bước 3: Gán xe buýt & tài xế.'
        }
        size={editingRoute ? 'md' : 'xl'}
      >
        <form onSubmit={(e) => void handleSaveRoute(e)} className="space-y-5">
          {/* Bước 1: Thông tin tuyến */}
          <div className="space-y-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              1. Thông tin tuyến đường
            </p>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Mã tuyến <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={routeForm.code}
                  onChange={(e) => {
                    setRouteForm({ ...routeForm, code: e.target.value });
                    setRouteErrors((p) => ({ ...p, code: '' }));
                  }}
                  placeholder="VD: T04"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-sm uppercase outline-none focus:border-amber-500"
                />
                {routeErrors.code && (
                  <p className="mt-1 text-xs text-rose-600">
                    {routeErrors.code}
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Tên tuyến đường <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={routeForm.name}
                  onChange={(e) => {
                    setRouteForm({ ...routeForm, name: e.target.value });
                    setRouteErrors((p) => ({ ...p, name: '' }));
                  }}
                  placeholder="VD: Tuyến 04: Thủ Đức – HUTECH – Quận 1"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-amber-500"
                />
                {routeErrors.name && (
                  <p className="mt-1 text-xs text-rose-600">
                    {routeErrors.name}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Mô tả lộ trình
              </label>
              <textarea
                rows={2}
                value={routeForm.description}
                onChange={(e) =>
                  setRouteForm({ ...routeForm, description: e.target.value })
                }
                placeholder="Ghi chú các tuyến đường, khu dân cư xe đi qua..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Ca chạy
                </label>
                <select
                  value={routeForm.shift}
                  onChange={(e) =>
                    setRouteForm({
                      ...routeForm,
                      shift: e.target.value as RouteShift,
                    })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold outline-none focus:border-amber-500"
                >
                  <option value="morning">Đón sáng</option>
                  <option value="afternoon">Trả chiều</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Giờ xuất phát
                </label>
                <input
                  type="time"
                  value={routeForm.startTime}
                  onChange={(e) =>
                    setRouteForm({ ...routeForm, startTime: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Giờ đến đích
                </label>
                <input
                  type="time"
                  value={routeForm.endTime}
                  onChange={(e) =>
                    setRouteForm({ ...routeForm, endTime: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Màu tuyến
                </label>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {ROUTE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setRouteForm({ ...routeForm, color: c })}
                      className={cn(
                        'h-6 w-6 rounded-full border-2 transition',
                        routeForm.color === c
                          ? 'scale-110 border-slate-900 ring-2 ring-amber-300'
                          : 'border-white shadow-xs'
                      )}
                      style={{ backgroundColor: c }}
                      aria-label={`Chọn màu ${c}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bước 2: Chấm trên bản đồ chọn Trạm đón hoặc Điểm đích đến (khi Tạo mới) */}
          {!editingRoute && (
            <div className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-violet-900">
                    <MapPin className="h-4 w-4 text-violet-600" />
                    <span>
                      2. Chấm bản đồ chọn Trạm đón &amp; Điểm đích đến (
                      {draftStops.length} điểm)
                    </span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Mỗi lần nhấp lên bản đồ, chọn lưu điểm đó làm{' '}
                    <strong>Trạm đón</strong> hoặc{' '}
                    <strong>Điểm đích đến cuối tuyến</strong>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addDefaultSchoolDestination}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-950 hover:bg-amber-100"
                >
                  <School className="h-3.5 w-3.5 text-amber-600" />
                  <span>Gắn đích: Trường Sao Mai</span>
                </button>
              </div>

              {/* Ô tìm đường nhanh + GPS (không lồng form) */}
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={draftMapQuery}
                    onChange={(e) => setDraftMapQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchInCreateModal();
                      }
                    }}
                    placeholder="Tìm nhanh đường/địa danh TP.HCM (VD: Ngã tư Thủ Đức, HUTECH, Hàng Xanh)..."
                    className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs outline-none focus:border-violet-500"
                  />
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={draftSearching}
                    onClick={() => void handleSearchInCreateModal()}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Search className="h-3.5 w-3.5 text-amber-400" />
                    <span>{draftSearching ? 'Đang tìm...' : 'Tìm'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUseMyGpsInCreateModal}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <LocateFixed className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Vị trí tôi</span>
                  </button>
                </div>
              </div>

              {/* Danh sách địa điểm gợi ý từ OpenStreetMap / Photon (chọn 1 chạm để bay bản đồ tới đó) */}
              {draftSearchResults.length > 0 && (
                <div className="max-h-44 overflow-y-auto rounded-xl border border-violet-200 bg-white p-1.5 shadow-sm">
                  <p className="px-2 py-1 text-[10.5px] font-bold uppercase tracking-wider text-violet-700">
                    Chọn địa điểm tìm thấy ({draftSearchResults.length}) — bản đồ
                    sẽ tự bay tới
                  </p>
                  <div className="space-y-1">
                    {draftSearchResults.map((pl) => (
                      <button
                        key={`${pl.lat}-${pl.lng}-${pl.label}`}
                        type="button"
                        onClick={() => selectDraftPlace(pl)}
                        className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-violet-50"
                      >
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-600" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold text-slate-900">
                            {pl.name || pl.label.split('—')[0]}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {pl.address || pl.label}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {pl.lat.toFixed(4)}, {pl.lng.toFixed(4)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <BusMap
                buses={[]}
                routes={draftMapPreview.previewRoutes}
                stops={draftMapPreview.previewStops}
                alternativeRoutes={alternativeDraftRoads}
                onSelectAlternativeRoute={(optId) =>
                  setSelectedDraftRoadId(optId)
                }
                pickMode
                pickHintText="Nhấp lên bản đồ để chấm Điểm xuất bến, Trạm đón hoặc Điểm đích đến"
                pickedPoint={
                  draftPin ? { lat: draftPin.lat, lng: draftPin.lng } : null
                }
                onPickCoordinate={handlePickInCreateRouteModal}
                heightClassName="h-[280px]"
              />

              {/* Bảng chọn Tuyến đường CHÍNH (nét đậm) & PHỤ (nét nhạt) bám sát đường phố kiểu Google Maps */}
              {orderedDraftStops.length >= 2 && (
                <div className="rounded-xl border border-blue-200 bg-white p-3 text-xs shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 font-extrabold text-slate-900">
                      <Navigation className="h-3.5 w-3.5 text-blue-600" />
                      <span>
                        {routingDraft
                          ? 'Đang dò lộ trình bám sát đường phố thật (OSRM)...'
                          : `Phương án đường đi bám sát đường phố (${draftRoadOptions.length} tuyến)`}
                      </span>
                    </p>
                    <div className="flex items-center gap-3 text-[10.5px] font-bold text-slate-500">
                      <span className="inline-flex items-center gap-1 text-slate-800">
                        <span
                          className="h-1.5 w-4 rounded-full"
                          style={{ backgroundColor: routeForm.color }}
                        />
                        Tuyến chính (Nét đậm)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-4 border-t-2 border-dashed border-slate-400" />
                        Tuyến phụ (Nét nhạt)
                      </span>
                    </div>
                  </div>

                  {draftRoadOptions.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {draftRoadOptions.map((opt, idx) => {
                        const isChosen = opt.id === activeDraftRoad?.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSelectedDraftRoadId(opt.id);
                              setRouteForm((prev) => ({
                                ...prev,
                                endTime: addMinutesToHHmm(
                                  prev.startTime || '06:30',
                                  opt.durationMin
                                ),
                              }));
                            }}
                            className={cn(
                              'flex flex-col items-start rounded-xl border p-2.5 text-left transition',
                              isChosen
                                ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-200'
                                : 'border-slate-200 bg-slate-50/70 opacity-85 hover:opacity-100 hover:border-slate-300'
                            )}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-slate-900">
                                {isChosen ? (
                                  <span
                                    className="h-2 w-4 rounded-full"
                                    style={{ backgroundColor: routeForm.color }}
                                  />
                                ) : (
                                  <span className="w-4 border-t-2 border-dashed border-slate-400" />
                                )}
                                {isChosen
                                  ? 'Tuyến chính (Đang chọn)'
                                  : `Tuyến phụ ${idx === 0 ? '' : idx}`.trim()}
                              </span>
                              <span className="font-mono text-xs font-extrabold text-blue-700">
                                {opt.distanceKm} km
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-1 text-[11px] font-medium text-slate-600">
                              {opt.summary}
                            </p>
                            <p className="mt-0.5 text-[10.5px] font-bold text-emerald-700">
                              Dự kiến ~{opt.durationMin} phút (
                              {opt.waypoints.length} tọa độ đường phố)
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Hộp lựa chọn 3 trường hợp ngay khi Admin vừa chấm trên bản đồ */}
              {draftPin && (
                <div className="rounded-xl border-2 border-violet-400 bg-white p-3 text-xs shadow-2xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 space-y-2">
                      <p className="font-extrabold text-violet-950">
                        Vị trí vừa chấm ({draftPin.lat.toFixed(5)},{' '}
                        {draftPin.lng.toFixed(5)}) — Chọn lưu vào trường hợp nào?
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={draftPin.name}
                          onChange={(e) =>
                            setDraftPin({ ...draftPin, name: e.target.value })
                          }
                          placeholder="Tên điểm xuất bến / trạm / đích..."
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-violet-500"
                        />
                        <input
                          type="text"
                          value={draftPin.address}
                          onChange={(e) =>
                            setDraftPin({ ...draftPin, address: e.target.value })
                          }
                          placeholder="Địa chỉ chi tiết..."
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-violet-500"
                        />
                      </div>
                      {draftPinEtaPreview?.prevStopName && (
                        <p className="text-[11px] text-amber-800">
                          Cách điểm trước ({draftPinEtaPreview.prevStopName}):{' '}
                          <strong>{draftPinEtaPreview.distanceKm} km</strong> •
                          ~{draftPinEtaPreview.minutes}p → Dự kiến{' '}
                          <strong className="font-mono">
                            {draftPinEtaPreview.suggestedTime}
                          </strong>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraftPin(null)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                      aria-label="Hủy điểm vừa chấm"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => commitDraftPin('origin')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Đặt làm Điểm xuất bến (Bắt đầu)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => commitDraftPin('pickup')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>
                        + Lưu làm Trạm đón (#
                        {draftStops.filter((s) => !s.isSchool).length + 1})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => commitDraftPin('destination')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-extrabold text-amber-400 hover:bg-slate-800"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span>Đặt làm Điểm đích đến (Cuối tuyến)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Danh sách các điểm đã chấm cho tuyến mới */}
              {draftMapPreview.ordered.length > 0 ? (
                <div className="space-y-1.5">
                  {draftMapPreview.ordered.map((st, idx) => (
                    <div
                      key={st.tempId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white',
                            st.isOrigin
                              ? 'bg-emerald-600 text-white'
                              : st.isSchool
                                ? 'bg-slate-900 text-amber-400'
                                : ''
                          )}
                          style={
                            st.isOrigin || st.isSchool
                              ? undefined
                              : { backgroundColor: routeForm.color }
                          }
                        >
                          {st.isOrigin ? '▶' : st.isSchool ? '★' : idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-bold text-slate-900">
                            {st.name}{' '}
                            <span
                              className={cn(
                                'ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                                st.isOrigin
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : st.isSchool
                                    ? 'bg-slate-900 text-amber-400'
                                    : 'bg-blue-50 text-blue-700'
                              )}
                            >
                              {st.isOrigin
                                ? 'Xuất bến'
                                : st.isSchool
                                  ? 'Điểm đích'
                                  : `Trạm đón #${idx + 1}`}
                            </span>
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {st.address} • Giờ: {st.scheduledTime}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDraftStops((prev) =>
                            prev.filter((item) => item.tempId !== st.tempId)
                          )
                        }
                        className="rounded-lg p-1 text-rose-500 hover:bg-rose-50"
                        title="Xóa điểm này"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] italic text-slate-500">
                  Chưa chấm trạm nào. Nếu để trống, hệ thống sẽ tạo sẵn điểm đích
                  mặc định là {SCHOOL_INFO.name} (bạn vẫn có thể chấm thêm trạm
                  sau).
                </p>
              )}
            </div>
          )}

          {/* Bước 3: Gán xe buýt & Tài xế mới đăng ký đi tuyến này (khi Tạo mới) */}
          {!editingRoute && (
            <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                <BusIcon className="h-4 w-4 text-emerald-600" />
                <span>3. Gán xe buýt &amp; Tài xế chạy tuyến mới này</span>
              </p>

              <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-white p-1 ring-1 ring-slate-200 sm:grid-cols-3 text-xs font-bold">
                {(
                  [
                    { id: 'none', label: 'Chưa gán xe ngay' },
                    { id: 'existing_bus', label: 'Gán xe buýt có sẵn' },
                    {
                      id: 'new_bus_driver',
                      label: `Thêm xe & Tài xế mới (${registeredDrivers.length})`,
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setBusAssignMode(opt.id);
                      if (
                        opt.id === 'new_bus_driver' &&
                        !selectedRegDriverId &&
                        registeredDrivers.length > 0
                      ) {
                        applyRegisteredDriverToForm(
                          registeredDrivers[0].id,
                          'create'
                        );
                      }
                    }}
                    className={cn(
                      'rounded-lg px-2.5 py-2 transition',
                      busAssignMode === opt.id
                        ? 'bg-slate-900 text-amber-400 shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-50'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {busAssignMode === 'existing_bus' && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Chọn xe buýt hiện có để điều sang tuyến này
                  </label>
                  <select
                    value={selectedExistingBusId}
                    onChange={(e) => setSelectedExistingBusId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold outline-none focus:border-emerald-500"
                  >
                    {snapshot.buses.map((b: Bus) => (
                      <option key={b.id} value={b.id}>
                        [{toLiveBusCode(b.id)}] {b.plateNumber} — TX.{' '}
                        {b.driverName} ({formatPhone(b.driverPhone)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {busAssignMode === 'new_bus_driver' && (
                <div className="space-y-3">
                  {registeredDrivers.length > 0 && (
                    <div>
                      <label className="mb-1 block text-xs font-bold text-emerald-900">
                        Chọn nhanh từ hồ sơ Tài xế mới đăng ký
                      </label>
                      <select
                        value={selectedRegDriverId}
                        onChange={(e) =>
                          applyRegisteredDriverToForm(e.target.value, 'create')
                        }
                        className="w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-500"
                      >
                        <option value="">
                          — Nhập thủ công tài xế / xe mới —
                        </option>
                        {registeredDrivers.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.displayName} ({acc.email}) •{' '}
                            {acc.driverProfile?.proposedPlateNumber ||
                              'Chưa nhập biển số'}{' '}
                            [{acc.status === 'pending' ? 'Chờ duyệt' : 'Đã duyệt'}]
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Biển số xe <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={newBusPlate}
                        onChange={(e) => setNewBusPlate(e.target.value)}
                        placeholder="VD: 51B-779.20"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Sức chứa (chỗ)
                      </label>
                      <input
                        type="number"
                        min={7}
                        max={60}
                        value={newBusCapacity}
                        onChange={(e) =>
                          setNewBusCapacity(Number(e.target.value))
                        }
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Họ tên Tài xế <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={newBusDriverName}
                        onChange={(e) => setNewBusDriverName(e.target.value)}
                        placeholder="VD: Võ Thành Đạt"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">
                        Số điện thoại Tài xế{' '}
                        <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="tel"
                        value={newBusDriverPhone}
                        onChange={(e) => setNewBusDriverPhone(e.target.value)}
                        placeholder="VD: 0907554411"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  {selectedRegDriverId && (
                    <p className="flex items-center gap-1.5 rounded-xl bg-emerald-100/80 px-3 py-2 text-[11.5px] font-semibold text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span>
                        Hệ thống sẽ tự động kích hoạt tài khoản Tài xế này, cấp
                        xe buýt mới (mã BUS riêng không trùng) và gắn chạy tuyến{' '}
                        <strong>{routeForm.code || 'mới'}</strong> để bạn mở
                        điện thoại test GPS thực tế ngay!
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setRouteModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={savingRoute}
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {savingRoute
                ? 'Đang lưu...'
                : editingRoute
                  ? 'Cập nhật tuyến'
                  : 'Tạo tuyến đường'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL GÁN NHANH XE BUÝT / TÀI XẾ MỚI ĐĂNG KÝ CHO TUYẾN ĐANG XEM */}
      <Modal
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title={`Gán xe buýt & Tài xế — ${selectedRoute?.code ?? ''}`}
        subtitle="Điều chuyển xe sẵn có hoặc tạo xe mới từ hồ sơ Tài xế mới đăng ký để chạy tuyến này."
        size="md"
      >
        <form
          onSubmit={(e) => void handleAssignBusToSelectedRoute(e)}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setAssignModeExisting('new_bus_driver')}
              className={cn(
                'rounded-lg py-2 transition',
                assignModeExisting === 'new_bus_driver'
                  ? 'bg-slate-900 text-amber-400 shadow-2xs'
                  : 'text-slate-600'
              )}
            >
              Tài xế mới đăng ký / Xe mới
            </button>
            <button
              type="button"
              onClick={() => setAssignModeExisting('existing_bus')}
              className={cn(
                'rounded-lg py-2 transition',
                assignModeExisting === 'existing_bus'
                  ? 'bg-slate-900 text-amber-400 shadow-2xs'
                  : 'text-slate-600'
              )}
            >
              Điều xe có sẵn
            </button>
          </div>

          {assignModeExisting === 'existing_bus' ? (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Chọn xe buýt trong đội xe
              </label>
              <select
                value={assignBusId}
                onChange={(e) => setAssignBusId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold outline-none focus:border-amber-500"
              >
                {snapshot.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{toLiveBusCode(b.id)}] {b.plateNumber} — TX. {b.driverName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              {registeredDrivers.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-emerald-900">
                    Chọn hồ sơ Tài xế mới đăng ký
                  </label>
                  <select
                    value={assignRegDriverId}
                    onChange={(e) =>
                      applyRegisteredDriverToForm(e.target.value, 'assign')
                    }
                    className="w-full rounded-xl border border-emerald-300 bg-emerald-50/40 px-3 py-2 text-xs font-bold outline-none focus:border-emerald-500"
                  >
                    <option value="">— Nhập thủ công tài xế mới —</option>
                    {registeredDrivers.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.displayName} ({acc.email}) •{' '}
                        {acc.driverProfile?.proposedPlateNumber || 'Chưa có BS'}{' '}
                        [{acc.status === 'pending' ? 'Chờ duyệt' : 'Đã duyệt'}]
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Biển số xe <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={assignPlate}
                    onChange={(e) => setAssignPlate(e.target.value)}
                    placeholder="VD: 51B-779.20"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs uppercase outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Sức chứa (chỗ)
                  </label>
                  <input
                    type="number"
                    min={7}
                    max={60}
                    value={assignCapacity}
                    onChange={(e) => setAssignCapacity(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Tên tài xế <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={assignDriverName}
                    onChange={(e) => setAssignDriverName(e.target.value)}
                    placeholder="VD: Võ Thành Đạt"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    SĐT tài xế <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="tel"
                    value={assignDriverPhone}
                    onChange={(e) => setAssignDriverPhone(e.target.value)}
                    placeholder="VD: 0907554411"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setAssignModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={assigningBus}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {assigningBus ? 'Đang gán...' : 'Xác nhận gán xe vào tuyến'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal thêm/sửa trạm dừng có chọn tọa độ trực tiếp trên bản đồ & chọn loại Trạm đón / Điểm đích */}
      <Modal
        open={stopModalOpen}
        onClose={() => setStopModalOpen(false)}
        title={
          editingStop
            ? 'Cập nhật trạm dừng'
            : stopForm.isOrigin
              ? 'Thiết lập Điểm xuất bến (Bắt đầu)'
              : stopForm.isSchool
                ? 'Thiết lập Điểm đích đến (Cuối tuyến)'
                : 'Thêm trạm đón mới'
        }
        subtitle="Nhấp trực tiếp lên bản đồ bên dưới để chấm tọa độ — hệ thống tự gợi ý địa chỉ và giờ đến."
        size="lg"
      >
        <form onSubmit={(e) => void handleSaveStop(e)} className="space-y-4">
          {/* Chọn rõ 3 trường hợp: Điểm xuất bến, Trạm đón hay Điểm đích đến */}
          <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-bold sm:grid-cols-3">
            <button
              type="button"
              onClick={() =>
                setStopForm((prev) => ({
                  ...prev,
                  isOrigin: true,
                  isSchool: false,
                  orderIndex: 1,
                }))
              }
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg py-2 transition',
                stopForm.isOrigin
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Điểm xuất bến (Bắt đầu)</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setStopForm((prev) => ({
                  ...prev,
                  isOrigin: false,
                  isSchool: false,
                }))
              }
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg py-2 transition',
                !stopForm.isOrigin && !stopForm.isSchool
                  ? 'bg-amber-500 text-slate-950 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>Trạm đón học sinh</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setStopForm((prev) => ({
                  ...prev,
                  isOrigin: false,
                  isSchool: true,
                }))
              }
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg py-2 transition',
                stopForm.isSchool
                  ? 'bg-slate-900 text-amber-400 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Flag className="h-3.5 w-3.5" />
              <span>Điểm đích đến (Cuối tuyến)</span>
            </button>
          </div>

          {/* Tìm nhanh địa chỉ / KTX / trường học ngay trong Modal thêm trạm */}
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={stopMapQuery}
                  onChange={(e) => setStopMapQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSearchInStopModal();
                    }
                  }}
                  placeholder="Tìm địa chỉ (VD: Ký túc xá Khu A, HUTECH, Ngã tư Thủ Đức)..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs outline-none focus:border-amber-500 focus:bg-white"
                />
              </div>
              <button
                type="button"
                disabled={stopSearching}
                onClick={() => void handleSearchInStopModal()}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Search className="h-3.5 w-3.5 text-amber-400" />
                <span>{stopSearching ? 'Đang tìm...' : 'Tìm'}</span>
              </button>
            </div>
            {stopSearchResults.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-xl border border-amber-200 bg-white p-1.5 shadow-sm">
                {stopSearchResults.map((pl) => (
                  <button
                    key={`${pl.lat}-${pl.lng}-${pl.label}`}
                    type="button"
                    onClick={() => selectStopPlace(pl)}
                    className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-amber-50"
                  >
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-slate-900">
                        {pl.name || pl.label.split('—')[0]}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">
                        {pl.address || pl.label}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <BusMap
            buses={[]}
            routes={selectedRoute ? [selectedRoute] : []}
            stops={routeStops}
            pickMode
            pickedPoint={{ lat: stopForm.lat, lng: stopForm.lng }}
            onPickCoordinate={(pt) => {
              setStopForm((prev) => ({ ...prev, lat: pt.lat, lng: pt.lng }));
              void reverseGeocodePoint(pt.lat, pt.lng).then((geo) => {
                if (!geo) return;
                setStopForm((prev) => ({
                  ...prev,
                  name: prev.name.trim() ? prev.name : geo.name,
                  address: prev.address.trim() ? prev.address : geo.address,
                }));
              });
            }}
            heightClassName="h-[240px]"
          />

          {draftStopEtaPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
              <span>
                Cách trạm <strong>{draftStopEtaPreview.prevStopName}</strong>{' '}
                khoảng{' '}
                <strong className="font-mono">
                  {draftStopEtaPreview.distanceKm} km
                </strong>{' '}
                • Ước lượng{' '}
                <strong>~{draftStopEtaPreview.minutes} phút</strong> (ở{' '}
                {planningSpeedKmh} km/h) → Dự kiến{' '}
                <strong className="font-mono">
                  {draftStopEtaPreview.suggestedTime}
                </strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  setStopForm((prev) => ({
                    ...prev,
                    scheduledTime: draftStopEtaPreview.suggestedTime,
                  }))
                }
                className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-amber-400 hover:bg-slate-800"
              >
                Áp dụng giờ {draftStopEtaPreview.suggestedTime}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                {stopForm.isSchool ? 'Tên điểm đích đến' : 'Tên trạm dừng'}{' '}
                <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={stopForm.name}
                onChange={(e) => {
                  setStopForm({ ...stopForm, name: e.target.value });
                  setStopErrors((p) => ({ ...p, name: '' }));
                }}
                placeholder={
                  stopForm.isSchool
                    ? 'VD: Trường Đại học HUTECH / Trường Sao Mai'
                    : 'VD: Ngã tư Thủ Đức'
                }
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {stopErrors.name && (
                <p className="mt-1 text-xs text-rose-600">{stopErrors.name}</p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Địa chỉ chi tiết <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={stopForm.address}
                onChange={(e) => {
                  setStopForm({ ...stopForm, address: e.target.value });
                  setStopErrors((p) => ({ ...p, address: '' }));
                }}
                placeholder="VD: 475A Điện Biên Phủ, P.25, Bình Thạnh"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-amber-500"
              />
              {stopErrors.address && (
                <p className="mt-1 text-xs text-rose-600">
                  {stopErrors.address}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Vĩ độ (Lat)
              </label>
              <input
                type="number"
                step="0.000001"
                value={stopForm.lat}
                onChange={(e) =>
                  setStopForm({ ...stopForm, lat: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Kinh độ (Lng)
              </label>
              <input
                type="number"
                step="0.000001"
                value={stopForm.lng}
                onChange={(e) =>
                  setStopForm({ ...stopForm, lng: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Thứ tự trạm
              </label>
              <input
                type="number"
                min={1}
                value={stopForm.orderIndex}
                onChange={(e) =>
                  setStopForm({
                    ...stopForm,
                    orderIndex: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Giờ dự kiến
              </label>
              <input
                type="time"
                value={stopForm.scheduledTime}
                onChange={(e) =>
                  setStopForm({ ...stopForm, scheduledTime: e.target.value })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setStopModalOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-800"
            >
              {editingStop
                ? 'Lưu thay đổi'
                : stopForm.isOrigin
                  ? 'Lưu Điểm xuất bến'
                  : stopForm.isSchool
                    ? 'Lưu Điểm đích đến'
                    : 'Thêm trạm đón'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingRoute)}
        onClose={() => setDeletingRoute(null)}
        onConfirm={() => {
          if (deletingRoute) void deleteRoute(deletingRoute.id);
        }}
        title="Xóa tuyến đường?"
        description={`Xóa tuyến "${deletingRoute?.name ?? ''}" cũng sẽ xóa các trạm dừng thuộc tuyến này. Bạn có chắc chắn muốn tiếp tục?`}
        confirmLabel="Xóa tuyến"
      />

      <ConfirmDialog
        open={Boolean(deletingStop)}
        onClose={() => setDeletingStop(null)}
        onConfirm={() => {
          if (deletingStop) void deleteStop(deletingStop.id);
        }}
        title="Xóa trạm dừng?"
        description={`Bạn có chắc muốn xóa trạm "${deletingStop?.name ?? ''}" khỏi tuyến?`}
        confirmLabel="Xóa trạm"
      />
    </div>
  );
}
