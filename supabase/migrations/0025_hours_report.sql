-- ============================================================================
-- 0025 — تقرير الساعات لفترة زمنية دقيقة (تاريخ/وقت)
-- ============================================================================
-- يختلف عن الدوال القائمة:
--   • loma_attendance_hours / rpc_employee_hours تعمل بالـ **تاريخ** (يوم كامل)
--     وتتجاهل الجلسات المفتوحة، وتنسب الساعة كاملة ليوم check_in.
--   • هذه الدالة تعمل بـ **timestamptz** وتقصّ كل جلسة على حدود الفترة،
--     فتجيب «كم ساعة عمل فعلية وقعت بين لحظتين» بدقة الثانية.
--
-- الحالات المعالَجة:
--   ١) جلسة تبدأ قبل p_from  → يُحسب الجزء من p_from فقط (GREATEST).
--   ٢) جلسة تنتهي بعد p_to   → يُحسب الجزء حتى p_to فقط   (LEAST).
--   ٣) جلسة مفتوحة (بلا انصراف) → تُحسب حتى p_to أو now() أيهما أقل،
--      وتُعلَّم is_open = true حتى يعرف المستخدم أنها ساعات جارية لا نهائية.
--   ٤) جلسة تمتد عبر منتصف الليل → تُقسَّم على الأيام بتوقيت القاهرة
--      (generate_series بحدود كل يوم محلي)، فلا تُنسب كلها ليوم واحد.
--   ٥) المنطقة الزمنية: كل العرض/التقسيم بـ Africa/Cairo، والحدود timestamptz
--      فلا تتأثر بساعة المتصفح.
--
-- الأداء: نطاق واحد على (check_in) + idx قائم، ولا نستخدم generate_series
-- على الأيام إلا بعد تصفية الجلسات المتقاطعة فقط.
-- ============================================================================

BEGIN;

-- فهرس يخدم قصّ الفترة (جلسة تقع بين لحظتين)
CREATE INDEX IF NOT EXISTS attendance_sessions_check_in_idx
  ON public.attendance_sessions (check_in);

CREATE INDEX IF NOT EXISTS attendance_sessions_open_idx
  ON public.attendance_sessions (employee_id) WHERE check_out IS NULL;

