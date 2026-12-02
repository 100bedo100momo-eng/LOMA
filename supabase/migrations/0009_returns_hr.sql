-- ============================================================================
-- 0009 — المرتجعات (للمخزن / هالك) + الموظفون والحضور والرواتب
-- لا يحذف أي بيانات قائمة. كل الجداول جديدة، وكل التعديلات على المخزون تمر
-- عبر RPC آمنة (SECURITY DEFINER) مع تسجيل حركة مخزون وسجل تدقيق.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) المرتجعات
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.returns_seq START 1 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.returns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no     bigint NOT NULL UNIQUE DEFAULT nextval('public.returns_seq'),
  sale_id       uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  customer_name text,
  customer_phone text,
  reason        text NOT NULL,
  -- stock = يرجع للمخزون ويُزاد الرصيد · waste = هالك/تالف لا يدخل المخزون
  disposition   text NOT NULL CHECK (disposition IN ('stock', 'waste')),
  refund_method text NOT NULL DEFAULT 'cash'
                CHECK (refund_method IN ('cash', 'wallet', 'instapay', 'card', 'credit', 'none')),
  items_total   numeric(12,2) NOT NULL DEFAULT 0,
  return_total  numeric(12,2) NOT NULL DEFAULT 0,
  note          text,
  created_by    uuid NOT NULL REFERENCES auth.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE TABLE IF NOT EXISTS public.return_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id    uuid NOT NULL REFERENCES public.returns(id) ON DELETE CASCADE,
  product_id   uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  unit         text NOT NULL DEFAULT 'kg',
  quantity     numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price   numeric(12,2) NOT NULL DEFAULT 0,
  amount       numeric(12,2) NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_returns_created      ON public.returns (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_return_items_return  ON public.return_items (return_id);

-- ---------------------------------------------------------------------------
-- 2) الموظفون
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employees (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id         uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name          text NOT NULL,
  job_title          text NOT NULL DEFAULT 'عامل',
  phone              text,
  national_id        text,
  address            text,
  birth_date         date,
  hire_date          date NOT NULL DEFAULT CURRENT_DATE,
  salary_type        text NOT NULL DEFAULT 'monthly'
                     CHECK (salary_type IN ('monthly', 'daily', 'hourly')),
  salary_amount      numeric(12,2) NOT NULL DEFAULT 0 CHECK (salary_amount >= 0),
  work_hours_per_day numeric(5,2)  NOT NULL DEFAULT 8
                     CHECK (work_hours_per_day > 0 AND work_hours_per_day <= 24),
  id_card_url        text,
  photo_url          text,
  active             boolean NOT NULL DEFAULT true,
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employees_active ON public.employees (active);

-- ---------------------------------------------------------------------------
-- 3) الحضور والغياب
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date   date NOT NULL DEFAULT CURRENT_DATE,
  check_in    timestamptz,
  check_out   timestamptz,
  status      text NOT NULL DEFAULT 'present'
              CHECK (status IN ('present', 'absent', 'leave', 'late')),
  note        text,
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance (work_date DESC);

DROP TRIGGER IF EXISTS trg_employees_updated ON public.employees;
CREATE TRIGGER trg_employees_updated BEFORE UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_updated ON public.attendance;
CREATE TRIGGER trg_attendance_updated BEFORE UPDATE ON public.attendance
  FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();

-- ---------------------------------------------------------------------------
-- 4) RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.returns      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "returns_owner_all" ON public.returns;
CREATE POLICY "returns_owner_all" ON public.returns
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "returns_staff_read" ON public.returns;
CREATE POLICY "returns_staff_read" ON public.returns
  FOR SELECT USING (
    public.loma_user_role() IN ('seller', 'storekeeper')
    AND (created_by = auth.uid() OR public.loma_user_role() = 'storekeeper')
  );

DROP POLICY IF EXISTS "return_items_owner_all" ON public.return_items;
CREATE POLICY "return_items_owner_all" ON public.return_items
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "return_items_staff_read" ON public.return_items;
CREATE POLICY "return_items_staff_read" ON public.return_items
  FOR SELECT USING (
    return_id IN (SELECT r.id FROM public.returns r WHERE r.created_by = auth.uid())
  );

DROP POLICY IF EXISTS "employees_owner_all" ON public.employees;
CREATE POLICY "employees_owner_all" ON public.employees
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "employees_self_read" ON public.employees;
CREATE POLICY "employees_self_read" ON public.employees
  FOR SELECT USING (profile_id = auth.uid());

