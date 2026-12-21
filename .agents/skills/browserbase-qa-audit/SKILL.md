---
name: browserbase-qa-audit
description: Use when auditing, E2E testing, and fixing business logic, role-based access control (RBAC), UI stability, and console/network errors on the School Bus Tracking web app using Browserbase (or Playwright fallback).
---

# Browserbase QA & Business Logic Audit Skill

## Tool Execution
1. Run checks against the live deployed URL (or local preview URL if testing before deploy) using **Browserbase** (`BROWSERBASE_API_KEY` + `BROWSERBASE_PROJECT_ID` via Browserbase MCP, Playwright CDP, or Stagehand).
2. If Browserbase credentials are missing, explicitly tell the user which env vars are missing, and run the same test suite locally with headless Chromium/Playwright instead of skipping verification.

## Mandatory Role & Route Guard Matrix (RBAC)
Verify every case below and record PASS/FAIL:
- **Unauthenticated user:** Visiting `/admin`, `/driver`, `/parent` directly must redirect to `/login`.
- **Driver (`driver01`):**
  - Can access `/driver`.
  - Cannot access `/admin` or `/parent` (must be blocked or redirected back to `/driver`).
- **Parent (`parent01`):**
  - Can access `/parent` and `/track?bus=<assignedBusId>`.
  - Cannot access `/admin` or `/driver`.
  - **Data privacy check:** Must only see **their own child/children** and that child's assigned bus — never other parents' students or admin CRUD forms.
- **Admin (`admin`):**
  - Can access `/admin` and overview map `/track`.
  - Must not be forced into the driver GPS broadcaster layout.
- **Logout check:** Clicking "Đăng xuất" clears session completely; hitting browser Back or refreshing must redirect to `/login`.

## Mandatory Business Logic Checks
1. **Driver workflow (`/driver`):**
   - Select assigned bus/trip → Start trip (`status = running`) → Enable GPS or Simulation → Coordinates update continuously.
   - Mark student attendance with valid state transitions only (`Chờ đón` → `Đã lên xe` → `Đã xuống xe`, or `Vắng mặt`).
   - Send an incident alert (e.g., kẹt xe / trễ giờ) → verify it persists and surfaces for Parent & Admin.
   - End trip (`status = completed`) → stops GPS broadcasting cleanly.
2. **Parent workflow (`/parent`):**
   - Shows the live bus marker on Leaflet map, current speed (`km/h`), ETA, connection badge (`Trực tuyến` / `Tín hiệu chậm` / `Mất tín hiệu`), and child's real-time attendance status.
   - Shows any active incident alert triggered by the Driver.
3. **Admin workflow (`/admin`):**
   - Create/Edit/Delete forms for Buses, Routes, Stops, Students validate empty/invalid inputs in Vietnamese without crashing.
   - Changes made in Admin reflect on `/driver` and `/parent` (no hardcoded mismatched IDs).
   - QR code links use `window.location.origin` (no stale hardcoded domain).

## Technical & Responsive Checks
- Capture and inspect **console errors**, **uncaught exceptions**, and **failed network requests (4xx/5xx)**.
- Verify `/manifest.webmanifest` and `/sw.js` return `200 OK`.
- Test two viewports:
  - **Mobile (`390x844`)** for `/login`, `/driver`, `/parent` (no horizontal overflow, large touch buttons).
  - **Desktop (`1440x900`)** for `/admin` and `/login`.

## Reporting & Fix Loop
1. Output a concise **PASS / FAIL table** listing every broken permission, logic flaw, or UI glitch found.
2. Fix all failed business-logic and RBAC issues directly in code (do not patch around symptoms).
3. Re-run the exact failed Browserbase checks to confirm PASS, then rebuild and redeploy.
