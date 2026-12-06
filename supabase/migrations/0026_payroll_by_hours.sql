-- ============================================================================
-- 0026 — احتساب المرتب بالساعة مع سقف الراتب الشهري
-- ============================================================================
-- المشكلة: كان `rpc_payroll` يحسب الراتب الشهري كـ (الراتب/30 × عدد أيام الفترة)
-- بلا أي علاقة بالساعات المسجّلة، وكانت دالة `rpc_employees_statements` تجمع
-- **كل** دفعات الرواتب تاريخياً في سطر «مستحق (مراتبات)» بلا سقف ولا خصم،
-- فيتراكم الرقم إلى ما لا نهاية (ظهر 36,816.8 بينما الراتب 8,100).
--
-- السياسة المطلوبة (قرار المستخدم): «ساعات فعلية بسقف الراتب»
--   الأجر الفعلي = ساعات العمل المسجّلة × أجر الساعة
--   السقف       = الراتب الشهري × (أيام الفترة / 30)
--   المستحق     = LEAST(الأجر الفعلي، السقف)
--
-- أجر الساعة (240 ساعة شهرياً = 30 يوم × 8 ساعات):
--   شهري  → salary / (30 × work_hours_per_day)
--   يومي  → salary / work_hours_per_day
--   بالساعة → salary
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) أجر الساعة: أساس ٢٤٠ ساعة (٣٠ يوم × ٨) بدل ٢٠٨
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_employee_hourly_rate(p_employee uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE e.salary_type
           WHEN 'hourly' THEN round(e.salary_amount, 2)
           WHEN 'daily'  THEN round(e.salary_amount / NULLIF(e.work_hours_per_day, 0), 2)
           ELSE round(e.salary_amount / NULLIF(30 * e.work_hours_per_day, 0), 2)
         END
    FROM public.employees e WHERE e.id = p_employee;
$function$;

-- ---------------------------------------------------------------------------
-- 2) rpc_payroll: احتساب بالساعة مع سقف
--    الساعات تؤخذ من الجلسات (attendance_sessions) وتشمل الجلسات المفتوحة
--    حتى الآن، وتستبعد المكرر: لو وُجدت جلسات لليوم لا نقرأ الجدول القديم.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_payroll(date, date);

