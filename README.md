# Sao Mai Bus — Hệ thống Giám sát Xe Buýt Đưa Đón Học Sinh (School Bus Tracking)

Ứng dụng Web App Responsive hỗ trợ **PWA** giám sát xe buýt đưa đón học sinh theo thời gian thực dành cho 3 vai trò: **Quản trị viên (Admin)**, **Tài xế (Mobile-First)** và **Phụ huynh**.

## Công nghệ sử dụng

- **Frontend:** Next.js 15 (App Router) + TypeScript + Tailwind CSS v4
- **Bản đồ miễn phí:** Leaflet + OpenStreetMap (không sử dụng API trả phí)
- **Backend / Realtime / DB:** Supabase PostgreSQL + Supabase Realtime (tự động chuyển sang chế độ **Demo Realtime đa tab** bằng `localStorage` + `BroadcastChannel` khi chưa cấu hình `.env.local` để demo tức thì)
- **Validation:** Zod với thông báo lỗi 100% tiếng Việt
- **PWA:** Web App Manifest (`/manifest.webmanifest`), Service Worker (`/sw.js`), bộ icon PNG 192x192 & 512x512, hỗ trợ cài đặt lên màn hình chính và cache bản đồ offline

## Cấu trúc thư mục

```text
├── app/                     # Next.js App Router (/, /admin, /driver, /parent, manifest.ts)
├── components/
│   ├── admin/               # Dashboard Admin (Giám sát trực tiếp, Xe, Tuyến/Trạm, Học sinh, Sự cố)
│   ├── driver/              # Giao diện Tài xế mobile-first (Chuyến đi, Điểm danh, Bản đồ, Sự cố)
│   ├── parent/              # Giao diện Phụ huynh (Bản đồ real-time, ETA, Trạng thái điểm danh)
│   ├── home/                # Cổng tổng quan & chọn vai trò
│   ├── map/                 # Component bản đồ Leaflet + OpenStreetMap (dynamic ssr: false)
│   ├── layout/              # Thanh điều hướng trên cùng & nút Mô phỏng GPS
│   ├── providers/           # TrackingProvider (state + Realtime + Toast + PWA)
│   ├── pwa/                 # Đăng ký Service Worker & thanh báo Offline
│   └── ui/                  # Modal, ConfirmDialog, ToastContainer
├── services/                # trackingStore.ts, gpsSimulator.ts, geoService.ts, supabaseMapper.ts
├── types/                   # Định nghĩa TypeScript toàn hệ thống
├── data/mock/               # Dữ liệu mẫu thực tế tại TP.HCM (3 tuyến, 15 trạm, 3 xe, 12 học sinh)
├── lib/                     # supabase.ts, validators.ts (Zod), utils.ts
├── supabase/                # schema.sql & seed.sql cho Supabase PostgreSQL + Realtime
└── public/                  # sw.js & PWA icons
```

## Chạy nhanh trên máy tính (Chế độ Demo Realtime có sẵn dữ liệu mẫu)

```bash
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:3000`:
- Nhấn nút **"Mô phỏng xe chạy (Simulate GPS)"** trên thanh điều hướng (hoặc trong trang Admin / Tài xế / Phụ huynh) để xem xe di chuyển mượt dọc các tuyến đường TP.HCM.
- **Mẹo demo đa vai trò:** Mở song song `/admin`, `/driver` và `/parent` trên 3 tab trình duyệt — khi tài xế điểm danh học sinh lên/xuống xe hoặc gửi cảnh báo sự cố, trang Admin và Phụ huynh sẽ cập nhật tức thời!

## Kết nối Supabase (PostgreSQL + Realtime thật)

1. Tạo dự án mới trên [Supabase](https://supabase.com).
2. Vào **SQL Editor**, chạy lần lượt nội dung hai tệp:
   - `supabase/schema.sql` (tạo bảng, RLS policy và bật Supabase Realtime)
   - `supabase/seed.sql` (nạp sẵn dữ liệu mẫu tiếng Việt)
3. Sao chép `.env.example` thành `.env.local` và điền thông tin kết nối:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

4. Khởi động lại `npm run dev` — huy hiệu ở góc phải thanh điều hướng sẽ tự động chuyển sang **Supabase Live**.