DROP POLICY IF EXISTS "attendance_owner_all" ON public.attendance;
CREATE POLICY "attendance_owner_all" ON public.attendance
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "attendance_self_read" ON public.attendance;
CREATE POLICY "attendance_self_read" ON public.attendance
  FOR SELECT USING (
    employee_id IN (SELECT e.id FROM public.employees e WHERE e.profile_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 5) تسجيل مرتجع (مخزون أو هالك)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_register_return(
  p_sale_id       uuid,
  p_customer_name text,
  p_customer_phone text,
  p_reason        text,
  p_disposition   text,
  p_refund_method text,
  p_note          text,
  p_items         jsonb
)
RETURNS TABLE (id uuid, return_no bigint, return_total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role    text := public.loma_user_role();
  v_ret_id  uuid;
  v_no      bigint;
  v_total   numeric := 0;
  v_item    jsonb;
  v_pid     uuid;
  v_pname   text;
  v_punit   text;
  v_price   numeric;
  v_qty     numeric;
  v_amount  numeric;
BEGIN
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح بتسجيل المرتجعات' USING ERRCODE = '42501';
  END IF;
  IF p_disposition NOT IN ('stock', 'waste') THEN
    RAISE EXCEPTION 'نوع المرتجع غير صحيح (stock أو waste)';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'لازم تكتب سبب المرتجع';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'لازم تضيف صنفاً واحداً على الأقل';
  END IF;

  INSERT INTO public.returns (sale_id, customer_name, customer_phone, reason, disposition,
                              refund_method, note, created_by)
  VALUES (p_sale_id, p_customer_name, p_customer_phone, btrim(p_reason), p_disposition,
          COALESCE(p_refund_method, 'cash'), p_note, auth.uid())
  RETURNING returns.id, returns.return_no INTO v_ret_id, v_no;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية لازم تكون أكبر من صفر';
    END IF;

    SELECT pr.name, pr.unit, pr.price_sell
      INTO v_pname, v_punit, v_price
      FROM public.products pr
     WHERE pr.id = v_pid AND pr.deleted_at IS NULL;

    IF v_pname IS NULL THEN
      RAISE EXCEPTION 'صنف غير موجود';
    END IF;

    v_price  := COALESCE(NULLIF((v_item->>'unit_price'), '')::numeric, v_price);
    v_amount := round(v_qty * v_price, 2);

    INSERT INTO public.return_items (return_id, product_id, product_name, unit, quantity, unit_price, amount)
    VALUES (v_ret_id, v_pid, v_pname, v_punit, v_qty, v_price, v_amount);

    -- للمخزون: يزيد الرصيد · هالك: لا يزيد الرصيد (خسارة مسجّلة فقط)
    IF p_disposition = 'stock' THEN
      UPDATE public.products p
         SET stock = p.stock + v_qty
       WHERE p.id = v_pid;
    END IF;

    INSERT INTO public.stock_movements
      (product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by)
    VALUES
      (v_pid,
       CASE WHEN p_disposition = 'stock' THEN 'return' ELSE 'waste' END,
       v_qty, v_punit, 'مرتجع #' || v_no, v_ret_id, 0,
       CASE WHEN p_disposition = 'stock' THEN p_reason ELSE 'هالك — ' || p_reason END,
       auth.uid());

    v_total := v_total + v_amount;
  END LOOP;

  UPDATE public.returns r
     SET items_total = v_total, return_total = v_total
   WHERE r.id = v_ret_id;

  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  SELECT auth.uid(),
         (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
         CASE WHEN p_disposition = 'stock' THEN 'return_to_stock' ELSE 'return_waste' END,
         'returns', v_ret_id,
         jsonb_build_object('return_no', v_no, 'total', v_total, 'reason', p_reason);

  RETURN QUERY SELECT v_ret_id, v_no, v_total;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6) قائمة المرتجعات
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_returns_list(p_limit integer DEFAULT 100)
RETURNS TABLE (
  id uuid, return_no bigint, created_at timestamptz, customer_name text,
  reason text, disposition text, return_total numeric, refund_method text,
  created_by_name text, sale_invoice bigint, items jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role NOT IN ('owner', 'seller', 'storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT r.id, r.return_no, r.created_at, r.customer_name, r.reason, r.disposition,
         r.return_total, r.refund_method,
         COALESCE(pf.full_name, '—') AS created_by_name,
         s.invoice_no,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'name', ri.product_name, 'unit', ri.unit,
                    'quantity', ri.quantity, 'unit_price', ri.unit_price, 'amount', ri.amount)
                  ORDER BY ri.created_at)
             FROM public.return_items ri WHERE ri.return_id = r.id
         ), '[]'::jsonb) AS items
    FROM public.returns r
    LEFT JOIN public.profiles pf ON pf.id = r.created_by
    LEFT JOIN public.sales s ON s.id = r.sale_id
   WHERE r.deleted_at IS NULL
   ORDER BY r.created_at DESC
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7) الموظفون — قائمة وحفظ
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_employees_list()
RETURNS TABLE (
  id uuid, profile_id uuid, full_name text, job_title text, phone text,
  national_id text, address text, birth_date date, hire_date date,
  salary_type text, salary_amount numeric, work_hours_per_day numeric,
  id_card_url text, photo_url text, active boolean, notes text,
  today_status text, today_check_in timestamptz, today_check_out timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT e.id, e.profile_id, e.full_name, e.job_title, e.phone, e.national_id,
         e.address, e.birth_date, e.hire_date, e.salary_type, e.salary_amount,
         e.work_hours_per_day, e.id_card_url, e.photo_url, e.active, e.notes,
         a.status, a.check_in, a.check_out
    FROM public.employees e
    LEFT JOIN public.attendance a
           ON a.employee_id = e.id AND a.work_date = CURRENT_DATE
   WHERE v_role = 'owner'
      OR e.profile_id = auth.uid()
   ORDER BY e.active DESC, e.full_name;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_employee_save(p_employee jsonb)
RETURNS public.employees
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_row  public.employees;
  v_id   uuid := NULLIF(p_employee->>'id', '')::uuid;
BEGIN
  IF v_role <> 'owner' THEN
    RAISE EXCEPTION 'إدارة الموظفين للمالك فقط' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(btrim(COALESCE(p_employee->>'full_name', '')), '') IS NULL THEN
    RAISE EXCEPTION 'اسم الموظف مطلوب';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.employees
      (profile_id, full_name, job_title, phone, national_id, address, birth_date, hire_date,
       salary_type, salary_amount, work_hours_per_day, id_card_url, photo_url, active, notes)
    VALUES (
      NULLIF(p_employee->>'profile_id', '')::uuid,
      btrim(p_employee->>'full_name'),
      COALESCE(NULLIF(btrim(p_employee->>'job_title'), ''), 'عامل'),
      NULLIF(p_employee->>'phone', ''),
      NULLIF(p_employee->>'national_id', ''),
      NULLIF(p_employee->>'address', ''),
      NULLIF(p_employee->>'birth_date', '')::date,
      COALESCE(NULLIF(p_employee->>'hire_date', '')::date, CURRENT_DATE),
      COALESCE(NULLIF(p_employee->>'salary_type', ''), 'monthly'),
      COALESCE(NULLIF(p_employee->>'salary_amount', '')::numeric, 0),
      COALESCE(NULLIF(p_employee->>'work_hours_per_day', '')::numeric, 8),
      NULLIF(p_employee->>'id_card_url', ''),
      NULLIF(p_employee->>'photo_url', ''),
      COALESCE((p_employee->>'active')::boolean, true),
      NULLIF(p_employee->>'notes', '')
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.employees e SET
      profile_id         = NULLIF(p_employee->>'profile_id', '')::uuid,
      full_name          = btrim(p_employee->>'full_name'),
      job_title          = COALESCE(NULLIF(btrim(p_employee->>'job_title'), ''), 'عامل'),
      phone              = NULLIF(p_employee->>'phone', ''),
      national_id        = NULLIF(p_employee->>'national_id', ''),
      address            = NULLIF(p_employee->>'address', ''),
      birth_date         = NULLIF(p_employee->>'birth_date', '')::date,
      hire_date          = COALESCE(NULLIF(p_employee->>'hire_date', '')::date, e.hire_date),
      salary_type        = COALESCE(NULLIF(p_employee->>'salary_type', ''), e.salary_type),
      salary_amount      = COALESCE(NULLIF(p_employee->>'salary_amount', '')::numeric, e.salary_amount),
      work_hours_per_day = COALESCE(NULLIF(p_employee->>'work_hours_per_day', '')::numeric, e.work_hours_per_day),
      id_card_url        = COALESCE(NULLIF(p_employee->>'id_card_url', ''), e.id_card_url),
      photo_url          = COALESCE(NULLIF(p_employee->>'photo_url', ''), e.photo_url),
      active             = COALESCE((p_employee->>'active')::boolean, e.active),
      notes              = NULLIF(p_employee->>'notes', '')
    WHERE e.id = v_id
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(),
          (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          CASE WHEN v_id IS NULL THEN 'employee_create' ELSE 'employee_update' END,
          'employees', v_row.id,
          jsonb_build_object('name', v_row.full_name, 'job', v_row.job_title));

  RETURN v_row;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8) الحضور — تسجيل دخول/خروج ووسم يدوي
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_attendance_punch(p_employee_id uuid, p_action text)
RETURNS public.attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_emp  public.employees;
  v_row  public.attendance;
  v_is_self boolean;
BEGIN
  SELECT * INTO v_emp FROM public.employees e WHERE e.id = p_employee_id;
  IF v_emp.id IS NULL THEN
    RAISE EXCEPTION 'الموظف غير موجود';
  END IF;

  v_is_self := (v_emp.profile_id IS NOT NULL AND v_emp.profile_id = auth.uid());
  IF v_role <> 'owner' AND NOT v_is_self THEN
    RAISE EXCEPTION 'غير مصرّح بتسجيل حضور هذا الموظف' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'in' THEN
    INSERT INTO public.attendance (employee_id, work_date, check_in, status, created_by)
    VALUES (p_employee_id, CURRENT_DATE, now(), 'present', auth.uid())
    ON CONFLICT (employee_id, work_date) DO UPDATE
      SET check_in   = COALESCE(public.attendance.check_in, now()),
          status     = CASE WHEN public.attendance.status = 'absent' THEN 'present'
                            ELSE public.attendance.status END,
          updated_at = now()
    RETURNING * INTO v_row;
  ELSIF p_action = 'out' THEN
    UPDATE public.attendance a
       SET check_out = now(), updated_at = now()
     WHERE a.employee_id = p_employee_id AND a.work_date = CURRENT_DATE
     RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'مسجّلش حضور النهارده — سجّل الحضور الأول';
    END IF;
  ELSE
    RAISE EXCEPTION 'الإجراء غير معروف (in أو out)';
  END IF;

  RETURN v_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_attendance_mark(
  p_employee_id uuid,
  p_work_date   date,
  p_status      text,
  p_note        text DEFAULT NULL
)
RETURNS public.attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_row  public.attendance;
BEGIN
  IF v_role <> 'owner' THEN
    RAISE EXCEPTION 'تعديل الحضور للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('present', 'absent', 'leave', 'late') THEN
    RAISE EXCEPTION 'حالة غير معروفة';
  END IF;

  INSERT INTO public.attendance (employee_id, work_date, status, note, created_by,
                                 check_in, check_out)
  VALUES (p_employee_id, COALESCE(p_work_date, CURRENT_DATE), p_status, p_note, auth.uid(),
          CASE WHEN p_status IN ('present', 'late') THEN now() END,
          NULL)
  ON CONFLICT (employee_id, work_date) DO UPDATE
    SET status     = EXCLUDED.status,
        note       = EXCLUDED.note,
        check_in   = CASE WHEN EXCLUDED.status IN ('present', 'late')
                          THEN COALESCE(public.attendance.check_in, now()) ELSE NULL END,
        check_out  = CASE WHEN EXCLUDED.status IN ('present', 'late')
                          THEN public.attendance.check_out ELSE NULL END,
        updated_at = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9) ملخص الحضور (أيام/ساعات) لأي فترة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_attendance_summary(p_from date, p_to date)
