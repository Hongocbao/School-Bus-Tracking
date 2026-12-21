-- ============================================================================
-- HỆ THỐNG GIÁM SÁT XE BUÝT ĐƯA ĐÓN HỌC SINH (SCHOOL BUS TRACKING)
-- Schema PostgreSQL + Supabase Realtime
-- ============================================================================

-- 1. Bảng Tuyến đường (routes)
CREATE TABLE IF NOT EXISTS public.routes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  color TEXT NOT NULL DEFAULT '#2563EB',
  shift TEXT NOT NULL DEFAULT 'morning' CHECK (shift IN ('morning', 'afternoon')),
  start_time TEXT NOT NULL DEFAULT '06:30',
  end_time TEXT NOT NULL DEFAULT '07:20',
  waypoints JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Bảng Trạm dừng (stops)
CREATE TABLE IF NOT EXISTS public.stops (
  id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 1,
  scheduled_time TEXT NOT NULL DEFAULT '06:30',
  is_school BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stops_route_order ON public.stops(route_id, order_index);

-- 3. Bảng Xe buýt (buses)
CREATE TABLE IF NOT EXISTS public.buses (
  id TEXT PRIMARY KEY,
  plate_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 16 CHECK (capacity >= 4 AND capacity <= 60),
  driver_name TEXT NOT NULL,
  driver_phone TEXT NOT NULL,
  route_id TEXT REFERENCES public.routes(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('running', 'idle', 'maintenance', 'delayed')),
  trip_status TEXT NOT NULL DEFAULT 'not_started' CHECK (trip_status IN ('not_started', 'in_progress', 'completed')),
  current_lat DOUBLE PRECISION NOT NULL DEFAULT 10.7881,
  current_lng DOUBLE PRECISION NOT NULL DEFAULT 106.7026,
  speed_kmh DOUBLE PRECISION NOT NULL DEFAULT 0,
  heading DOUBLE PRECISION NOT NULL DEFAULT 0,
  current_stop_index INTEGER NOT NULL DEFAULT 0,
  route_progress DOUBLE PRECISION NOT NULL DEFAULT 0,
  trip_started_at TIMESTAMPTZ,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Bảng Học sinh (students)
CREATE TABLE IF NOT EXISTS public.students (
  id TEXT PRIMARY KEY,
  student_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  grade TEXT NOT NULL,
  parent_name TEXT NOT NULL,
  parent_phone TEXT NOT NULL,
  route_id TEXT NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  stop_id TEXT NOT NULL REFERENCES public.stops(id) ON DELETE CASCADE,
  attendance_status TEXT NOT NULL DEFAULT 'waiting' CHECK (attendance_status IN ('waiting', 'boarded', 'dropped_off', 'absent')),
  boarded_at TIMESTAMPTZ,
  dropped_off_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_students_route ON public.students(route_id);
CREATE INDEX IF NOT EXISTS idx_students_stop ON public.students(stop_id);

-- 5. Bảng Lịch sử điểm danh (attendance_logs)
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  bus_id TEXT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  bus_plate TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'boarded', 'dropped_off', 'absent')),
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  stop_name TEXT NOT NULL DEFAULT '',
  note TEXT DEFAULT '',
  recorded_by TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_attendance_logs_student ON public.attendance_logs(student_id, timestamp DESC);

-- 6. Bảng Cảnh báo sự cố (incidents)
CREATE TABLE IF NOT EXISTS public.incidents (
  id TEXT PRIMARY KEY,
  bus_id TEXT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  bus_plate TEXT NOT NULL,
  route_id TEXT REFERENCES public.routes(id) ON DELETE SET NULL,
  route_name TEXT NOT NULL DEFAULT '',
  driver_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('traffic_jam', 'breakdown', 'weather', 'medical', 'other')),
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'critical')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  location_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_incidents_status ON public.incidents(status, created_at DESC);

-- ============================================================================
-- BẬT ROW LEVEL SECURITY (MVP DEMO POLICY - Tùy chỉnh theo Supabase Auth khi lên production)
-- ============================================================================
ALTER TABLE public.routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['routes', 'stops', 'buses', 'students', 'attendance_logs', 'incidents']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "mvp_full_access_%s" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "mvp_full_access_%s" ON public.%I FOR ALL USING (true) WITH CHECK (true);',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- BẬT SUPABASE REALTIME CHO TẤT CẢ CÁC BẢNG
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['routes', 'stops', 'buses', 'students', 'attendance_logs', 'incidents']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