CREATE FUNCTION public.rpc_payroll(p_from date, p_to date)
RETURNS TABLE (
  employee_id uuid, full_name text, job_title text, salary_type text,
  salary_amount numeric, daily_rate numeric, hourly_rate numeric,
  days_in_range integer, days_present integer, days_absent integer, days_leave integer,
  hours_total numeric, gross numeric, deduction numeric, net numeric,
  cap_amount numeric, hours_pay numeric, capped boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_from date := COALESCE(p_from, CURRENT_DATE - 30);
  v_to   date := COALESCE(p_to, CURRENT_DATE);
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'كشف الرواتب للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF v_to < v_from THEN
    RAISE EXCEPTION 'نهاية الفترة قبل بدايتها' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT
      e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
      e.work_hours_per_day,
      (v_to - v_from + 1)::int AS days_range,
      public.loma_employee_hourly_rate(e.id) AS rate,
      COUNT(a.id) FILTER (WHERE a.status IN ('present','late'))::int AS present_days,
      COUNT(a.id) FILTER (WHERE a.status = 'absent')::int            AS absent_days,
      COUNT(a.id) FILTER (WHERE a.status = 'leave')::int             AS leave_days,
      -- الساعات: من الجلسات إن وُجدت، وإلا من الجدول القديم
      COALESCE((
        SELECT SUM(EXTRACT(EPOCH FROM (
                 LEAST(COALESCE(s.check_out, now()),
                       (v_to + 1)::timestamp AT TIME ZONE 'Africa/Cairo')
                 - GREATEST(s.check_in,
                            v_from::timestamp AT TIME ZONE 'Africa/Cairo')
               )) / 3600.0)
          FROM public.attendance_sessions s
         WHERE s.employee_id = e.id
           AND s.check_in < (v_to + 1)::timestamp AT TIME ZONE 'Africa/Cairo'
           AND COALESCE(s.check_out, now()) > v_from::timestamp AT TIME ZONE 'Africa/Cairo'
      ), 0)
      + COALESCE((
        SELECT SUM(EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600.0)
          FROM public.attendance a
         WHERE a.employee_id = e.id
           AND a.work_date BETWEEN v_from AND v_to
           AND a.check_in IS NOT NULL AND a.check_out IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM public.attendance_sessions z
              WHERE z.employee_id = e.id
                AND public.loma_day_of(z.check_in) = a.work_date
           )
      ), 0) AS hrs
    FROM public.employees e
    LEFT JOIN public.attendance a
           ON a.employee_id = e.id
          AND a.work_date BETWEEN v_from AND v_to
    WHERE e.active
    GROUP BY e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount, e.work_hours_per_day
  ),
  calc AS (
    SELECT
      b.*,
      round(b.hrs, 2) AS hours_r,
      CASE b.salary_type
        WHEN 'monthly' THEN round((b.salary_amount / 30.0) * b.days_range, 2)
        ELSE NULL
      END AS cap,
      CASE b.salary_type
        WHEN 'hourly' THEN round(b.hrs * b.salary_amount, 2)
        WHEN 'daily'  THEN round(b.hrs * COALESCE(b.rate, 0), 2)
        ELSE round(b.hrs * COALESCE(b.rate, 0), 2)
      END AS by_hours
    FROM base b
  )
  SELECT
    c.id, c.full_name, c.job_title, c.salary_type, c.salary_amount,
    -- الأجر اليومي المرجعي
    CASE c.salary_type
      WHEN 'monthly' THEN round(c.salary_amount / 30.0, 2)
      WHEN 'daily'   THEN c.salary_amount
      ELSE round(c.salary_amount * c.work_hours_per_day, 2)
    END,
    c.rate,
    c.days_range, c.present_days, c.absent_days, c.leave_days,
    c.hours_r,
    -- gross = المستحق قبل الخصومات = الأقل بين أجر الساعات والسقف
    CASE
      WHEN c.salary_type = 'monthly' THEN LEAST(c.by_hours, COALESCE(c.cap, c.by_hours))
      ELSE c.by_hours
    END,
    -- deduction = 0: الغياب محتسب أصلاً في نقص الساعات (لا خصم مزدوج)
    0::numeric,
    -- net = gross − خصم الغياب (بحد أدنى صفر)
    CASE
      WHEN c.salary_type = 'monthly' THEN LEAST(c.by_hours, COALESCE(c.cap, c.by_hours))
      ELSE c.by_hours
    END,
    c.cap, c.by_hours,
    (c.salary_type = 'monthly' AND c.by_hours > COALESCE(c.cap, c.by_hours)) AS capped
  FROM calc c
  ORDER BY c.full_name;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_payroll(date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) rpc_payroll_due — المستحق الكلي (غير المسدَّد) لفترة