RETURNS TABLE (
  employee_id uuid, full_name text, job_title text, salary_type text,
  salary_amount numeric, days_present integer, days_absent integer,
  days_leave integer, hours_total numeric, hours_avg numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
         COUNT(*) FILTER (WHERE a.status IN ('present', 'late'))::int AS days_present,
         COUNT(*) FILTER (WHERE a.status = 'absent')::int            AS days_absent,
         COUNT(*) FILTER (WHERE a.status = 'leave')::int             AS days_leave,
         COALESCE(SUM(
           CASE WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL
                THEN EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600.0
                ELSE 0 END), 0)::numeric AS hours_total,
         COALESCE(AVG(
           CASE WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL
                THEN EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600.0
                ELSE NULL END), 0)::numeric AS hours_avg
    FROM public.employees e
    LEFT JOIN public.attendance a
           ON a.employee_id = e.id
          AND a.work_date BETWEEN COALESCE(p_from, CURRENT_DATE - 30) AND COALESCE(p_to, CURRENT_DATE)
   WHERE (v_role = 'owner' OR e.profile_id = auth.uid())
   GROUP BY e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount
   ORDER BY e.full_name;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10) حاسبة الرواتب السريعة
--     شهرية: (الراتب ÷ 30) × أيام الفترة − خصم الغياب (الأجازة مدفوعة)
--     يومية: اليومية × أيام الحضور · بالساعة: الساعة × مجموع الساعات
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_payroll(p_from date, p_to date)
RETURNS TABLE (
  employee_id uuid, full_name text, job_title text, salary_type text,
  salary_amount numeric, daily_rate numeric, hourly_rate numeric,
  days_in_range integer, days_present integer, days_absent integer, days_leave integer,
  hours_total numeric, gross numeric, deduction numeric, net numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role <> 'owner' THEN
    RAISE EXCEPTION 'كشف الرواتب للمالك فقط' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
           e.work_hours_per_day,
           (COALESCE(p_to, CURRENT_DATE) - COALESCE(p_from, CURRENT_DATE - 30) + 1)::int AS days_range,
           COUNT(a.id) FILTER (WHERE a.status IN ('present','late'))::int AS present_days,
           COUNT(a.id) FILTER (WHERE a.status = 'absent')::int            AS absent_days,
           COUNT(a.id) FILTER (WHERE a.status = 'leave')::int             AS leave_days,
           COALESCE(SUM(CASE WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL
                             THEN EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600.0 END), 0)::numeric AS hrs
      FROM public.employees e
      LEFT JOIN public.attendance a
             ON a.employee_id = e.id
            AND a.work_date BETWEEN COALESCE(p_from, CURRENT_DATE - 30) AND COALESCE(p_to, CURRENT_DATE)
     WHERE e.active
     GROUP BY e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount, e.work_hours_per_day
  )
  SELECT b.id, b.full_name, b.job_title, b.salary_type, b.salary_amount,
         CASE b.salary_type
           WHEN 'monthly' THEN round(b.salary_amount / 30.0, 2)
           WHEN 'daily'   THEN b.salary_amount
           ELSE round(b.salary_amount * b.work_hours_per_day, 2)
         END AS daily_rate,
         CASE b.salary_type
           WHEN 'hourly' THEN b.salary_amount
           ELSE round(
             (CASE WHEN b.salary_type = 'monthly' THEN b.salary_amount / 30.0 ELSE b.salary_amount END)
             / NULLIF(b.work_hours_per_day, 0), 2)
         END AS hourly_rate,
         b.days_range, b.present_days, b.absent_days, b.leave_days,
         round(b.hrs, 2) AS hours_total,
         CASE b.salary_type
           WHEN 'hourly'  THEN round(b.hrs * b.salary_amount, 2)
           WHEN 'daily'   THEN round(b.present_days * b.salary_amount, 2)
           ELSE round((b.salary_amount / 30.0) * b.days_range, 2)
         END AS gross,
         CASE b.salary_type
           WHEN 'hourly'  THEN 0
           WHEN 'daily'   THEN 0
           ELSE round((b.salary_amount / 30.0) * b.absent_days, 2)
         END AS deduction,
         CASE b.salary_type
           WHEN 'hourly'  THEN round(b.hrs * b.salary_amount, 2)
           WHEN 'daily'   THEN round(b.present_days * b.salary_amount, 2)
           ELSE round((b.salary_amount / 30.0) * (b.days_range - b.absent_days), 2)
         END AS net
    FROM base b
   ORDER BY b.full_name;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 11) تخزين مستندات الموظفين (صورة البطاقة) — باكت خاص غير عام
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('hr', 'hr', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "hr_owner_all" ON storage.objects;
CREATE POLICY "hr_owner_all" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'hr' AND public.loma_user_role() = 'owner')
  WITH CHECK (bucket_id = 'hr' AND public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "hr_employee_read_own" ON storage.objects;
CREATE POLICY "hr_employee_read_own" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'hr'
    AND (storage.foldername(name))[1] IN (
      SELECT e.id::text FROM public.employees e WHERE e.profile_id = auth.uid()
    )
  );

GRANT EXECUTE ON FUNCTION public.rpc_register_return(uuid, text, text, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_returns_list(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employees_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employee_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_punch(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_mark(uuid, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_summary(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_payroll(date, date) TO authenticated;

COMMIT;
