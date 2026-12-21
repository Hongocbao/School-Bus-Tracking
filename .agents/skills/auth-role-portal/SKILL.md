---
name: auth-role-portal
description: Use when building or refactoring login, role-based routing (Admin/Driver/Parent), route guards, custom Worker naming, and shareable QR links in the School Bus Tracking web app.
---

# Auth & Role-Based Portal Skill

## Single Entry Point
- Everyone enters through **one main URL** (`/`, redirecting or rendering `/login` when unauthenticated).
- Keep `/track?bus=BUS-01` accessible as a clean quick-view map route (or behind Parent/Admin login depending on the session toggle).

## Dedicated Login Page Design (`/login`)
- Clean, standalone card layout (Vietnamese UI, mobile-first, responsive for laptop & phone).
- Display **3 clear role tabs / quick-login cards** so testers and presenters can switch immediately:
  1. **Tài xế (Driver):** Redirects straight to `/driver` (mobile GPS broadcaster).
  2. **Phụ huynh (Parent):** Redirects straight to `/parent` (live map, ETA, student pickup status).
  3. **Quản trị (Admin):** Redirects straight to `/admin` (fleet overview, buses, routes, students, QR codes).
- Include real account form fields (Tên đăng nhập / Email + Mật khẩu) **plus** clearly labeled **Tài khoản demo nhanh** buttons (e.g., `admin`, `driver01`, `parent01`) so presentations never stall.
- Save session state in `localStorage` (or Firebase Auth / cookie if configured), and add a visible **Đăng xuất (Logout)** button in every role layout that returns to `/login`.

## Route Protection & Navigation
- Guard `/admin`, `/driver`, and `/parent`:
  - If not logged in → redirect to `/login`.
  - If logged in with the wrong role → redirect automatically to that user's own dashboard with a concise Vietnamese notice.
- Each role gets its own tailored header/navigation (no cluttering links to unrelated roles).
- Add a **Mã QR chia sẻ** modal/section on `/admin` and `/login` generating QR codes for the main portal URL and `/track?bus=BUS-01` using the current `window.location.origin` (so it stays valid after changing the domain).

## Domain / Cloudflare Worker Naming
- Check `wrangler.toml` / `wrangler.jsonc` and shorten the Worker `name` (e.g., `sbus` or `xebus`) when requested.
- Never hardcode `school-bus-tracking.hongocbao1805.workers.dev` inside components, PWA `manifest.webmanifest`, or QR links; always use relative paths or `window.location.origin`.
