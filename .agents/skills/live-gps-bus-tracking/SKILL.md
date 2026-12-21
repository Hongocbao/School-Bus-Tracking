---
name: live-gps-bus-tracking
description: Use when building, editing, or debugging real-time GPS tracking between a moving driver device (phone) and a live viewer map (parent/admin) in the School Bus Tracking web app.
---

# Live GPS Bus Tracking Skill

## Architecture Rules
- **Two distinct routes:**
  - `/driver`: Mobile-first GPS broadcaster simulating a school bus (supports real device GPS + mock simulation toggle).
  - `/track`: Real-time viewer map subscribing to live bus coordinates (supports `?bus=<busId>` query param).
- **HTTPS Requirement:** Geolocation API requires HTTPS on mobile browsers. Always prepare the app for HTTPS deployment (e.g., Vercel) and show a clear Vietnamese warning if accessed on insecure `http://` (excluding `localhost`).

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

## Field GPS Reliability Rules
- **Noise Filtering:** Reject fixes with `accuracy > 65m` or unrealistic jumps (`> 130 km/h`). Suppress stationary jitter (`< 4m` while speed `< 2 km/h`) while still sending periodic heartbeats every `8s` so `/track` keeps signal alive.
- **Screen Wake Lock:** Acquire `navigator.wakeLock.request('screen')` while broadcasting GPS on mobile and automatically re-acquire on `visibilitychange`.
- **Signal Loss Detection:** On `/track`, display a warning when `Date.now() - updatedAt > 15s` and a high-visibility signal loss alert when `> 30s`.
- **Live Trail & Dynamic ETA:** Render the actual driven trail from `buses/{busId}/history/{tripId}` and compute real-time distance/ETA to a selectable route stop, viewer's current location, or map-picked target point.
