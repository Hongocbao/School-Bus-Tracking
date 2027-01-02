'use client';

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Layers,
  Maximize2,
  Navigation,
} from 'lucide-react';
import {
  Bus,
  BusRoute,
  CustomSpeedZone,
  GeoPoint,
  GpsTrailPoint,
  IncidentAlert,
  RouteAlternativePath,
  Stop,
  Student,
} from '@/types';
import { BUS_STATUS_META, cn, formatTime } from '@/lib/utils';
import { haversineDistanceKm } from '@/services';

export interface BusMapProps {
  buses: Bus[];
  routes: BusRoute[];
  stops: Stop[];
  students?: Student[];
  incidents?: IncidentAlert[];
  selectedBusId?: string | null;
  highlightedStopId?: string | null;
  followSelectedBus?: boolean;
  onSelectBus?: (busId: string) => void;
  /** Vệt đường đi thực tế (từ buses/{busId}/history/{tripId}) */
  trailPoints?: GpsTrailPoint[];
  /** Vòng tròn độ chính xác GPS (mét) */
  accuracyCircle?: { lat: number; lng: number; radiusMeters: number } | null;
  /** Trạm đích tùy chọn trên trang /track để tính khoảng cách & ETA */
  customTarget?: { lat: number; lng: number; name: string } | null;
  /** Các trạm người dùng tự ghim trên bản đồ kèm ETA tính theo tốc độ đo thực tế */
  customStops?: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    orderIndex: number;
    etaLabel?: string;
    distanceLabel?: string;
  }>;
  /** Đánh dấu mất tín hiệu GPS (chế độ 1 xe) */
  isSignalLost?: boolean;
  /** Danh sách ID xe đang bị mất kết nối GPS (hỗ trợ bản đồ đa xe /admin) */
  offlineBusIds?: string[];
  /** Danh sách ID xe đang lệch khỏi hành lang tuyến quy định */
  offRouteBusIds?: string[];
  /** Đường kẻ đứt màu đỏ nối vị trí xe lệch tuyến về điểm gần nhất trên tuyến */
  deviationLines?: Array<{
    busId: string;
    from: GeoPoint;
    to: GeoPoint;
    meters: number;
  }>;
  /** Chế độ chọn tọa độ khi Admin thêm/sửa trạm hoặc đặt trạm đích */
  pickMode?: boolean;
  pickHintText?: string;
  pickedPoint?: GeoPoint | null;
  onPickCoordinate?: (point: GeoPoint) => void;
  /** Các tuyến đường phụ / dự phòng vẽ nét nhạt kiểu Google Maps */
  alternativeRoutes?: RouteAlternativePath[];
  onSelectAlternativeRoute?: (routeOptionId: string) => void;
  /** Các vùng giới hạn tốc độ riêng do Admin cấu hình (vẽ vòng tròn tím + biển tốc độ) */
  speedZones?: CustomSpeedZone[];
  heightClassName?: string;
  className?: string;
}

