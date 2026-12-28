---
name: live-gps-bus-tracking
description: Use when building, editing, or debugging real-time GPS tracking between a moving driver device (phone) and a live viewer map (parent/admin) in the School Bus Tracking web app.
---

# Live GPS Bus Tracking Skill

## Architecture Rules
- **Two distinct routes + Native Android Lock-Screen Companion:**
  - `/driver`: Mobile-first GPS broadcaster simulating a school bus (supports real device GPS + mock simulation toggle + OLED Battery Saver HUD).
  - `/track`: Real-time viewer map subscribing to live bus coordinates (supports `?bus=<busId>` query param) and snapping live trails to real OSM streets via OSRM.
  - `/history`: Trip history & replay backed by `tripRecords/{tripId}` with automatic OSRM road snapping (`match/v1/driving` radius `30m` + `route/v1/driving` fallback).
  - `android-driver-app` (`/downloads/school-bus-driver.apk`): Native Android Foreground Location Service + `PARTIAL_WAKE_LOCK` for guaranteed 30–60+ minute GPS tracking even when the phone screen is locked/off in a pocket.
- **HTTPS Requirement:** Geolocation API requires HTTPS on mobile browsers. Always prepare the app for HTTPS deployment (Cloudflare Workers / Vercel) and show a clear Vietnamese warning if accessed on insecure `http://` (excluding `localhost`).

## GPS Payload Schema
Write live updates to `buses/{busId}/live` and append trail points to `buses/{busId}/history/{tripId}`:

```json
{
  "busId": "BUS-01",
  "tripId": "trip-20261221-01",
  "lat": 10.8231,
  "lng": 106.6297,
  "speedKmh": 28.4,
  "heading": 145,
  "accuracy": 12,
  "status": "running",
  "updatedAt": 1766305800000
}
```

## Field GPS Reliability Rules (Mandatory for 30–60+ Min Road Tests)
1. **Anti-Deadlock Noise Filtering (`GpsNoiseFilter` & `BackgroundGpsService`):**
   - Accept fixes up to `accuracy <= 120m` (in dense urban areas / under trees / overpasses, AGPS routinely reports `40–100m`). If no fix has been accepted for `> 15s`, allow coarse fixes up to `250m` so tracking never freezes blind.
   - Always calculate elapsed time `dtSec` using wall-clock time (`Date.now()`) rather than relying solely on `position.timestamp` (which some Android devices freeze or skew).
   - **2-Fix Spike Recovery:** When a jump exceeds `140 km/h` and `80m`, store it as `pendingSpike` instead of rejecting forever. If the next fix lands within `250m` of `pendingSpike`, immediately confirm the vehicle truly moved there (e.g., after an overpass or screen unlock) and reset the anchor.
   - **Never poison anchor with stale `getLastKnownLocation`:** On Android native service, ignore `getLastKnownLocation` older than `30s`.
   - Suppress stationary jitter (`< 4m` while speed `< 2.2 km/h`) while still sending periodic heartbeats every `8s` so `/track` keeps signal alive.
2. **Watchdog & `watchPosition` Self-Healing (Web `/driver`):**
   - Mobile browsers (Android Chrome / iOS Safari) silently freeze `navigator.geolocation.watchPosition` after `TIMEOUT`, brief backgrounding, or screen dim.
   - Run a 6-second watchdog timer while GPS is active: if no fix arrived in `> 10s`, actively poll `getCurrentPosition()`; if stale `> 20s` or after `TIMEOUT`, `clearWatch` and re-register `watchPosition`.
   - Acquire `navigator.wakeLock.request('screen')` + offer OLED Battery Saver HUD, re-acquire on `visibilitychange`, and clearly warn mobile browser users not to lock the hardware screen (directing them to `school-bus-driver.apk` for lock-screen pocket tracking).
