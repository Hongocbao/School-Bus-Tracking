---
name: ai-screen-guide-assistant
description: Use when building or updating the built-in Gemini-style AI side-panel assistant that sees the current screen (app context + optional screenshot) and guides users step-by-step inside the School Bus Tracking web app.
---

# In-App AI Screen Guide Assistant Skill

## Architecture & Security
- **Never expose `GEMINI_API_KEY` on the client.** Call Gemini only through a backend endpoint (`POST /api/ai-guide`) running on **Cloudflare Workers**.
- Read the key from Worker secret/env `env.GEMINI_API_KEY` (document `wrangler secret put GEMINI_API_KEY` for production and `.dev.vars` for local dev).
- Return graceful Vietnamese fallback messages if the API key is missing, rate-limited, or network fails.

## UI Design (Gemini Side-Panel Style)
- **Floating trigger button:** Compact sparkles/chat pill at bottom-right (`Hỏi AI hướng dẫn`), accessible across `/login`, `/driver`, `/parent`, and `/admin`.
- **Slide-over drawer:** Dark-slate or theme-matched side panel (~380–420px wide on desktop, bottom sheet / full-height on mobile `390x844`) that overlays cleanly without breaking the underlying Leaflet map or forms.
- **Header:** Title (e.g., `Trợ lý AI Xe Buýt`), **Làm mới hội thoại** (New chat) button, and **Đóng** (`X`) button.
- **Bottom Composer:**
  - Live context chip showing what is currently shared, e.g., `Đang chia sẻ: Trang Tài xế (/driver) • BUS-01` with a toggle `X` to pause/resume screen context sharing.
  - **`+` Attach / Capture button:** Lets the user upload an image OR click **"Chụp màn hình trang này"** (capture current view to base64 JPEG/PNG via `html2canvas` or `modern-screenshot`, downscaled to <= 1280px wide to stay fast and cheap).
  - Text input + Send button + loading state while AI responds.
- **Quick prompt chips:** Role-specific 1-tap questions above the composer (e.g., Driver: *"Cách bật phát GPS?"*, Parent: *"Xe đang cách trạm bao xa?"*, Admin: *"Kiểm tra nhanh lỗi tuyến hiện tại"*).
- Render assistant responses with clean Markdown (bold, numbered steps, code tags, bullet lists).

## Screen Context Payload (`POST /api/ai-guide`)
Send:
1. `messages`: Recent chat turns (`role: 'user' | 'model'`, `text`).
2. `screenContext` (structured, role-scoped — **never leak another role's private data**):
   - `route` (e.g. `/driver`, `/parent`, `/admin`)
   - `pageTitle`
   - `role` (`guest` | `driver` | `parent` | `admin`)
   - Visible UI state summary (e.g. `busId`, `gpsStatus`, `speedKmh`, `attendanceSummary`, active error/alert text on screen)
3. `imageBase64` *(optional)*: Attached screenshot or current-page capture (JPEG/PNG).

## System Instruction for Gemini
- Respond strictly in **Vietnamese**, concise and step-by-step (numbered steps when guiding actions).
- Ground answers directly in the provided `screenContext` and attached screenshot (explain visible buttons, badges, or error banners on screen).
- Respect role privacy: if `role === 'parent'`, only discuss their own child/bus and do not explain or expose Admin actions or other students' data.
- Keep responses practical for real-world use (mobile phone safety when driving, GPS HTTPS/permission troubleshooting).
