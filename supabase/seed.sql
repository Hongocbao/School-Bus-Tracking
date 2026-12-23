-- ============================================================================
-- DỮ LIỆU MẪU (SEED DATA) - HỆ THỐNG GIÁM SÁT XE BUÝT ĐƯA ĐÓN HỌC SINH (TP.HCM)
-- Chạy sau khi đã thực thi supabase/schema.sql
-- ============================================================================

INSERT INTO public.routes (id, code, name, description, color, shift, start_time, end_time, waypoints, is_active)
VALUES
  (
    'route-01',
    'T01',
    'Tuyến 01: Bình Thạnh – Quận 1',
    'Đón học sinh khu vực Vinhomes Central Park, Ngã tư Hàng Xanh, Điện Biên Phủ và Công viên Lê Văn Tám.',
    '#2563EB',
    'morning',
    '06:30',
    '07:20',
    '[{"lat":10.7945,"lng":106.7218},{"lat":10.7966,"lng":106.7186},{"lat":10.7991,"lng":106.7155},{"lat":10.8012,"lng":106.7113},{"lat":10.7988,"lng":106.7085},{"lat":10.7962,"lng":106.7054},{"lat":10.7939,"lng":106.7016},{"lat":10.7916,"lng":106.6982},{"lat":10.7897,"lng":106.6941},{"lat":10.7875,"lng":106.6968},{"lat":10.7866,"lng":106.7003},{"lat":10.7881,"lng":106.7026}]'::jsonb,
    true
  ),
  (
    'route-02',
    'T02',
    'Tuyến 02: Quận 7 – Quận 4 – Quận 1',
    'Đón học sinh từ Phú Mỹ Hưng, Lotte Mart Quận 7 qua cầu Kênh Tẻ, Khánh Hội và khu vực trung tâm Quận 1.',
    '#059669',
    'morning',
    '06:20',
    '07:20',
    '[{"lat":10.7294,"lng":106.7192},{"lat":10.7308,"lng":106.7128},{"lat":10.7335,"lng":106.7054},{"lat":10.7408,"lng":106.7016},{"lat":10.7478,"lng":106.7008},{"lat":10.7536,"lng":106.7002},{"lat":10.7595,"lng":106.6997},{"lat":10.7662,"lng":106.6981},{"lat":10.7725,"lng":106.6980},{"lat":10.7784,"lng":106.6992},{"lat":10.7845,"lng":106.7019},{"lat":10.7881,"lng":106.7026}]'::jsonb,
    true
  ),
  (
    'route-03',
    'T03',
    'Tuyến 03: Phú Nhuận – Quận 3 – Quận 1',
    'Đón học sinh khu dân cư Phan Xích Long, Ngã tư Phú Nhuận, Cầu Công Lý và khu vực Nhà thờ Tân Định.',
    '#D97706',
    'morning',
    '06:35',
    '07:20',
    '[{"lat":10.7996,"lng":106.6890},{"lat":10.8004,"lng":106.6844},{"lat":10.7991,"lng":106.6805},{"lat":10.7948,"lng":106.6824},{"lat":10.7905,"lng":106.6846},{"lat":10.7882,"lng":106.6878},{"lat":10.7890,"lng":106.6908},{"lat":10.7889,"lng":106.6952},{"lat":10.7876,"lng":106.6995},{"lat":10.7881,"lng":106.7026}]'::jsonb,
    true
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.stops (id, route_id, name, address, lat, lng, order_index, scheduled_time, is_school)
VALUES
  ('stop-101', 'route-01', 'Vinhomes Central Park', '208 Nguyễn Hữu Cảnh, P.22, Bình Thạnh', 10.7945, 106.7218, 1, '06:30', false),
  ('stop-102', 'route-01', 'Ngã tư Hàng Xanh', 'Ngã tư Hàng Xanh, Điện Biên Phủ, Bình Thạnh', 10.8012, 106.7113, 2, '06:42', false),
  ('stop-103', 'route-01', 'Đại học Hồng Bàng', '215 Điện Biên Phủ, P.15, Bình Thạnh', 10.7962, 106.7054, 3, '06:52', false),
  ('stop-104', 'route-01', 'Công viên Lê Văn Tám', 'Võ Thị Sáu, P. Đa Kao, Quận 1', 10.7897, 106.6941, 4, '07:05', false),
  ('stop-105', 'route-01', 'Điểm đích cuối tuyến (Trường học)', '18 Nguyễn Thị Minh Khai, Quận 1', 10.7881, 106.7026, 5, '07:18', true),

  ('stop-201', 'route-02', 'Phú Mỹ Hưng – Crescent Mall', '101 Tôn Dật Tiên, Tân Phú, Quận 7', 10.7294, 106.7192, 1, '06:20', false),
  ('stop-202', 'route-02', 'Lotte Mart Quận 7', '469 Nguyễn Hữu Thọ, Tân Hưng, Quận 7', 10.7408, 106.7016, 2, '06:35', false),
  ('stop-203', 'route-02', 'Đường Khánh Hội (Quận 4)', '150 Khánh Hội, P.6, Quận 4', 10.7595, 106.6997, 3, '06:50', false),
  ('stop-204', 'route-02', 'Vòng xoay Chợ Bến Thành', 'Lê Lợi, P. Bến Thành, Quận 1', 10.7725, 106.6980, 4, '07:05', false),
  ('stop-205', 'route-02', 'Điểm đích cuối tuyến (Trường học)', '18 Nguyễn Thị Minh Khai, Quận 1', 10.7881, 106.7026, 5, '07:20', true),

  ('stop-301', 'route-03', 'Khu dân cư Phan Xích Long', '185 Phan Xích Long, P.2, Phú Nhuận', 10.7996, 106.6890, 1, '06:35', false),
  ('stop-302', 'route-03', 'Ngã tư Phú Nhuận', 'Phan Đăng Lưu – Nguyễn Kiệm, Phú Nhuận', 10.7991, 106.6805, 2, '06:45', false),
  ('stop-303', 'route-03', 'Cầu Công Lý (Quận 3)', 'Nam Kỳ Khởi Nghĩa, P.8, Quận 3', 10.7905, 106.6846, 3, '06:56', false),
  ('stop-304', 'route-03', 'Nhà thờ Tân Định', '289 Hai Bà Trưng, P.8, Quận 3', 10.7890, 106.6908, 4, '07:06', false),
  ('stop-305', 'route-03', 'Điểm đích cuối tuyến (Trường học)', '18 Nguyễn Thị Minh Khai, Quận 1', 10.7881, 106.7026, 5, '07:18', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.buses (id, plate_number, name, capacity, driver_name, driver_phone, route_id, status, trip_status, current_lat, current_lng, speed_kmh, heading, current_stop_index, route_progress, trip_started_at)
VALUES
  ('bus-01', '51B-248.19', 'Xe Buýt 01 (Hyundai Solati)', 16, 'Nguyễn Văn Minh', '0903456781', 'route-01', 'running', 'in_progress', 10.8002, 106.7131, 28, 295, 1, 0.24, NOW() - INTERVAL '18 minutes'),
  ('bus-02', '51B-392.45', 'Xe Buýt 02 (Hyundai County)', 29, 'Trần Hoàng Nam', '0918234562', 'route-02', 'running', 'in_progress', 10.7478, 106.7008, 34, 356, 2, 0.36, NOW() - INTERVAL '24 minutes'),
  ('bus-03', '51B-605.88', 'Xe Buýt 03 (Thaco Meadow)', 24, 'Lê Quốc Bảo', '0987654323', 'route-03', 'idle', 'not_started', 10.7996, 106.6890, 0, 270, 0, 0, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.students (id, student_code, full_name, grade, parent_name, parent_phone, route_id, stop_id, attendance_status, boarded_at, notes)
VALUES
  ('stu-01', 'HS2026-001', 'Nguyễn Gia Bảo', 'Lớp 3A1', 'Nguyễn Thị Thu Hương', '0909112233', 'route-01', 'stop-101', 'boarded', NOW() - INTERVAL '14 minutes', 'Ngồi hàng ghế đầu, dễ say xe.'),
  ('stu-02', 'HS2026-002', 'Trần Minh Anh', 'Lớp 5B2', 'Trần Quốc Tuấn', '0908223344', 'route-01', 'stop-102', 'waiting', NULL, 'Phụ huynh đưa ra cổng trước 5 phút.'),
  ('stu-03', 'HS2026-003', 'Phạm Hoàng Khang', 'Lớp 2A3', 'Phạm Thanh Mai', '0912334455', 'route-01', 'stop-103', 'waiting', NULL, ''),
  ('stu-04', 'HS2026-004', 'Lê Ngọc Khánh Vy', 'Lớp 4A1', 'Lê Văn Hùng', '0938445566', 'route-01', 'stop-104', 'waiting', NULL, ''),
  ('stu-05', 'HS2026-005', 'Võ Đức Anh', 'Lớp 1A2', 'Võ Minh Trí', '0977556677', 'route-01', 'stop-101', 'absent', NULL, 'Phụ huynh xin nghỉ phép do bé bị sốt nhẹ.'),
  ('stu-06', 'HS2026-006', 'Đặng Thảo Nhi', 'Lớp 4B1', 'Đặng Hoàng Long', '0903667788', 'route-02', 'stop-201', 'boarded', NOW() - INTERVAL '20 minutes', ''),
  ('stu-07', 'HS2026-007', 'Bùi Nhật Minh', 'Lớp 6A1', 'Bùi Thị Lan Anh', '0919778899', 'route-02', 'stop-202', 'boarded', NOW() - INTERVAL '9 minutes', ''),
  ('stu-08', 'HS2026-008', 'Hoàng Bảo Trâm', 'Lớp 3A2', 'Hoàng Văn Phúc', '0933889900', 'route-02', 'stop-203', 'waiting', NULL, ''),
  ('stu-09', 'HS2026-009', 'Ngô Thành Đạt', 'Lớp 5A1', 'Ngô Kim Ngân', '0989990011', 'route-02', 'stop-204', 'waiting', NULL, ''),
  ('stu-10', 'HS2026-010', 'Đỗ Phương Linh', 'Lớp 2A1', 'Đỗ Quang Huy', '0902123456', 'route-03', 'stop-301', 'waiting', NULL, ''),
  ('stu-11', 'HS2026-011', 'Huỳnh Tấn Phát', 'Lớp 7A2', 'Huỳnh Thị Mỹ Hạnh', '0914234567', 'route-03', 'stop-302', 'waiting', NULL, ''),
  ('stu-12', 'HS2026-012', 'Trương Ngọc Bảo Hân', 'Lớp 1A1', 'Trương Công Minh', '0945345678', 'route-03', 'stop-304', 'waiting', NULL, '')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.attendance_logs (id, student_id, student_name, bus_id, bus_plate, status, timestamp, stop_name, note, recorded_by)
VALUES
  ('log-01', 'stu-01', 'Nguyễn Gia Bảo', 'bus-01', '51B-248.19', 'boarded', NOW() - INTERVAL '14 minutes', 'Vinhomes Central Park', 'Điểm danh lên xe đúng giờ', 'Nguyễn Văn Minh'),
  ('log-02', 'stu-05', 'Võ Đức Anh', 'bus-01', '51B-248.19', 'absent', NOW() - INTERVAL '16 minutes', 'Vinhomes Central Park', 'Phụ huynh báo nghỉ phép', 'Nguyễn Văn Minh'),
  ('log-03', 'stu-06', 'Đặng Thảo Nhi', 'bus-02', '51B-392.45', 'boarded', NOW() - INTERVAL '20 minutes', 'Phú Mỹ Hưng – Crescent Mall', 'Đã lên xe an toàn', 'Trần Hoàng Nam'),
  ('log-04', 'stu-07', 'Bùi Nhật Minh', 'bus-02', '51B-392.45', 'boarded', NOW() - INTERVAL '9 minutes', 'Lotte Mart Quận 7', 'Đã lên xe an toàn', 'Trần Hoàng Nam')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.incidents (id, bus_id, bus_plate, route_id, route_name, driver_name, type, severity, title, description, lat, lng, location_name, status, created_at, resolved_at)
VALUES
  ('inc-01', 'bus-01', '51B-248.19', 'route-01', 'Tuyến 01: Bình Thạnh – Quận 1', 'Nguyễn Văn Minh', 'traffic_jam', 'medium', 'Ùn tắc giao thông gần Ngã tư Hàng Xanh', 'Lưu lượng phương tiện đông giờ cao điểm hướng về Điện Biên Phủ, xe dự kiến đến trạm tiếp theo chậm khoảng 4-5 phút.', 10.8002, 106.7131, 'Đường Điện Biên Phủ – Gần Ngã tư Hàng Xanh', 'open', NOW() - INTERVAL '6 minutes', NULL),
  ('inc-02', 'bus-02', '51B-392.45', 'route-02', 'Tuyến 02: Quận 7 – Quận 4 – Quận 1', 'Trần Hoàng Nam', 'weather', 'low', 'Mưa rào nhẹ khu vực cầu Kênh Tẻ', 'Tài xế giảm tốc độ xuống 30 km/h để đảm bảo an toàn, không ảnh hưởng lịch trình đón học sinh.', 10.7518, 106.7004, 'Cầu Kênh Tẻ, Quận 7', 'resolved', NOW() - INTERVAL '38 minutes', NOW() - INTERVAL '25 minutes')
ON CONFLICT (id) DO NOTHING;