3. **Continuous Auto-Checkpoint to `/history` (`tripRecords/{tripId}`):**
   - **Never wait until the final "Kết thúc chuyến" tap to write `tripRecords/{tripId}`!**
   - Auto-checkpoint the running trip to `tripRecords/{tripId}` every `20–25s` (or every `5–6` new moving points) using the same `tripId` (idempotent upsert) on **both** Web `/driver` and Android `.apk`.
   - Never slice/drop the start of long trips (`slice(-600)` or `removeAt(0)`): retain up to `1200–1800` points and evenly downsample preserving start + end points.
   - On Android `.apk`, persist the active trip trail buffer to `SharedPreferences` so OS restarts never lose the journey.
4. **Accurate Source Tagging & Remote Trail Merge on Trip End:**
   - Before finalizing `endTrip` / `saveTripSnapshot`, fetch & merge remote `buses/{busId}/history/{tripId}` from Firebase RTDB with local trail points (never overwrite local trail with `[]` when offline) and capture a final destination GPS fix if GPS is active.
   - Only tag `source: 'simulated'` when the GPS simulator is actually running for that bus; real road drives must ALWAYS remain `source: 'real_gps'` even if the browser tab reloaded mid-trip.
5. **Signal Loss Detection & Incremental Live Road Tracing (Zero Straight "Xuyên Lục Địa" Lines):**
   - On `/track`, display a warning when `Date.now() - updatedAt > 15s` and a high-visibility signal loss alert when `> 30s`.
   - **Never use a cancelling debounce** for live road snapping while moving every 1–2s (otherwise the timer resets forever until the bus stops). Use `useIncrementalRoadTrail` (`hooks/useIncrementalRoadTrail.ts`) + `snapSegmentToRoad` (`services/roadRoutingService.ts`) to snap each newly driven leg `(prev -> curr)` via OSRM immediately (~100ms) and append street geometry point-by-point across `/driver`, `/track`, `/parent`, and `/admin`.
   - For historical/long trips (`/history`), use chunked OSRM routing (overlapping 18-anchor chunks up to 64 key turns) + OSRM `match/v1/driving` with `radiuses=30` (never `>= 50`, which returns `400 TooBig` on public OSRM).
   - As a hard map safety net in `BusMapInner.tsx`, split any unbridged raw gap `> 350m` so an offline gap can NEVER draw a solid straight line cutting across buildings or rivers.
6. **Raw-vs-Snapped Data Separation, OSRM Gap-Bridging & Session Stitching (Mandatory):**
   - **NEVER store or merge OSRM-snapped points (`snappedTrailRef`) with raw GPS history (`buses/{busId}/history/{tripId}`) when writing `tripRecords/{tripId}`!** OSRM road snapping generates distance-interpolated timestamps; sorting mixed raw + snapped points by `updatedAt` interleaves positions by up to 1 km (creating zig-zag jumps & 10x inflated distances). Store ONLY clean measured raw GPS points in `tripRecords/{tripId}`, and apply OSRM road snapping & gap-bridging at render/replay/export time.
   - **OSRM Gap-Bridging (`isGpsDropoutGap` + `interpolated: true`):** Whenever consecutive measured GPS points cross a dropout gap (`> 110m` or `>= 25s` & `>= 45m`, capped at `<= 5.5 km`), automatically route `P_before -> P_after` via OSRM, validate detour ratio (`<= max(2.8x, +450m)`), tag bridged points with `interpolated: true`, and render them in `BusMapInner.tsx` as **dashed purple (`#7C3AED`, `dashArray: '9 7'`)** seamlessly joining the **solid amber (`#F59E0B`)** real GPS segments, with GPS coverage `%` stats.
   - **Auto-Resume & Trip Stitching:** When `/driver` starts GPS within 15 minutes of the same bus's previous real trip, automatically resume that `tripId` instead of fragmenting trips; expose 1-tap `stitchTripRecords` in `/history` to merge broken segments cleanly.
   - **Cloudflare Worker Proxy (`/api/trips`):** Route `tripHistoryService` reads/writes through `/api/trips` (`Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`) to avoid Vietnam ISP direct-Firebase timeouts.
   - **Visibility Wake Filtering:** Always feed `visibilitychange` recovery fixes through `GpsNoiseFilter` (`processIncomingGpsPosition`) — never bypass directly to Firebase.