-- ---------------------------------------------------------------------------
-- التقرير المجمّع: الإجمالي + التفصيل اليومي + تفصيل الموظفين
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_hours_report(
  p_from timestamptz,
  p_to   timestamptz,
  p_employee_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_me   uuid;
  v_res  jsonb;
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION 'حدّد بداية ونهاية الفترة' USING ERRCODE = '22023';
  END IF;
  IF p_to <= p_from THEN
    RAISE EXCEPTION 'نهاية الفترة يجب أن تكون بعد بدايتها' USING ERRCODE = '22023';
  END IF;
  IF p_to - p_from > interval '400 days' THEN
    RAISE EXCEPTION 'الفترة طويلة جداً — الحد الأقصى ٤٠٠ يوم' USING ERRCODE = '22023';
  END IF;

  -- الموظف لا يرى إلا ساعاته
  IF v_role <> 'owner' THEN
    SELECT e.id INTO v_me
      FROM public.employees e
     WHERE e.profile_id = auth.uid()
     LIMIT 1;
    IF v_me IS NULL THEN
      RAISE EXCEPTION 'لا يوجد ملف موظف مرتبط بحسابك' USING ERRCODE = '42501';
    END IF;
    IF p_employee_id IS NOT NULL AND p_employee_id <> v_me THEN
      RAISE EXCEPTION 'غير مصرّح بعرض ساعات موظف آخر' USING ERRCODE = '42501';
    END IF;
    p_employee_id := v_me;
  END IF;

  WITH bounds AS (
    SELECT
      p_from AS t0,
      p_to   AS t1,
      (p_from AT TIME ZONE 'Africa/Cairo')::date AS d0,
      (p_to   AT TIME ZONE 'Africa/Cairo')::date AS d1
  ),
  -- الجلسات المتقاطعة مع الفترة (المفتوحة تُقابَل بـ now())
  clipped AS (
    SELECT
      s.id,
      s.employee_id,
      s.work_date,
      s.check_in,
      s.check_out,
      GREATEST(s.check_in, b.t0) AS seg_from,
      LEAST(COALESCE(s.check_out, LEAST(now(), b.t1)), b.t1) AS seg_to,
      (s.check_out IS NULL) AS is_open
    FROM public.attendance_sessions s, bounds b
    WHERE s.check_in < b.t1
      AND COALESCE(s.check_out, now()) > b.t0
      AND (p_employee_id IS NULL OR s.employee_id = p_employee_id)
  ),
  valid AS (
    SELECT * FROM clipped WHERE seg_to > seg_from
  ),
  -- تقسيم كل جلسة على الأيام المحلية (بتوقيت القاهرة)
  per_day AS (
    SELECT
      v.employee_id,
      d::date AS day,
      GREATEST(v.seg_from, (d::date::timestamp AT TIME ZONE 'Africa/Cairo')) AS a,
      LEAST(v.seg_to, ((d::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo')) AS z
    FROM valid v
    CROSS JOIN LATERAL generate_series(
      (GREATEST(v.seg_from, (SELECT t0 FROM bounds)) AT TIME ZONE 'Africa/Cairo')::date::timestamp,
      (v.seg_to AT TIME ZONE 'Africa/Cairo')::date::timestamp,
      interval '1 day'
    ) d
  ),
  day_hours AS (
    SELECT
      employee_id,
      day,
      ROUND(SUM(EXTRACT(EPOCH FROM (z - a)) / 3600.0), 2) AS hours
    FROM per_day
    WHERE z > a
    GROUP BY employee_id, day
  ),
  by_emp AS (
    SELECT
      v.employee_id,
      ROUND(SUM(EXTRACT(EPOCH FROM (v.seg_to - v.seg_from)) / 3600.0), 2) AS hours,
      COUNT(*)::int AS sessions,
      COUNT(*) FILTER (WHERE v.is_open)::int AS open_sessions,
      MIN(v.check_in) AS first_in,
      MAX(v.check_out) AS last_out
    FROM valid v
    GROUP BY v.employee_id
  )
  SELECT jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'total_hours', COALESCE((SELECT ROUND(SUM(EXTRACT(EPOCH FROM (seg_to - seg_from)) / 3600.0), 2) FROM valid), 0),
    'sessions_count', COALESCE((SELECT COUNT(*) FROM valid), 0),
    'open_sessions', COALESCE((SELECT COUNT(*) FROM valid WHERE is_open), 0),
    'total_days', COALESCE((SELECT COUNT(*) FROM day_hours), 0),
    'tz', 'Africa/Cairo',
    'employees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'employee_id', b.employee_id,
        'full_name',   COALESCE(e.full_name, '—'),
        'job_title',   e.job_title,
        'hours',       b.hours,
        'sessions',    b.sessions,
        'open_sessions', b.open_sessions,
        'first_in',    b.first_in,
        'last_out',    b.last_out
      ) ORDER BY e.full_name)
      FROM by_emp b LEFT JOIN public.employees e ON e.id = b.employee_id
    ), '[]'::jsonb),
    'daily', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day,
        'hours', hours
      ) ORDER BY day)
      FROM (
        SELECT day, ROUND(SUM(hours), 2) AS hours
        FROM day_hours GROUP BY day
      ) dd
    ), '[]'::jsonb),
    -- تفصيل يوم × موظف (يُستخدم في العرض حسب السجل)
    'daily_by_employee', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', dh.day,
        'employee_id', dh.employee_id,
        'full_name', COALESCE(e.full_name, '—'),
        'hours', dh.hours
      ) ORDER BY dh.day, e.full_name)
      FROM day_hours dh LEFT JOIN public.employees e ON e.id = dh.employee_id
    ), '[]'::jsonb)
  ) INTO v_res;

  RETURN v_res;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rpc_hours_report(timestamptz, timestamptz, uuid) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.rpc_hours_report(timestamptz, timestamptz, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- تفصيل الجلسات (سجل-by-سجل) بنفس منطق القصّ — للعرض التفصيلي
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_hours_sessions(
  p_from timestamptz,
  p_to   timestamptz,
  p_employee_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 500
)
RETURNS TABLE (
  session_id uuid,
  employee_id uuid,
  full_name text,
  check_in timestamptz,
  check_out timestamptz,
  hours numeric,
  is_open boolean,
  clipped boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_me   uuid;
BEGIN
  IF v_role IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    RAISE EXCEPTION 'فترة غير صالحة' USING ERRCODE = '22023';
  END IF;

  IF v_role <> 'owner' THEN
    SELECT e.id INTO v_me FROM public.employees e WHERE e.profile_id = auth.uid() LIMIT 1;
    IF v_me IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
    IF p_employee_id IS NOT NULL AND p_employee_id <> v_me THEN
      RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
    END IF;
    p_employee_id := v_me;
  END IF;

  RETURN QUERY
  WITH x AS (
    SELECT
      s.id, s.employee_id, e.full_name, s.check_in, s.check_out,
      GREATEST(s.check_in, p_from) AS seg_from,
      LEAST(COALESCE(s.check_out, LEAST(now(), p_to)), p_to) AS seg_to,
      (s.check_out IS NULL) AS o,
      (s.check_in < p_from OR COALESCE(s.check_out, now()) > p_to) AS c
    FROM public.attendance_sessions s
    LEFT JOIN public.employees e ON e.id = s.employee_id
    WHERE s.check_in < p_to
      AND COALESCE(s.check_out, now()) > p_from
      AND (p_employee_id IS NULL OR s.employee_id = p_employee_id)
  )
  SELECT x.id, x.employee_id, x.full_name, x.check_in, x.check_out,
         ROUND(EXTRACT(EPOCH FROM (x.seg_to - x.seg_from)) / 3600.0, 2),
         x.o, x.c
  FROM x
  WHERE x.seg_to > x.seg_from
  ORDER BY x.check_in DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 1), 2000);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rpc_hours_sessions(timestamptz, timestamptz, uuid, integer) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.rpc_hours_sessions(timestamptz, timestamptz, uuid, integer) TO authenticated, service_role;

COMMIT;

-- ---------------------------------------------------------------------------
-- حماية دائمة: أي دالة rpc_* جديدة تُنشأ بعد اليوم يجب أن تُغلق على anon.
-- (0023 طبّقتها مرة واحدة؛ هذا الحدث يُعيد تطبيقها بعد كل هجرة تُنشئ دوال.)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname LIKE 'rpc\_%'
      AND p.proname <> 'rpc_login_resolve'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, PUBLIC', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;