--    يستبدل الجمع التاريخي الأعمى في سطر «مستحق (مراتب)».
--    المستحق الكلي = مجموع صافي احتساب الفترة − ما دُفع فعلاً في تلك الفترة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_payroll_due(p_from date, p_to date)
RETURNS TABLE (
  employee_id uuid, full_name text,
  hours_total numeric, hourly_rate numeric,
  due_amount numeric,        -- الأقل بين الساعات×الأجر والسقف
  cap_amount numeric,        -- الراتب الشهري × (أيام/30)
  capped boolean,            -- هل ضرب السقف؟
  paid_amount numeric,       -- ما دُفع فعلاً في الفترة نفسها
  remaining numeric          -- المتبقي = المستحق − المدفوع
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_from date := COALESCE(p_from, CURRENT_DATE - 30);
  v_to   date := COALESCE(p_to, CURRENT_DATE);
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'مستحقات المرتبات للمالك فقط' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH p AS (
    SELECT *
      FROM public.rpc_payroll(v_from, v_to)
  ),
  paid AS (
    SELECT pp.employee_id,
           round(SUM(pp.paid_amount), 2) AS paid
      FROM public.payroll_payments pp
     WHERE pp.status = 'paid'
       AND pp.period_from >= v_from
       AND pp.period_to   <= v_to
     GROUP BY pp.employee_id
  )
  SELECT p.employee_id, p.full_name,
         p.hours_total, p.hourly_rate,
         p.gross AS due_amount,
         p.cap_amount,
         p.capped,
         COALESCE(paid.paid, 0),
         GREATEST(round(p.gross - COALESCE(paid.paid, 0), 2), 0)
    FROM p LEFT JOIN paid ON paid.employee_id = p.employee_id
   ORDER BY p.full_name;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_payroll_due(date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4) إصلاح سطر «مستحق (مرتبات)» في كشف الموظفين
--    كان: SUM(كل net تاريخياً) — تراكم بلا سقف.
--    صار: صافي المستحق الفعلي = مدفوع/مستحق الفترة الحالية بلا تكرار.
--    نُبقي الأعمدة كما هي (للتوافق مع الواجهة) لكن نحسب المستحق لآخر ٣٠ يوماً.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_employees_statements()
RETURNS TABLE (
  employee_id uuid, full_name text, job_title text, salary_type text, salary_amount numeric,
  bonuses_total numeric, deductions_total numeric, advances_total numeric, advances_settled numeric,
  advances_open numeric, payroll_accrued numeric, payroll_paid numeric, payroll_remaining numeric,
  payroll_status text, net_due numeric, last_paid_at timestamptz, open_adjustments bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_from date := (public.loma_today() - interval '30 days')::date;
  v_to   date := public.loma_today();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'حسابات الموظفين للمالك فقط' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH due AS (
    SELECT d.employee_id, d.due_amount, d.paid_amount, d.remaining
      FROM public.rpc_payroll_due(v_from, v_to) d
  ),
  adj AS (
    SELECT a.employee_id,
      COALESCE(SUM(a.amount) FILTER (WHERE a.kind = 'bonus'     AND a.status <> 'cancelled'), 0) AS bonus,
      COALESCE(SUM(a.amount) FILTER (WHERE a.kind = 'deduction' AND a.status <> 'cancelled'), 0) AS ded,
      COALESCE(SUM(a.amount) FILTER (WHERE a.kind = 'advance'   AND a.status <> 'cancelled'), 0) AS adv,
      COALESCE(SUM(a.settled_amount) FILTER (WHERE a.kind = 'advance'), 0)                        AS adv_set,
      COALESCE(SUM(a.amount - a.settled_amount) FILTER (WHERE a.kind = 'advance' AND a.status <> 'cancelled'), 0) AS adv_open,
      COUNT(*) FILTER (WHERE a.status = 'open')::bigint AS open_cnt
    FROM public.employee_adjustments a
    GROUP BY a.employee_id
  ),
  last_paid AS (
    SELECT pp.employee_id, MAX(pp.paid_at) AS at
    FROM public.payroll_payments pp
    WHERE pp.status = 'paid'
    GROUP BY pp.employee_id
  )
  SELECT
    e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
    COALESCE(adj.bonus, 0), COALESCE(adj.ded, 0),
    COALESCE(adj.adv, 0), COALESCE(adj.adv_set, 0), COALESCE(adj.adv_open, 0),
    -- المستحق الفعلي للفترة (ساعات × أجر بسقف الراتب)
    COALESCE(due.due_amount, 0),
    COALESCE(due.paid_amount, 0),
    COALESCE(due.remaining, 0),
    CASE
      WHEN COALESCE(due.due_amount, 0) = 0 THEN 'none'
      WHEN COALESCE(due.remaining, 0) = 0 THEN 'paid'
      WHEN COALESCE(due.paid_amount, 0) = 0 THEN 'unpaid'
      ELSE 'partial'
    END,
    -- net_due = صافي المستحق الفعلي (ساعات × أجر بسقف − المدفوع)
    GREATEST(COALESCE(due.remaining, 0), 0),
    (SELECT at FROM last_paid WHERE last_paid.employee_id = e.id),
    COALESCE(adj.open_cnt, 0)
  FROM public.employees e
  LEFT JOIN due      ON due.employee_id = e.id
  LEFT JOIN adj      ON adj.employee_id = e.id
  ORDER BY e.full_name;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_employees_statements() TO authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- حماية: كل دوال rpc_* تُغلق على anon (قاعدة 0023) بعد إنشاء دوال جديدة
-- ---------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'rpc\_%'
      AND p.proname <> 'rpc_login_resolve'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, PUBLIC', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;