const TILE_LAYERS = {
  osm: {
    label: 'OpenStreetMap Chuẩn',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
  clean: {
    label: 'Bản đồ Sáng (OSM)',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO',
  },
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function createBusDivIcon(
  bus: Bus,
  selected: boolean,
  routeColor: string,
  isSignalLost: boolean,
  isOffRoute: boolean
) {
  const isRunning = bus.status === 'running' && !isSignalLost && !isOffRoute;
  const isAlert = bus.status === 'delayed' || isSignalLost || isOffRoute;
  const bg = isSignalLost
    ? '#B91C1C'
    : isOffRoute
      ? '#EA580C'
      : isAlert
        ? '#DC2626'
        : isRunning
          ? routeColor
          : bus.status === 'maintenance'
            ? '#64748B'
            : '#0F172A';

  const pulseHtml =
    isRunning || isOffRoute
      ? `<span class="bus-pulse-ring" style="position:absolute;inset:-6px;border-radius:9999px;background:${bg};opacity:${
          isOffRoute ? '0.48' : '0.35'
        };"></span>`
      : '';

  const ringBorder = isSignalLost
    ? '3px solid #FCA5A5'
    : isOffRoute
      ? '3px solid #FDE047'
      : selected
        ? '3px solid #F59E0B'
        : '2.5px solid #FFFFFF';

  const labelSuffix = isSignalLost
    ? ' • MẤT GPS'
    : isOffRoute
      ? ' • LỆCH TUYẾN'
      : '';

  const pillBg = isSignalLost
    ? '#991B1B'
    : isOffRoute
      ? '#C2410C'
      : '#0F172A';

  const html = `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
      <div style="position:relative;width:42px;height:42px;display:flex;align-items:center;justify-content:center;">
        ${pulseHtml}
        <div style="position:relative;width:38px;height:38px;border-radius:9999px;background:${bg};border:${ringBorder};box-shadow:0 6px 16px rgba(15,23,42,0.32);display:flex;align-items:center;justify-content:center;color:#fff;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/>
            <path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/>
            <circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>
          </svg>
        </div>
      </div>
      <div style="margin-top:3px;padding:2px 8px;border-radius:9999px;background:${pillBg};color:#F8FAFC;font-size:10.5px;font-weight:700;white-space:nowrap;box-shadow:0 3px 8px rgba(15,23,42,0.28);border:1px solid rgba(255,255,255,0.22);font-family:var(--font-mono),monospace;">
        ${escapeHtml(bus.plateNumber)}${labelSuffix}
      </div>
    </div>
  `;

  return L.divIcon({
    className: 'custom-bus-marker',
    html,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -24],
  });
}

function createStopDivIcon(
  stop: Stop,
  color: string,
  highlighted: boolean
) {
  if (stop.isOrigin) {
    return L.divIcon({
      className: 'custom-origin-marker',
      html: `
        <div style="transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;">
          <div style="width:34px;height:34px;border-radius:9999px;background:#059669;border:3px solid #FFFFFF;color:#FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 5px 14px rgba(5,150,105,0.42);">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none">
              <polygon points="6 4 20 12 6 20 6 4"/>
            </svg>
          </div>
          <div style="margin-top:2px;padding:1px 6px;border-radius:999px;background:#065F46;color:#ECFDF5;font-size:9.5px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.25);">
            Xuất bến
          </div>
        </div>
      `,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      popupAnchor: [0, -18],
    });
  }

  if (stop.isSchool) {
    return L.divIcon({
      className: 'custom-school-marker',
      html: `
        <div style="transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;">
          <div style="width:34px;height:34px;border-radius:10px;background:#0F172A;border:2.5px solid #F59E0B;color:#FBBF24;display:flex;align-items:center;justify-content:center;box-shadow:0 5px 14px rgba(15,23,42,0.35);">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>
            </svg>
          </div>
        </div>
      `,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      popupAnchor: [0, -18],
    });
  }

  const size = highlighted ? 30 : 24;
  const bg = highlighted ? '#F59E0B' : '#FFFFFF';
  const textCol = '#0F172A';
  const borderCol = highlighted ? '#0F172A' : color;
  const pulse = highlighted
    ? `<span class="bus-pulse-ring" style="position:absolute;inset:-6px;border-radius:9999px;background:#F59E0B;opacity:0.45;"></span>`
    : '';

  return L.divIcon({
    className: 'custom-stop-marker',
    html: `
      <div style="position:relative;transform:translate(-50%,-50%);width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">
        ${pulse}
        <div style="position:relative;width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid ${borderCol};color:${textCol};font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 8px rgba(15,23,42,0.22);">
          ${stop.orderIndex}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -14],
  });
}

function createIncidentDivIcon() {
  return L.divIcon({
    className: 'custom-incident-marker',
    html: `
      <div style="transform:translate(-50%,-50%);width:30px;height:30px;border-radius:9999px;background:#DC2626;border:2.5px solid #FFFFFF;color:#FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(220,38,38,0.45);font-weight:900;font-size:14px;">
        !
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -16],
  });
}

function createPickedPointIcon() {
  return L.divIcon({
    className: 'custom-pick-marker',
    html: `
      <div style="transform:translate(-50%,-50%);width:28px;height:28px;border-radius:9999px;background:#7C3AED;border:3px solid #FFFFFF;box-shadow:0 4px 12px rgba(124,58,237,0.45);"></div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createTargetFlagIcon(name: string) {
  return L.divIcon({
    className: 'custom-target-marker',
    html: `
      <div style="transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;">
        <div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
          <span class="bus-pulse-ring" style="position:absolute;inset:-5px;border-radius:9999px;background:#E11D48;opacity:0.35;"></span>
          <div style="position:relative;width:32px;height:32px;border-radius:9999px;background:#E11D48;border:2.5px solid #FFFFFF;color:#FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 5px 14px rgba(225,29,72,0.4);">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>
            </svg>
          </div>
        </div>
        <div style="margin-top:3px;padding:2px 7px;border-radius:999px;background:#881337;color:#FFF1F2;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.25);">
          Đích: ${escapeHtml(name)}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -18],
  });
}

