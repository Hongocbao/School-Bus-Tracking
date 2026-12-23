<div align="center">

# 🚌 School Bus Tracking — Hệ Thống Giám Sát Xe Buýt Đưa Đón Học Sinh

**Nền tảng Web App Responsive (hỗ trợ PWA) theo dõi vị trí xe buýt trường học theo thời gian thực dành cho Nhà trường, Tài xế và Phụ huynh.**

[![Next.js](https://img.shields.io/badge/Next.js-15%20(App%20Router)-0F172A?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Leaflet](https://img.shields.io/badge/Leaflet-OpenStreetMap-199900?style=for-the-badge&logo=leaflet&logoColor=white)](https://leafletjs.com/)
[![Firebase](https://img.shields.io/badge/Firebase-Realtime%20Database-FFCA28?style=for-the-badge&logo=firebase&logoColor=0F172A)](https://firebase.google.com/)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%26%20Realtime-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![PWA](https://img.shields.io/badge/PWA-Installable%20%26%20Offline-F59E0B?style=for-the-badge&logo=pwa&logoColor=0F172A)](#hỗ-trợ-pwa-progressive-web-app)

[Tổng quan](#-giới-thiệu-đề-tài) •
[Tính năng MVP](#-tính-năng-theo-vai-trò) •
[Live GPS 2 thiết bị](#-kết-nối-firebase-realtime-database--test-ngoài-đường-2-thiết-bị) •
[Kiến trúc](#-kiến-trúc-hệ-thống) •
[Cài đặt](#-hướng-dẫn-cài-đặt--chạy-thử) •
[Kịch bản Demo](#-kịch-bản-demo-nhanh-trong-2-phút)

</div>

---

## 📌 Giới thiệu đề tài

**School Bus Tracking** là ứng dụng web hiện đại giải quyết bài toán **minh bạch lộ trình và đảm bảo an toàn đưa đón học sinh hằng ngày**. Hệ thống số hóa toàn bộ quy trình vận hành xe đưa đón của nhà trường trên một nền tảng duy nhất với giao diện chuẩn **SaaS Dashboard 100% tiếng Việt**:

- **Không phụ thuộc API bản đồ trả phí:** Sử dụng **Leaflet + OpenStreetMap** miễn phí hoàn toàn, hiển thị mượt lộ trình, trạm dừng và vị trí xe buýt trực tiếp.
- **Đồng bộ thời gian thực hai chế độ (Hybrid Realtime):**
  - **Chế độ Supabase Live:** Lưu trữ PostgreSQL & phát sự kiện Realtime qua WebSocket khi cấu hình `.env.local`.
  - **Chế độ Demo Realtime đa tab:** Tự động kích hoạt khi chưa kết nối DB, đồng bộ tức thời giữa nhiều tab trình duyệt bằng `localStorage` + `BroadcastChannel` cùng dữ liệu mẫu thực tế tại TP. Hồ Chí Minh.
- **Tích hợp sẵn trình mô phỏng GPS (`Simulate GPS`):** Giúp trình diễn chuyển động xe, thay đổi tốc độ, dừng trạm và đếm ngược ETA ngay trên máy tính.

---

## 🔐 Cổng đăng nhập tập trung & Phân quyền (`/login`)

Toàn bộ người dùng chỉ cần truy cập **một đường dẫn duy nhất** (`/` hoặc `/login`), hệ thống tự nhận diện vai trò và điều hướng chính xác:

| Vai trò | Tài khoản nhanh | Email | Mật khẩu | Trang đích |
| :--- | :---: | :--- | :---: | :---: |
| **Tài xế** | `driver01` | `taixe01@hutechbus.vn` | `123456` | `/driver` |
| **Phụ huynh** | `parent01` | `phuhuynh01@hutechbus.vn` | `123456` | `/parent` |
| **Quản trị viên** | `admin` | `admin@hutechbus.vn` | `123456` | `/admin` |

- **Bảo vệ Route (`RoleGuard`):** Truy cập `/admin`, `/driver`, `/parent` khi chưa đăng nhập sẽ tự chuyển về `/login`; truy cập nhầm vai trò sẽ tự chuyển về đúng trang của vai trò hiện tại kèm thông báo tiếng Việt.
- **Mã QR chia sẻ động:** Có sẵn trên `/login` và `/admin`, tự sinh mã QR theo `window.location.origin` (không hardcode domain) để quét nhanh mở trên điện thoại khi ra đường test GPS.
- **Đường dẫn xem nhanh:** `/track?bus=BUS-01` luôn sẵn sàng mở trực tiếp trên màn hình theo dõi.

---

## ✨ Tính năng theo vai trò

### 1. 🛡️ Quản trị viên — Admin (`/admin`)
- **Giám sát bản đồ tổng quan (Live Monitor):** Theo dõi đồng thời toàn bộ đội xe chạy trên OpenStreetMap, xem KPI trực tuyến (xe đang chạy, học sinh trên xe, số tuyến/trạm, cảnh báo mở), bám theo từng xe và kiểm tra chi tiết telemetry (tốc độ, tọa độ, tiến độ tuyến).
- **Quản lý đội xe buýt:** Thêm / sửa / xóa phương tiện, biển số định dạng Việt Nam, sức chứa, tài xế phụ trách, phân tuyến và trạng thái vận hành.
- **Quản lý tuyến đường & trạm dừng:** Thiết lập lộ trình theo ca sáng/chiều, màu sắc hiển thị bản đồ, thứ tự trạm và **nhấp trực tiếp trên bản đồ để chọn tọa độ GPS** khi tạo/sửa trạm.
- **Quản lý học sinh:** Tìm kiếm, lọc theo tuyến & trạng thái điểm danh, phân bổ trạm đón cố định, quản lý thông tin liên hệ phụ huynh và ghi chú đặc biệt.
- **Trung tâm cảnh báo sự cố:** Tiếp nhận sự cố từ tài xế theo thời gian thực, lọc theo trạng thái và xác nhận đã xử lý.

### 4. 📡 Theo dõi GPS Trực Tiếp Ngoài Đường — Live Track (`/track?bus=BUS-01`)
- **Đồng bộ Firebase Realtime Database:** Lắng nghe tọa độ sống tại `buses/{busId}/live` và vệt đường đi tại `buses/{busId}/history/{tripId}`.
- **Vẽ vệt đường đi thực tế (GPS Trail Polyline):** Hiển thị chính xác cung đường xe đã đi qua kèm điểm xuất phát, vòng tròn sai số GPS (`±m`), tốc độ (`km/h`) và hướng la bàn.
- **Cảnh báo mất tín hiệu GPS tự động:** Tự đếm từng giây từ gói tin gần nhất; cảnh báo vàng khi chậm quá `15 giây` và bật cảnh báo đỏ **MẤT TÍN HIỆU GPS** khi quá `30 giây`.
- **Tính khoảng cách & ETA linh hoạt đến trạm đích:** Cho phép chọn trạm trên tuyến, dùng **vị trí thực của máy đang xem** hoặc **nhấp trực tiếp lên bản đồ** để đặt điểm đích test ngoài đường.

### 2. 📱 Tài xế — Driver Mobile-First (`/driver`)
- **Phát GPS thật ngoài đường (`watchPosition`):** Tích hợp bộ lọc nhiễu GPS (loại sai số `> 65m`, lọc nhảy tọa độ `> 130 km/h`, lọc rung lắc tại chỗ `< 4m`, tự tính tốc độ & hướng đi khi iOS trả về `null`), tự động **giữ sáng màn hình (`Wake Lock API`)** và cảnh báo rõ nếu truy cập bằng `http://` không an toàn.
- **Giả lập chạy thử (`Simulate GPS`):** Phát trực tiếp gói tin chuẩn lên Firebase RTDB để test giữa 2 máy ngay cả khi đang ngồi trong nhà.
- **Điểm danh & Sự cố một chạm:** Thanh điều hướng đáy 4 tab (`Chuyến đi`, `Điểm danh`, `Bản đồ`, `Sự cố`), chia sẻ nhanh link `/track?bus=BUS-01`.

### 3. 👨‍👩‍👧 Phụ huynh — Parent Tracking (`/parent`)
- **Theo dõi vị trí xe real-time:** Bản đồ OpenStreetMap đánh dấu nổi bật **Trạm đón của con**, **Điểm trường** và vị trí xe buýt đang di chuyển.
- **Ước tính thời gian đến (Dynamic ETA):** Tự động tính khoảng cách dọc theo lộ trình còn lại (`km`) và thời gian dự kiến (`phút`) đến **trạm đón** (khi bé đang chờ đón) hoặc đến **trường học** (khi bé đã lên xe).
- **Trạng thái & nhật ký điểm danh của con:** Hiển thị trực quan trạng thái hiện tại, giờ lên/xuống xe và lịch sử điểm danh chi tiết trong ngày.
- **Cảnh báo tuyến & liên hệ nhanh:** Hiển thị banner cảnh báo ngay khi tuyến gặp kẹt xe/sự cố kèm nút gọi điện trực tiếp cho tài xế (`tel:`).

---

### 5. 🕒 Lịch sử hành trình & Phát lại tuyến xe (`/history` & Tab trong `/admin`)
- **Tự động lưu lại tuyến đường sau khi chạy:** Mỗi khi Tài xế bấm **Kết thúc chuyến** (hoặc hoàn thành 1 vòng mô phỏng / bấm **Lưu chuyến**), hệ thống tự động lưu toàn bộ chuỗi tọa độ GPS đã đi, tổng quãng đường (`km`), tốc độ trung bình/tối đa (`km/h`), giờ thực tế đi qua từng trạm và số học sinh đã trả vào **Firebase Realtime Database (`tripRecords/{tripId}`)** + `localStorage`.
- **Phát lại hành trình trên OpenStreetMap (Playback Replay):** Hỗ trợ thanh tua thời gian (scrubber), nút Phát/Tạm dừng, tốc độ tua `1x / 2x / 5x / 10x`, bảng đối chiếu giờ dự kiến vs giờ thực tế qua từng trạm, và nút **Xuất báo cáo CSV**.
- **Thiết lập trạm trên bản đồ & Ước lượng ETA theo tốc độ đo:** Cho phép ghim nhiều trạm trực tiếp trên bản đồ (`/track` và `/admin`), tự tính khoảng cách & giờ dự kiến đến từng trạm theo tốc độ đo GPS thực tế (kèm thanh trượt tốc độ dự tính khi xe chưa khởi hành).
- **Trang tải App về điện thoại & máy tính (`/install`):** Đường dẫn riêng (`https://bus.hutechvn.workers.dev/install`) hỗ trợ cài đặt PWA 1 chạm, hướng dẫn trực quan cho Android, iPhone (iOS Safari) và Windows/macOS, kèm mã QR tải app động.

### 6. ✨ Trợ lý AI Hướng Dẫn Màn Hình kiểu Google Gemini (`POST /api/ai-guide`)
- **Giao diện Side-Panel hiện đại:** Nút nổi **`Hỏi AI hướng dẫn`** góc phải dưới trên mọi trang (`/login`, `/driver`, `/parent`, `/admin`, `/track`), trượt bên phải trên máy tính (`410px`) và gọn dạng bottom-sheet trên điện thoại (`390x844`).
- **Chia sẻ ngữ cảnh phân quyền chặt chẽ:** Chip **`Đang chia sẻ: <trang hiện tại>`** kèm nút tắt/bật; tự động lọc dữ liệu theo đúng vai trò (Phụ huynh chỉ thấy con & xe của mình, không lộ dữ liệu học sinh khác hay quyền Admin).
- **Chụp màn hình & tải ảnh lỗi (Gemini Vision):** Nút **`+`** cho phép chụp trực tiếp màn hình hiện tại (tự loại trừ khung chat & nén `<= 1280px`) hoặc tải ảnh lỗi lên để AI xem và hướng dẫn từng bước bằng Markdown tiếng Việt.
- **Bảo mật khóa API tuyệt đối:** `GEMINI_API_KEY` chỉ đọc ở backend Cloudflare Workers (`POST /api/ai-guide`), không bao giờ lộ ra client. Cài secret trên Cloudflare Workers bằng:
  ```bash
  npx wrangler secret put GEMINI_API_KEY
  ```

---

## 🏗 Kiến trúc hệ thống

```mermaid
flowchart TB
    subgraph Clients["Giao diện Web Responsive (Next.js App Router + PWA)"]
        A["/admin<br/>Quản trị viên (SaaS Dashboard)"]
        D["/driver<br/>Tài xế (Mobile-First)"]
        P["/parent<br/>Phụ huynh (Realtime & ETA)"]
    end

    subgraph Core["Tầng Dịch vụ & Xử lý (services/ & lib/)"]
        TP["TrackingProvider<br/>(React Context + Toast + PWA)"]
        TS["TrackingStore<br/>(State & CRUD Engine)"]
        SIM["GpsSimulator<br/>(Nội suy Polyline 1x/2x/5x)"]
        GEO["GeoService<br/>(Haversine, Bearing, ETA)"]
        VAL["Zod Validators<br/>(Validation tiếng Việt)"]
    end

    subgraph DataLayer["Tầng Dữ liệu & Realtime (Dual Mode)"]
        SB["Supabase Cloud<br/>PostgreSQL + Realtime WebSocket"]
        DEMO["Demo Realtime Mode<br/>localStorage + BroadcastChannel"]
    end

    subgraph MapLayer["Bản đồ & Offline"]
        OSM["Leaflet + OpenStreetMap<br/>(Miễn phí, không cần API Key)"]
        SW["Service Worker (sw.js)<br/>Cache tĩnh & Tile bản đồ"]
    end

    A & D & P --> TP
    TP --> TS
    TP --> SIM
    SIM --> GEO
    SIM --> TS
    A & D --> VAL
    A & D & P --> OSM
    TS -- "Khi có .env.local" --> SB
    TS -- "Mặc định không cần key" --> DEMO
    OSM -.-> SW
```

---

## 🛠 Công nghệ sử dụng

| Thành phần | Công nghệ | Vai trò |
| :--- | :--- | :--- |
| **Framework** | Next.js 15 (App Router) + React 19 | Routing, SSR/Static prerendering, Web App Manifest |
| **Ngôn ngữ** | TypeScript 5.8 (`strict: true`) | An toàn kiểu dữ liệu xuyên suốt toàn dự án |
| **Giao diện** | Tailwind CSS v4 + Lucide Icons + Font `Be Vietnam Pro` | Bố cục SaaS Dashboard sạch sẽ, sắc nét tiếng Việt |
| **Bản đồ** | Leaflet 1.9 + OpenStreetMap | Hiển thị đa tuyến, marker động, chọn tọa độ miễn phí |
| **Backend & DB** | Supabase (`@supabase/supabase-js`) | PostgreSQL, RLS Policies & Realtime Subscriptions |
| **Validation** | Zod 3.24 | Kiểm tra dữ liệu form chặt chẽ với thông báo lỗi tiếng Việt |
| **PWA** | Manifest + Service Worker (`/sw.js`) | Cài đặt như app native, hoạt động ổn định khi chập chờn mạng |

---

## 📂 Cấu trúc thư mục

```text
school-bus-tracking/
├── app/                         # Next.js App Router
│   ├── admin/page.tsx           # Giao diện Quản trị viên
│   ├── driver/page.tsx          # Giao diện Tài xế (Mobile-first)
│   ├── parent/page.tsx          # Giao diện Phụ huynh
│   ├── page.tsx                 # Trang tổng quan & cổng chọn vai trò
│   ├── layout.tsx               # Font tiếng Việt, Metadata, Provider
│   ├── globals.css              # Tailwind v4 & Leaflet custom styles
│   └── manifest.ts              # Cấu hình PWA Manifest
├── components/
│   ├── admin/                   # AdminDashboard, LiveMonitor, Bus/Route/Student/Incident CRUD
│   ├── driver/                  # DriverApp (Chuyến đi, Điểm danh, Bản đồ, Sự cố)
│   ├── parent/                  # ParentApp (Realtime Map, ETA, Điểm danh, Liên hệ)
│   ├── home/                    # LandingPortal
│   ├── map/                     # BusMap (dynamic ssr:false) & BusMapInner (Leaflet)
│   ├── layout/                  # TopNav (Chuyển vai trò, Simulate GPS, Cài PWA)
│   ├── providers/               # TrackingProvider (Store + Simulator + Toast + PWA)
│   ├── pwa/                     # PwaRegistrar (Đăng ký SW & cảnh báo Offline)
│   └── ui/                      # Modal, ConfirmDialog, ToastContainer
├── services/
│   ├── trackingStore.ts         # Engine dữ liệu & đồng bộ Realtime (Supabase / Demo)
│   ├── gpsSimulator.ts          # Trình mô phỏng GPS đa xe theo tuyến (1x / 2x / 5x)
│   ├── geoService.ts            # Thuật toán Haversine, nội suy tuyến & tính ETA
│   └── supabaseMapper.ts        # Ánh xạ schema PostgreSQL <-> TypeScript
├── types/
│   └── index.ts                 # Định nghĩa toàn bộ Interface & Type
├── data/mock/
│   ├── seedData.ts              # Dữ liệu mẫu thực tế tại TP.HCM
│   └── index.ts
├── lib/
│   ├── supabase.ts              # Khởi tạo Supabase Client an toàn
│   ├── validators.ts            # Schema Zod validation tiếng Việt
│   └── utils.ts                 # Format thời gian, SĐT, bảng màu trạng thái
├── supabase/
│   ├── schema.sql               # Khởi tạo 6 bảng + Index + RLS + Realtime
│   └── seed.sql                 # Dữ liệu mẫu sẵn sàng import vào Supabase
└── public/
    ├── sw.js                    # Service Worker cache trang & tile OSM
    └── icons/                   # Bộ biểu tượng PWA (192px, 512px, Apple Touch, SVG)
```

---

## 🗄️ Dữ liệu mẫu tích hợp sẵn

Hệ thống được nạp sẵn dữ liệu mẫu thử nghiệm (Admin có thể tự tạo/xóa và chấm tuyến đường, trạm đón, điểm đích bất kỳ trên bản đồ):

| Mã tuyến | Tên tuyến đường | Xe phụ trách | Tài xế | Số trạm | Học sinh |
| :---: | :--- | :---: | :--- | :---: | :---: |
| **T01** | Bình Thạnh – Quận 1 (Vinhomes → Hàng Xanh → CV Lê Văn Tám) | `51B-248.19` | Nguyễn Văn Minh | 5 trạm | 5 em |
| **T02** | Quận 7 – Quận 4 – Quận 1 (Phú Mỹ Hưng → Lotte Q7 → Bến Thành) | `51B-392.45` | Trần Hoàng Nam | 5 trạm | 4 em |
| **T03** | Phú Nhuận – Quận 3 – Quận 1 (Phan Xích Long → Cầu Công Lý → Tân Định) | `51B-605.88` | Lê Quốc Bảo | 5 trạm | 3 em |

---

## 🚀 Hướng dẫn cài đặt & chạy thử

### Yêu cầu môi trường
- **Node.js** `>= 18.18` (khuyến nghị Node.js 20+ hoặc 22 LTS)
- **npm** `>= 9`

### Cài đặt và khởi chạy nhanh (Chế độ Demo Realtime)

```bash
# 1. Clone repository
git clone https://github.com/Hongocbao/School-Bus-Tracking.git
cd School-Bus-Tracking

# 2. Cài đặt dependencies
npm install

# 3. Chạy môi trường phát triển
npm run dev
```

Mở trình duyệt tại **[http://localhost:3000](http://localhost:3000)**.

### Kiểm tra chất lượng & Build Production

```bash
npm run typecheck   # Kiểm tra TypeScript strict mode
npm run build       # Biên dịch production bundle
npm run start       # Khởi chạy bản production
```

---

## 🔥 Kết nối Firebase Realtime Database & Test ngoài đường (2 thiết bị)

Hệ thống hỗ trợ sẵn **Firebase Realtime Database** theo đúng cấu trúc `buses/{busId}/live` và `buses/{busId}/history/{tripId}` để điện thoại tài xế truyền GPS thật sang máy phụ huynh/admin qua mạng 4G/Wi-Fi.

### Bước 1: Tạo Web App & bật Realtime Database trên Firebase Console
1. Mở dự án Firebase của bạn (ví dụ `school-bus-tracking-ac347`).
2. Tại **Project Overview**, bấm **+ Add app** → chọn biểu tượng **Web (`</>`)** → đặt tên `School Bus Web` → sao chép thông số trong `firebaseConfig`.
3. Vào menu trái **Build → Realtime Database → Create Database** → chọn khu vực **Singapore (`asia-southeast1`)** → bắt đầu ở chế độ **Test mode** (hoặc dán file [`firebase/database.rules.json`](./firebase/database.rules.json) vào tab **Rules**).

### Bước 2: Dán cấu hình vào `.env.local`
Tạo file `.env.local` ở thư mục gốc (từ [`.env.example`](./.env.example)):

```env
NEXT_PUBLIC_FIREBASE_API_KEY=AIzaSy...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=school-bus-tracking-ac347.firebaseapp.com
NEXT_PUBLIC_FIREBASE_DATABASE_URL=https://school-bus-tracking-ac347-default-rtdb.asia-southeast1.firebasedatabase.app
NEXT_PUBLIC_FIREBASE_PROJECT_ID=school-bus-tracking-ac347
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=school-bus-tracking-ac347.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567890
NEXT_PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abcdef123456
```

### Bước 3: Deploy lên Cloudflare Workers (tên miền ngắn gọn `https://bus.hutechvn.workers.dev`, HTTPS tự động)
1. Dự án đã cấu hình sẵn [`wrangler.jsonc`](./wrangler.jsonc) với tên Worker ngắn gọn `"name": "bus"` và [`open-next.config.ts`](./open-next.config.ts).
2. Trên Cloudflare Dashboard (hoặc qua Workers Builds), đặt Build command: `npm run cf:build`, Deploy command: `npx wrangler deploy`, và cấu hình 7 biến `NEXT_PUBLIC_FIREBASE_*` ở trên.
3. **Test ngoài đường với 2 thiết bị:**
   - **Thiết bị 1 (Điện thoại di chuyển):** Quét **Mã QR** từ `/login` → đăng nhập `driver01` → bấm **Bắt đầu phát GPS thật ngoài đường** (tự động lọc nhiễu & giữ sáng màn hình).
   - **Thiết bị 2 (Laptop/Điện thoại theo dõi):** Mở `/track?bus=BUS-01` → bấm **Vị trí của tôi** để theo dõi xe chạy trực tiếp, vệt đường đi, tốc độ và ETA đếm ngược!

---

## ☁️ Kết nối Supabase Realtime (Tùy chọn cho CRUD quản trị)

Khi muốn chuyển từ chế độ Demo sang cơ sở dữ liệu đám mây thật trên **Supabase**:

1. Tạo một project mới tại [supabase.com](https://supabase.com).
2. Mở **SQL Editor** và chạy lần lượt 2 file SQL:
   - [`supabase/schema.sql`](./supabase/schema.sql) — Tạo 6 bảng (`routes`, `stops`, `buses`, `students`, `attendance_logs`, `incidents`), cấu hình RLS và bật `supabase_realtime`.
   - [`supabase/seed.sql`](./supabase/seed.sql) — Nạp toàn bộ dữ liệu mẫu tiếng Việt.
3. Tạo file `.env.local` từ `.env.example`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-public-key>
```

4. Khởi động lại server (`npm run dev`). Huy hiệu ở thanh điều hướng trên cùng sẽ tự động chuyển từ **Demo Realtime** sang **Supabase Live**.

---

## 🎬 Kịch bản Demo nhanh trong 2 phút

Để trình bày đầy đủ luồng hoạt động thời gian thực trước hội đồng hoặc người dùng:

1. **Mở 3 tab trình duyệt song song:**
   - Tab 1: `http://localhost:3000/admin` (Quản trị viên)
   - Tab 2: `http://localhost:3000/driver` (Tài xế — có thể thu nhỏ chiều rộng cửa sổ như điện thoại)
   - Tab 3: `http://localhost:3000/parent` (Phụ huynh — mặc định theo dõi bé *Trần Minh Anh*, trạm *Ngã tư Hàng Xanh*)
2. **Bật mô phỏng GPS:** Nhấn nút **Mô phỏng xe chạy (Simulate GPS)** ở góc phải trên cùng (chọn tốc độ `2x` hoặc `5x`). Quan sát xe di chuyển đồng bộ trên bản đồ cả 3 tab và **ETA đếm ngược** trên trang Phụ huynh.
3. **Điểm danh thời gian thực:** Sang tab **Tài xế → Điểm danh**, nhấn **Lên xe** cho bé *Trần Minh Anh*. Quay lại tab **Phụ huynh** thấy trạng thái đổi tức thời sang *"Đã lên xe buýt"* và ETA tự chuyển sang tính thời gian đến điểm đích cuối tuyến.
4. **Cảnh báo sự cố tức thời:** Sang tab **Tài xế → Sự cố**, chọn loại *Kẹt xe* hoặc *Hỏng xe* và gửi cảnh báo. Quan sát banner cảnh báo lập tức xuất hiện trên cả trang **Admin** (có thể bấm *"Đánh dấu đã xử lý"*) và trang **Phụ huynh**.
5. **Thử nghiệm CRUD & Chọn tọa độ bản đồ:** Tại **Admin → Tuyến & Trạm dừng → Thêm trạm dừng**, nhấp trực tiếp lên bản đồ OpenStreetMap để tự điền tọa độ Lat/Lng và thử validate form.

---

## 📲 Hỗ trợ PWA (Progressive Web App)

- Cung cấp Web App Manifest tự động tại `/manifest.webmanifest` với lối tắt nhanh (`Admin`, `Tài xế`, `Phụ huynh`).
- Service Worker tại [`public/sw.js`](./public/sw.js) lưu đệm tài nguyên tĩnh và các tile bản đồ OpenStreetMap theo chiến lược *Stale-While-Revalidate*.
- Hỗ trợ nút **Cài đặt ứng dụng (Cài PWA)** khi trình duyệt phát hiện điều kiện cài đặt và hiển thị thanh cảnh báo khi thiết bị mất mạng.

---

## 🗺️ Hướng phát triển tiếp theo (Roadmap)

- [ ] Tích hợp xác thực người dùng & phân quyền RBAC thật bằng **Supabase Auth** (Admin / Driver / Parent).
- [ ] Gửi thông báo đẩy (**Web Push Notifications**) khi xe sắp đến trạm trong vòng 5 phút hoặc khi học sinh vừa lên/xuống xe.
- [ ] Điểm danh nhanh bằng **Mã QR / Thẻ NFC học sinh** trực tiếp từ camera điện thoại tài xế.
- [ ] Báo cáo thống kê lịch sử hành trình, tỷ lệ đúng giờ và xuất file Excel/PDF cho ban giám hiệu.

---

## 📄 Giấy phép

Dự án phục vụ mục đích học tập, nghiên cứu và triển khai thực tế hệ thống đưa đón học sinh thông minh.
