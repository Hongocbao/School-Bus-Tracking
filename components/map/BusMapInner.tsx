'use client';

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  Layers,
  Maximize2,
  Navigation,
} from 'lucide-react';
import { Bus, BusRoute, GeoPoint, IncidentAlert, Stop, Student } from '@/types';
import { BUS_STATUS_META, cn, formatTime } from '@/lib/utils';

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
  /** Chế độ chọn tọa độ khi Admin thêm/sửa trạm */
  pickMode?: boolean;
  pickedPoint?: GeoPoint | null;
  onPickCoordinate?: (point: GeoPoint) => void;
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

function createBusDivIcon(bus: Bus, selected: boolean, routeColor: string) {
  const isRunning = bus.status === 'running';
  const isDelayed = bus.status === 'delayed';
  const bg = isDelayed
    ? '#DC2626'
    : isRunning
      ? routeColor
      : bus.status === 'maintenance'
        ? '#64748B'
        : '#0F172A';

  const pulseHtml = isRunning
    ? `<span class="bus-pulse-ring" style="position:absolute;inset:-6px;border-radius:9999px;background:${bg};opacity:0.35;"></span>`
    : '';

  const ringBorder = selected
    ? '3px solid #F59E0B'
    : '2.5px solid #FFFFFF';

  const html = `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
      <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
        ${pulseHtml}
        <div style="position:relative;width:38px;height:38px;border-radius:9999px;background:${bg};border:${ringBorder};box-shadow:0 6px 16px rgba(15,23,42,0.32);display:flex;align-items:center;justify-content:center;color:#fff;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/>
            <path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/>
            <circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>
          </svg>
        </div>
      </div>
      <div style="margin-top:3px;padding:2px 7px;border-radius:9999px;background:#0F172A;color:#F8FAFC;font-size:10.5px;font-weight:700;white-space:nowrap;box-shadow:0 3px 8px rgba(15,23,42,0.28);border:1px solid rgba(255,255,255,0.22);font-family:var(--font-mono),monospace;">
        ${escapeHtml(bus.plateNumber)}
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
  const textCol = highlighted ? '#0F172A' : '#0F172A';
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
  pickMode = false,
  pickedPoint = null,
  onPickCoordinate,
  heightClassName = 'h-[480px]',
  className,
}: BusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const stopLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const incidentLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const pickMarkerRef = useRef<L.Marker | null>(null);
  const busMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const hasAutoFittedRef = useRef(false);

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
    stopLayerGroupRef.current = L.layerGroup().addTo(map);
    incidentLayerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // Xử lý ResizeObserver để bản đồ không bị lỗi ô xám khi đổi tab/sidebar
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      busMarkersRef.current.clear();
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

  // 3. Click chọn tọa độ (khi bật pickMode)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickMode && onPickCoordinate) {
        onPickCoordinate({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [pickMode, onPickCoordinate]);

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
        .bindTooltip('Vị trí trạm mới', { permanent: true, direction: 'top', offset: [0, -14] })
        .addTo(map);
    }
  }, [pickMode, pickedPoint]);

  // 5. Vẽ tuyến đường (Polylines) và Trạm dừng (Stops)
  useEffect(() => {
    const routeGroup = routeLayerGroupRef.current;
    const stopGroup = stopLayerGroupRef.current;
    const map = mapRef.current;
    if (!routeGroup || !stopGroup || !map) return;

    routeGroup.clearLayers();
    stopGroup.clearLayers();

    const routeColorMap = new Map<string, string>();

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
        // Viền ngoài mờ giúp đường dễ nhìn trên nền đường phố OSM
        L.polyline(pts, {
          color: '#FFFFFF',
          weight: 8,
          opacity: 0.75,
        }).addTo(routeGroup);

        L.polyline(pts, {
          color: route.color,
          weight: 4.5,
          opacity: 0.9,
          lineJoin: 'round',
        })
          .bindTooltip(`${route.code}: ${route.name}`, { sticky: true })
          .addTo(routeGroup);
      }
    });

    stops.forEach((stop) => {
      const color = routeColorMap.get(stop.routeId) ?? '#2563EB';
      const isHighlighted = stop.id === highlightedStopId;
      const stopStudents = students.filter((s) => s.stopId === stop.id);

      const marker = L.marker([stop.lat, stop.lng], {
        icon: createStopDivIcon(stop, color, isHighlighted),
        zIndexOffset: isHighlighted ? 450 : stop.isSchool ? 400 : 200,
      });

      const popupHtml = `
        <div style="padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${
              stop.isSchool ? '#FEF3C7' : '#EFF6FF'
            };color:${stop.isSchool ? '#92400E' : '#1D4ED8'};">
              ${stop.isSchool ? 'Điểm đến: Trường học' : `Trạm số ${stop.orderIndex}`}
            </span>
            <span style="font-size:11px;font-weight:600;color:#64748B;font-family:var(--font-mono),monospace;">${escapeHtml(
              stop.scheduledTime
            )}</span>
          </div>
          <div style="font-size:14px;font-weight:700;color:#0F172A;">${escapeHtml(stop.name)}</div>
          <div style="font-size:12px;color:#475569;margin-top:2px;">${escapeHtml(stop.address)}</div>
          ${
            !stop.isSchool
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

    // Tự động căn khung nhìn lần đầu tiên
    if (!hasAutoFittedRef.current) {
      const allCoords: [number, number][] = [
        ...stops.map((s): [number, number] => [s.lat, s.lng]),
        ...buses.map((b): [number, number] => [b.currentLat, b.currentLng]),
      ];
      if (allCoords.length >= 2) {
        map.fitBounds(L.latLngBounds(allCoords), { padding: [44, 44], maxZoom: 15 });
        hasAutoFittedRef.current = true;
      }
    }
  }, [routes, stops, students, highlightedStopId, buses]);

  // 6. Vẽ sự cố đang mở trên bản đồ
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

  // 7. Cập nhật mượt marker xe buýt theo thời gian thực (không unmount)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentIds = new Set(buses.map((b) => b.id));
    // Xóa marker của xe không còn trong danh sách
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
      const statusMeta = BUS_STATUS_META[bus.status];
      const onboardCount = students.filter(
        (s) => s.routeId === bus.routeId && s.attendanceStatus === 'boarded'
      ).length;

      const popupHtml = `
        <div style="padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
            <span style="font-family:var(--font-mono),monospace;font-size:13px;font-weight:800;color:#0F172A;">${escapeHtml(
              bus.plateNumber
            )}</span>
            <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:#F1F5F9;color:#0F172A;">${escapeHtml(
              statusMeta.label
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
        existing.setIcon(createBusDivIcon(bus, isSelected, routeColor));
        existing.setZIndexOffset(isSelected ? 900 : 700);
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([bus.currentLat, bus.currentLng], {
          icon: createBusDivIcon(bus, isSelected, routeColor),
          zIndexOffset: isSelected ? 900 : 700,
        })
          .bindPopup(popupHtml)
          .on('click', () => {
            onSelectBus?.(bus.id);
          })
          .addTo(map);
        busMarkersRef.current.set(bus.id, marker);
      }
    });

    // Chế độ bám theo xe đang chọn
    if (followMode && selectedBusId) {
      const target = buses.find((b) => b.id === selectedBusId);
      if (target) {
        map.panTo([target.currentLat, target.currentLng], {
          animate: true,
          duration: 0.65,
        });
      }
    }
  }, [buses, routes, students, selectedBusId, followMode, onSelectBus]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords: [number, number][] = [
      ...stops.map((s): [number, number] => [s.lat, s.lng]),
      ...buses.map((b): [number, number] => [b.currentLat, b.currentLng]),
    ];
    if (coords.length >= 2) {
      map.fitBounds(L.latLngBounds(coords), { padding: [44, 44], maxZoom: 15 });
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
    map.setView([bus.currentLat, bus.currentLng], 15, { animate: true });
    setFollowMode(true);
  };

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100',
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
        <div className="absolute bottom-3 left-3 z-[400] flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-950/90 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
          <Crosshair className="h-4 w-4 text-violet-300" />
          <span>Nhấp trực tiếp lên bản đồ để lấy tọa độ trạm dừng</span>
        </div>
      )}
    </div>
  );
}