function createCustomStopPinIcon(
  orderIndex: number,
  name: string,
  etaLabel?: string
) {
  const badgeText = etaLabel ? `${name} • ${etaLabel}` : name;
  return L.divIcon({
    className: 'custom-pinned-stop-marker',
    html: `
      <div style="transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;">
        <div style="width:30px;height:30px;border-radius:9999px;background:#7C3AED;border:2.5px solid #FFFFFF;color:#FFFFFF;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(124,58,237,0.45);">
          ${orderIndex}
        </div>
        <div style="margin-top:3px;padding:2px 7px;border-radius:999px;background:#4C1D95;color:#F5F3FF;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.28);max-width:190px;overflow:hidden;text-overflow:ellipsis;">
          ${escapeHtml(badgeText)}
        </div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -18],
  });
}

function createTrailStartIcon() {
  return L.divIcon({
    className: 'custom-trail-start',
    html: `
      <div style="transform:translate(-50%,-50%);width:14px;height:14px;border-radius:9999px;background:#10B981;border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(16,185,129,0.5);"></div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export default function BusMapInner({
  buses,
  routes,
  stops,
  students = [],
  incidents = [],
  selectedBusId = null,
  highlightedStopId = null,
  followSelectedBus = false,
  onSelectBus,
  trailPoints = [],
  accuracyCircle = null,
  customTarget = null,
  customStops = [],
  isSignalLost = false,
  offlineBusIds = [],
  offRouteBusIds = [],
  deviationLines = [],
  pickMode = false,
  pickHintText = 'Nhấp trực tiếp lên bản đồ để lấy tọa độ trạm dừng',
  pickedPoint = null,
  onPickCoordinate,
  alternativeRoutes = [],
  onSelectAlternativeRoute,
  speedZones = [],
  heightClassName = 'h-[480px]',
  className,
}: BusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const trailLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const stopLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const customStopLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const incidentLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const deviationLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const speedZoneLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const accuracyLayerRef = useRef<L.Circle | null>(null);
  const targetMarkerRef = useRef<L.Marker | null>(null);
  const pickMarkerRef = useRef<L.Marker | null>(null);
  const busMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const hasAutoFittedRef = useRef(false);
  const pickModeRef = useRef(pickMode);
  const onPickCoordinateRef = useRef(onPickCoordinate);

  useEffect(() => {
    pickModeRef.current = pickMode;
  }, [pickMode]);

  useEffect(() => {
    onPickCoordinateRef.current = onPickCoordinate;
  }, [onPickCoordinate]);

  const [tileMode, setTileMode] = useState<'osm' | 'clean'>('osm');
  const [followMode, setFollowMode] = useState(followSelectedBus);

  useEffect(() => {
    setFollowMode(followSelectedBus);
  }, [followSelectedBus]);

  // 1. Khởi tạo bản đồ Leaflet 1 lần duy nhất
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [10.783, 106.702],
      zoom: 13,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const tile = L.tileLayer(TILE_LAYERS.osm.url, {
      attribution: TILE_LAYERS.osm.attribution,
      maxZoom: 19,
    }).addTo(map);

    tileLayerRef.current = tile;
    routeLayerGroupRef.current = L.layerGroup().addTo(map);
    trailLayerGroupRef.current = L.layerGroup().addTo(map);
    stopLayerGroupRef.current = L.layerGroup().addTo(map);
    customStopLayerGroupRef.current = L.layerGroup().addTo(map);
    incidentLayerGroupRef.current = L.layerGroup().addTo(map);
    deviationLayerGroupRef.current = L.layerGroup().addTo(map);
    speedZoneLayerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      busMarkersRef.current.clear();
      accuracyLayerRef.current = null;
      targetMarkerRef.current = null;
      pickMarkerRef.current = null;
      hasAutoFittedRef.current = false;
    };
  }, []);

  // 2. Chuyển đổi lớp bản đồ OSM / Sáng gọn
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[tileMode];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [tileMode]);

  // 3. Click chọn tọa độ (gắn 1 lần ổn định bằng ref để không bị gỡ khi parent re-render mỗi giây)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickModeRef.current && onPickCoordinateRef.current) {
        onPickCoordinateRef.current({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, []);

  // 4. Hiển thị marker tọa độ đang chọn
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickMarkerRef.current) {
      map.removeLayer(pickMarkerRef.current);
      pickMarkerRef.current = null;
    }

    if (pickMode && pickedPoint) {
      pickMarkerRef.current = L.marker([pickedPoint.lat, pickedPoint.lng], {
        icon: createPickedPointIcon(),
      })
        .bindTooltip('Vị trí đã chọn', {
          permanent: true,
          direction: 'top',
          offset: [0, -14],
        })
        .addTo(map);

      // Nếu tọa độ vừa chọn (từ ô tìm địa chỉ / GPS) nằm ngoài khung nhìn hiện tại, tự bay bản đồ tới đó
      const latLng = L.latLng(pickedPoint.lat, pickedPoint.lng);
      const currentBounds = map.getBounds();
      if (!currentBounds.pad(-0.12).contains(latLng) || map.getZoom() < 14) {
        map.flyTo(latLng, Math.max(map.getZoom(), 16), {
          duration: 0.65,
        });
      }
    }
  }, [pickMode, pickedPoint]);

  // 5. Vẽ tuyến đường mẫu (Polylines) và Trạm dừng (Stops)
  useEffect(() => {
    const routeGroup = routeLayerGroupRef.current;
    const stopGroup = stopLayerGroupRef.current;
    const map = mapRef.current;
    if (!routeGroup || !stopGroup || !map) return;

    routeGroup.clearLayers();
    stopGroup.clearLayers();

    const routeColorMap = new Map<string, string>();

    // 5A. Vẽ trước các TUYẾN ĐƯỜNG PHỤ (nét nhạt, đứt đoạn kiểu Google Maps) nằm bên dưới tuyến chính
    const allAltPaths: RouteAlternativePath[] = [];
    const seenAltIds = new Set<string>();
    for (const alt of alternativeRoutes) {
      if (alt?.waypoints?.length >= 2 && !seenAltIds.has(alt.id)) {
        seenAltIds.add(alt.id);
        allAltPaths.push(alt);
      }
    }
    for (const route of routes) {
      for (const alt of route.alternativePaths ?? []) {
        if (alt?.waypoints?.length >= 2 && !seenAltIds.has(alt.id)) {
          seenAltIds.add(alt.id);
          allAltPaths.push(alt);
        }
      }
    }

    allAltPaths.forEach((alt) => {
      const altPts: [number, number][] = alt.waypoints.map((p) => [p.lat, p.lng]);
      // Viền trắng mờ tạo chiều sâu kiểu Google Maps
      L.polyline(altPts, {
        color: '#FFFFFF',
        weight: 8,
        opacity: 0.55,
        lineJoin: 'round',
        lineCap: 'round',
        interactive: false,
      }).addTo(routeGroup);

      const altLine = L.polyline(altPts, {
        color: '#64748B',
        weight: 4.5,
        opacity: 0.52,
        dashArray: '8 7',
        lineJoin: 'round',
        lineCap: 'round',
        interactive: !pickMode,
      });

      if (!pickMode) {
        altLine.bindTooltip(
          `${alt.label} • ${alt.distanceKm} km (~${alt.durationMin}p) — ${alt.summary}${
            onSelectAlternativeRoute ? ' (Nhấp để chọn làm tuyến chính)' : ''
          }`,
          { sticky: true }
        );
        if (onSelectAlternativeRoute) {
          altLine.on('click', () => onSelectAlternativeRoute(alt.id));
        }
      }
      altLine.addTo(routeGroup);
    });

    // 5B. Vẽ TUYẾN ĐƯỜNG CHÍNH (nét đậm, sắc nét nổi bật lên trên)
    routes.forEach((route) => {
      routeColorMap.set(route.id, route.color);
      const pts: [number, number][] =
        route.waypoints.length >= 2
          ? route.waypoints.map((p) => [p.lat, p.lng])
          : stops
              .filter((s) => s.routeId === route.id)
              .sort((a, b) => a.orderIndex - b.orderIndex)
              .map((s) => [s.lat, s.lng]);

      if (pts.length >= 2) {
        L.polyline(pts, {
          color: '#FFFFFF',
          weight: 9.5,
          opacity: 0.9,
          lineJoin: 'round',
          lineCap: 'round',
          interactive: false,
        }).addTo(routeGroup);

        const routeLine = L.polyline(pts, {
          color: route.color,
          weight: 5.5,
          opacity: trailPoints.length > 1 ? 0.52 : 0.96,
          lineJoin: 'round',
          lineCap: 'round',
          interactive: !pickMode,
        });
        if (!pickMode) {
          routeLine.bindTooltip(
            `Tuyến chính • ${route.code}: ${route.name}`,
            { sticky: true }
          );
        }
        routeLine.addTo(routeGroup);
      }
    });

    stops.forEach((stop) => {
      const color = routeColorMap.get(stop.routeId) ?? '#2563EB';
      const isHighlighted = stop.id === highlightedStopId;
      const stopStudents = students.filter((s) => s.stopId === stop.id);

      const marker = L.marker([stop.lat, stop.lng], {
        icon: createStopDivIcon(stop, color, isHighlighted),
        zIndexOffset: isHighlighted
          ? 450
          : stop.isOrigin
            ? 420
            : stop.isSchool
              ? 400
              : 200,
      });

      const popupHtml = `
        <div style="padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${
              stop.isOrigin
                ? '#D1FAE5'
                : stop.isSchool
                  ? '#FEF3C7'
                  : '#EFF6FF'
            };color:${
              stop.isOrigin
                ? '#065F46'
                : stop.isSchool
                  ? '#92400E'
                  : '#1D4ED8'
            };">
              ${
                stop.isOrigin
                  ? 'Điểm xuất bến (Bắt đầu)'
                  : stop.isSchool
                    ? 'Điểm đích đến (Cuối tuyến)'
                    : `Trạm số ${stop.orderIndex}`
              }
            </span>
            <span style="font-size:11px;font-weight:600;color:#64748B;font-family:var(--font-mono),monospace;">${escapeHtml(
              stop.scheduledTime
            )}</span>
          </div>
          <div style="font-size:14px;font-weight:700;color:#0F172A;">${escapeHtml(stop.name)}</div>
          <div style="font-size:12px;color:#475569;margin-top:2px;">${escapeHtml(stop.address)}</div>
          ${
            !stop.isSchool && students.length > 0
              ? `<div style="margin-top:8px;padding-top:6px;border-top:1px solid #F1F5F9;font-size:11.5px;color:#334155;">
                  Học sinh đăng ký tại trạm: <strong>${stopStudents.length} em</strong>
                </div>`
              : ''
          }
        </div>
      `;

      marker.bindPopup(popupHtml);
      marker.addTo(stopGroup);
    });

    if (!hasAutoFittedRef.current) {
      const allCoords: [number, number][] = [
        ...stops.map((s): [number, number] => [s.lat, s.lng]),
        ...buses.map((b): [number, number] => [b.currentLat, b.currentLng]),
        ...trailPoints.map((p): [number, number] => [p.lat, p.lng]),
      ];
      if (allCoords.length >= 2) {
        map.fitBounds(L.latLngBounds(allCoords), {
          padding: [44, 44],
          maxZoom: 15,
        });
        hasAutoFittedRef.current = true;
      } else if (allCoords.length === 1) {
        map.setView(allCoords[0], 15);
        hasAutoFittedRef.current = true;
      }
    }
  }, [
    routes,
    stops,
    students,
    highlightedStopId,
    buses,
    trailPoints,
    pickMode,
    alternativeRoutes,
    onSelectAlternativeRoute,
  ]);

  // 6. Vẽ vệt đường đi thực tế (Nét liền vàng cam = GPS đo thực tế | Nét đứt tím = Tự động nối bám đường OSRM khi mất sóng GPS)
  useEffect(() => {
    const trailGroup = trailLayerGroupRef.current;
    if (!trailGroup) return;
    trailGroup.clearLayers();

    if (trailPoints.length === 0) return;

    type TrailRun = {
      type: 'gps' | 'bridged';
      coords: [number, number][];
      distMeters: number;
    };

    const runs: TrailRun[] = [];
    let currentType: 'gps' | 'bridged' = trailPoints[0].interpolated
      ? 'bridged'
      : 'gps';
    let currentCoords: [number, number][] = [
      [trailPoints[0].lat, trailPoints[0].lng],
    ];
    let currentDistM = 0;

    const flushRun = () => {
      if (currentCoords.length >= 2) {
        runs.push({
          type: currentType,
          coords: currentCoords,
          distMeters: Math.round(currentDistM),
        });
      }
    };

    for (let i = 1; i < trailPoints.length; i++) {
      const prev = trailPoints[i - 1];
      const curr = trailPoints[i];
      const gapM = haversineDistanceKm(prev, curr) * 1000;
      const stepType: 'gps' | 'bridged' =
        curr.interpolated || prev.interpolated ? 'bridged' : 'gps';

      // Chỉ cắt rời nếu là bước nhảy GPS thô chưa được OSRM nối (> 350m) để tuyệt đối không vẽ xuyên nhà
      if (stepType === 'gps' && gapM > 350) {
        flushRun();
        currentType = 'gps';
        currentCoords = [[curr.lat, curr.lng]];
        currentDistM = 0;
        continue;
      }

      if (stepType !== currentType) {
        // Giữ điểm giao nối `prev` làm đầu đoạn mới để nét liền cam & nét đứt tím khít nhau 100%
        flushRun();
        currentType = stepType;
        currentCoords = [
          [prev.lat, prev.lng],
          [curr.lat, curr.lng],
        ];
        currentDistM = gapM;
      } else {
        currentCoords.push([curr.lat, curr.lng]);
        currentDistM += gapM;
      }
    }
    flushRun();

    runs.forEach((run) => {
      const isBridged = run.type === 'bridged';

      // Viền trắng nổi bật trên nền bản đồ OSM
      L.polyline(run.coords, {
        color: '#FFFFFF',
        weight: isBridged ? 7.5 : 8,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(trailGroup);

      const trailLine = L.polyline(run.coords, {
        color: isBridged ? '#7C3AED' : '#F59E0B',
        weight: isBridged ? 4.5 : 5,
        opacity: isBridged ? 0.92 : 0.96,
        dashArray: isBridged ? '9 7' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: !pickMode,
      });

      if (!pickMode) {
        const distLabel =
          run.distMeters >= 1000
            ? `${(run.distMeters / 1000).toFixed(2)} km`
            : `${run.distMeters}m`;
        trailLine.bindTooltip(
          isBridged
            ? `Đoạn tự động nối bám đường khi mất GPS (~${distLabel})`
            : `Vệt GPS đo thực tế (${trailPoints.length} điểm bám đường)`,
          { sticky: true }
        );
      }
      trailLine.addTo(trailGroup);

      // Gắn nhãn nhỏ ở giữa đoạn tự nối nếu đoạn mất GPS >= 100m để minh bạch dữ liệu
      if (isBridged && run.distMeters >= 100 && !pickMode) {
        const midCoord = run.coords[Math.floor(run.coords.length / 2)];
        const distBadge =
          run.distMeters >= 1000
            ? `${(run.distMeters / 1000).toFixed(1)} km`
            : `${run.distMeters}m`;
        L.marker(midCoord, {
          icon: L.divIcon({
            className: 'custom-gap-bridge-badge',
            html: `<div style="transform:translate(-50%,-50%);padding:2px 7px;border-radius:999px;background:#5B21B6;color:#F5F3FF;border:1.5px solid #FFFFFF;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 8px rgba(91,33,182,0.35);">Tự nối mất GPS • ~${distBadge}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          }),
          zIndexOffset: 240,
          interactive: false,
        }).addTo(trailGroup);
      }
    });

    // Chấm xanh điểm xuất phát vệt đi
    const first = trailPoints[0];
    L.marker([first.lat, first.lng], {
      icon: createTrailStartIcon(),
      zIndexOffset: 250,
      interactive: !pickMode,
    })
      .bindTooltip('Điểm bắt đầu vệt GPS', { direction: 'top', offset: [0, -8] })
      .addTo(trailGroup);
  }, [trailPoints, pickMode]);

  // 7. Vẽ vòng tròn độ chính xác GPS (Accuracy Circle)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (accuracyLayerRef.current) {
      map.removeLayer(accuracyLayerRef.current);
      accuracyLayerRef.current = null;
    }

    if (accuracyCircle && accuracyCircle.radiusMeters > 0) {
      accuracyLayerRef.current = L.circle(
        [accuracyCircle.lat, accuracyCircle.lng],
        {
          radius: Math.min(200, Math.max(5, accuracyCircle.radiusMeters)),
          color: '#2563EB',
          weight: 1.5,
          fillColor: '#3B82F6',
          fillOpacity: 0.14,
          interactive: false,
        }
      ).addTo(map);
    }
  }, [accuracyCircle]);

  // 8. Vẽ trạm đích tùy chọn (Custom Target Stop trên /track)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (targetMarkerRef.current) {
      map.removeLayer(targetMarkerRef.current);
      targetMarkerRef.current = null;
    }

    if (customTarget) {
      targetMarkerRef.current = L.marker(
        [customTarget.lat, customTarget.lng],
        {
          icon: createTargetFlagIcon(customTarget.name),
          zIndexOffset: 600,
        }
      ).addTo(map);
    }
  }, [customTarget]);

  // 8b. Vẽ chuỗi trạm người dùng tự thiết lập trên bản đồ kèm ETA trực tiếp
  useEffect(() => {
    const group = customStopLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!customStops || customStops.length === 0) return;

    const ordered = [...customStops].sort((a, b) => a.orderIndex - b.orderIndex);

    ordered.forEach((st) => {
      L.marker([st.lat, st.lng], {
        icon: createCustomStopPinIcon(st.orderIndex, st.name, st.etaLabel),
        zIndexOffset: 620,
      })
        .bindPopup(
          `<div style="padding:10px 12px;">
            <div style="font-size:11px;font-weight:700;color:#6D28D9;margin-bottom:2px;">Trạm thiết lập #${st.orderIndex}</div>
            <div style="font-size:13px;font-weight:800;color:#0F172A;">${escapeHtml(st.name)}</div>
            ${
              st.etaLabel || st.distanceLabel
                ? `<div style="margin-top:4px;font-size:11.5px;color:#334155;">${escapeHtml(
                    [st.distanceLabel, st.etaLabel].filter(Boolean).join(' • ')
                  )}</div>`
                : ''
            }
            <div style="margin-top:4px;font-family:monospace;font-size:10.5px;color:#64748B;">${st.lat.toFixed(
              5
            )}, ${st.lng.toFixed(5)}</div>
          </div>`
        )
        .addTo(group);
    });
  }, [customStops]);

  // 9. Vẽ sự cố đang mở trên bản đồ
  useEffect(() => {
    const incGroup = incidentLayerGroupRef.current;
    if (!incGroup) return;
    incGroup.clearLayers();

    incidents
      .filter((i) => i.status === 'open')
      .forEach((inc) => {
        L.marker([inc.lat, inc.lng], {
          icon: createIncidentDivIcon(),
          zIndexOffset: 650,
        })
          .bindPopup(
            `<div style="padding:12px 14px;">
              <div style="font-size:11px;font-weight:700;color:#DC2626;text-transform:uppercase;margin-bottom:3px;">Cảnh báo sự cố • ${escapeHtml(
                inc.busPlate
              )}</div>
              <div style="font-size:13.5px;font-weight:700;color:#0F172A;">${escapeHtml(
                inc.title
              )}</div>
              <div style="font-size:12px;color:#475569;margin-top:4px;">${escapeHtml(
                inc.description
              )}</div>
              <div style="font-size:11px;color:#64748B;margin-top:6px;">Vị trí: ${escapeHtml(
                inc.locationName
              )} • ${formatTime(inc.createdAt)}</div>
            </div>`
          )
          .addTo(incGroup);
      });
  }, [incidents]);

  // 9b. Vẽ đường nét đứt màu đỏ cảnh báo khoảng cách xe lệch tuyến về điểm gần nhất trên tuyến
  useEffect(() => {
    const devGroup = deviationLayerGroupRef.current;
    if (!devGroup) return;
    devGroup.clearLayers();

    if (!deviationLines || deviationLines.length === 0) return;

    deviationLines.forEach((line) => {
      const coords: [number, number][] = [
        [line.from.lat, line.from.lng],
        [line.to.lat, line.to.lng],
      ];

      // Viền trắng nổi bật trên nền bản đồ đường phố
      L.polyline(coords, {
        color: '#FFFFFF',
        weight: 6.5,
        opacity: 0.85,
        interactive: false,
      }).addTo(devGroup);

      L.polyline(coords, {
        color: '#DC2626',
        weight: 3.5,
        opacity: 0.95,
        dashArray: '7 7',
        interactive: false,
      }).addTo(devGroup);

      // Chấm neo tại điểm gần nhất trên hành lang tuyến
      L.circleMarker([line.to.lat, line.to.lng], {
        radius: 5,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#DC2626',
        fillOpacity: 1,
        interactive: false,
      }).addTo(devGroup);

      // Nhãn khoảng cách lệch ở trung điểm
      const midLat = (line.from.lat + line.to.lat) / 2;
      const midLng = (line.from.lng + line.to.lng) / 2;
      L.marker([midLat, midLng], {
        interactive: false,
        zIndexOffset: 680,
        icon: L.divIcon({
          className: 'custom-deviation-badge',
          html: `<div style="transform:translate(-50%,-50%);padding:2px 8px;border-radius:9999px;background:#DC2626;color:#FFFFFF;font-size:10.5px;font-weight:800;white-space:nowrap;border:1.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(220,38,38,0.45);font-family:var(--font-mono),monospace;">Lệch +${line.meters}m</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      }).addTo(devGroup);
    });
  }, [deviationLines]);

  // 9b. Vẽ các Vùng giới hạn tốc độ riêng của Admin (vòng tròn tím + biển báo tròn viền đỏ)
  useEffect(() => {
    const zoneGroup = speedZoneLayerGroupRef.current;
    if (!zoneGroup) return;
    zoneGroup.clearLayers();

    speedZones.forEach((zone) => {
      const color = zone.isActive ? '#7C3AED' : '#94A3B8';
      L.circle([zone.lat, zone.lng], {
        radius: zone.radiusMeters,
        color,
        weight: 2.2,
        dashArray: '6 5',
        fillColor: color,
        fillOpacity: zone.isActive ? 0.14 : 0.05,
        interactive: false,
      }).addTo(zoneGroup);

      L.marker([zone.lat, zone.lng], {
        interactive: true,
        zIndexOffset: 620,
        icon: L.divIcon({
          className: 'custom-speed-zone-marker',
          html: `
            <div style="transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;">
              <div style="width:32px;height:32px;border-radius:9999px;background:#FFFFFF;border:3.5px solid ${
                zone.isActive ? '#DC2626' : '#94A3B8'
              };color:#0F172A;font-size:12px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(15,23,42,0.28);font-family:var(--font-mono),monospace;">
                ${zone.speedLimitKmh}
              </div>
              <div style="margin-top:2px;padding:1.5px 6px;border-radius:999px;background:${
                zone.isActive ? '#5B21B6' : '#64748B'
              };color:#FFFFFF;font-size:9.5px;font-weight:700;white-space:nowrap;max-width:170px;overflow:hidden;text-overflow:ellipsis;">
                ${escapeHtml(zone.name)} (${zone.radiusMeters}m)
              </div>
            </div>
          `,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      })
        .bindTooltip(
          `${zone.name} • Tối đa ${zone.speedLimitKmh} km/h (bán kính ${zone.radiusMeters}m)`,
          { direction: 'top' }
        )
        .addTo(zoneGroup);
    });
  }, [speedZones]);

  // 10. Cập nhật mượt marker xe buýt theo thời gian thực (không unmount)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const offlineSet = new Set(offlineBusIds);
    const offRouteSet = new Set(offRouteBusIds);

    const currentIds = new Set(buses.map((b) => b.id));
    busMarkersRef.current.forEach((marker, id) => {
      if (!currentIds.has(id)) {
        map.removeLayer(marker);
        busMarkersRef.current.delete(id);
      }
    });

    buses.forEach((bus) => {
      const route = routes.find((r) => r.id === bus.routeId);
      const routeColor = route?.color ?? '#2563EB';
      const isSelected = bus.id === selectedBusId;
      const busOffline = isSignalLost || offlineSet.has(bus.id);
      const busOffRoute = offRouteSet.has(bus.id);
      const statusMeta = BUS_STATUS_META[bus.status];
      const onboardCount = students.filter(
        (s) => s.routeId === bus.routeId && s.attendanceStatus === 'boarded'
      ).length;

      const statusBadgeBg = busOffline
        ? '#FEE2E2'
        : busOffRoute
          ? '#FFEDD5'
          : '#F1F5F9';
      const statusBadgeColor = busOffline
        ? '#B91C1C'
        : busOffRoute
          ? '#C2410C'
          : '#0F172A';
      const statusBadgeText = busOffline
        ? 'Mất tín hiệu GPS'
        : busOffRoute
          ? 'Cảnh báo lệch tuyến'
          : statusMeta.label;

      const popupHtml = `
        <div style="padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
            <span style="font-family:var(--font-mono),monospace;font-size:13px;font-weight:800;color:#0F172A;">${escapeHtml(
              bus.plateNumber
            )}</span>
            <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${statusBadgeBg};color:${statusBadgeColor};">${escapeHtml(
        statusBadgeText
      )}</span>
          </div>
          <div style="font-size:12.5px;font-weight:600;color:#334155;">${escapeHtml(
            bus.name
          )}</div>
          <div style="margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11.5px;color:#475569;">
            <div>Tài xế: <strong style="color:#0F172A;">${escapeHtml(
              bus.driverName
            )}</strong></div>
            <div>Tốc độ: <strong style="color:#0F172A;">${bus.speedKmh} km/h</strong></div>
            <div>Trên xe: <strong style="color:#059669;">${onboardCount}/${
        bus.capacity
      } HS</strong></div>
            <div>Cập nhật: <strong style="color:#0F172A;">${formatTime(
              bus.lastUpdatedAt
            )}</strong></div>
          </div>
        </div>
      `;

      const existing = busMarkersRef.current.get(bus.id);
      if (existing) {
        existing.setLatLng([bus.currentLat, bus.currentLng]);
        existing.setIcon(
          createBusDivIcon(bus, isSelected, routeColor, busOffline, busOffRoute)
        );
        existing.setZIndexOffset(isSelected ? 900 : busOffRoute || busOffline ? 820 : 700);
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([bus.currentLat, bus.currentLng], {
          icon: createBusDivIcon(
            bus,
            isSelected,
            routeColor,
            busOffline,
            busOffRoute
          ),
          zIndexOffset: isSelected ? 900 : busOffRoute || busOffline ? 820 : 700,
        })
          .bindPopup(popupHtml)
          .on('click', () => {
            onSelectBus?.(bus.id);
          })
          .addTo(map);
        busMarkersRef.current.set(bus.id, marker);
      }
    });

    if (followMode && selectedBusId) {
      const target = buses.find((b) => b.id === selectedBusId);
      if (target) {
        map.panTo([target.currentLat, target.currentLng], {
          animate: true,
          duration: 0.65,
        });
      }
    }
  }, [
    buses,
    routes,
    students,
    selectedBusId,
    followMode,
    onSelectBus,
    isSignalLost,
    offlineBusIds,
    offRouteBusIds,
  ]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords: [number, number][] = [
      ...stops.map((s): [number, number] => [s.lat, s.lng]),
      ...buses.map((b): [number, number] => [b.currentLat, b.currentLng]),
      ...trailPoints.map((p): [number, number] => [p.lat, p.lng]),
      ...(customTarget ? [[customTarget.lat, customTarget.lng] as [number, number]] : []),
    ];
    if (coords.length >= 2) {
      map.fitBounds(L.latLngBounds(coords), { padding: [44, 44], maxZoom: 16 });
    } else if (coords.length === 1) {
      map.setView(coords[0], 15);
    }
    setFollowMode(false);
  };

  const handleFocusSelectedBus = () => {
    const map = mapRef.current;
    if (!map || !selectedBusId) return;
    const bus = buses.find((b) => b.id === selectedBusId);
    if (!bus) return;
    map.setView([bus.currentLat, bus.currentLng], 16, { animate: true });
    setFollowMode(true);
  };

  return (
    <div
      className={cn(
        'relative isolate w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100',
        pickMode && 'bus-map-pick-mode',
        heightClassName,
        className
      )}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Thanh công cụ nổi góc trên bên phải */}
      <div className="absolute top-3 right-3 z-[400] flex flex-col gap-2">
        <button
          type="button"
          onClick={handleFitAll}
          title="Căn chỉnh toàn bộ tuyến đường"
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow-md backdrop-blur-xs transition hover:bg-slate-50"
        >
          <Maximize2 className="h-3.5 w-3.5 text-slate-600" />
          <span className="hidden sm:inline">Toàn cảnh</span>
        </button>

        {selectedBusId && (
          <button
            type="button"
            onClick={handleFocusSelectedBus}
            title="Bám theo xe đang chọn"
            className={cn(
              'flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-md backdrop-blur-xs transition',
              followMode
                ? 'border-amber-400 bg-amber-500 text-slate-950'
                : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'
            )}
          >
            <Navigation className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {followMode ? 'Đang bám xe' : 'Bám theo xe'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() =>
            setTileMode((prev) => (prev === 'osm' ? 'clean' : 'osm'))
          }
          title="Chuyển kiểu bản đồ OpenStreetMap"
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow-md backdrop-blur-xs transition hover:bg-slate-50"
        >
          <Layers className="h-3.5 w-3.5 text-slate-600" />
          <span className="hidden sm:inline">
            {tileMode === 'osm' ? 'OSM Chuẩn' : 'OSM Sáng'}
          </span>
        </button>
      </div>

      {/* Ghi chú chế độ chọn tọa độ */}
      {pickMode && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-950/90 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
          <Crosshair className="h-4 w-4 text-violet-300" />
          <span>{pickHintText}</span>
        </div>
      )}
    </div>
  );
}
