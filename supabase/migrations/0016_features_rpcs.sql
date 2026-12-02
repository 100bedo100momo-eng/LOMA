-- 0016 — دوال الميزات السبع (0015): جلسات الحضور · صرف الساعات · التركيبات · تصنيفات المصاريف · التسريح · الساعات الشهرية
-- كل الدوال SECURITY DEFINER مع فحص دور صريح (المالك) للعمليات الحساسة.

/* ============================================================
 * أ) ساعات فعلية من الجلسات
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.loma_att_day_hours(p_employee uuid, p_day date)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH s AS (
    SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (x.check_out - x.check_in)) / 3600.0), 0) AS h
      FROM public.attendance_sessions x
     WHERE x.employee_id = p_employee AND x.work_date = p_day AND x.check_out IS NOT NULL
  ), legacy AS (
    SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600.0), 0) AS h
      FROM public.attendance a
     WHERE a.employee_id = p_employee AND a.work_date = p_day
       AND a.check_in IS NOT NULL AND a.check_out IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.attendance_sessions z
                        WHERE z.employee_id = p_employee AND z.work_date = p_day)
  )
  SELECT round((COALESCE((SELECT h FROM s), 0) + COALESCE((SELECT h FROM legacy), 0))::numeric, 2);
$$;

CREATE OR REPLACE FUNCTION public.loma_attendance_hours(p_employee uuid, p_from date, p_to date)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(round(SUM(public.loma_att_day_hours(p_employee, d::date)), 2), 0)
    FROM generate_series(p_from, p_to, interval '1 day') d;
$$;

-- يعيد بناء صف الحضور اليومي (ملخص) من الجلسات
CREATE OR REPLACE FUNCTION public.loma_attendance_refresh(p_employee uuid, p_day date)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_in timestamptz; v_out timestamptz; v_open int;
BEGIN
  SELECT min(s.check_in), max(s.check_out), count(*) FILTER (WHERE s.check_out IS NULL)
    INTO v_in, v_out, v_open
    FROM public.attendance_sessions s
   WHERE s.employee_id = p_employee AND s.work_date = p_day;
  IF v_in IS NULL THEN RETURN; END IF;
  INSERT INTO public.attendance (employee_id, work_date, check_in, check_out, status)
  VALUES (p_employee, p_day, v_in, CASE WHEN v_open > 0 THEN NULL ELSE v_out END, 'present')
  ON CONFLICT (employee_id, work_date) DO UPDATE
    SET check_in = v_in,
        check_out = CASE WHEN v_open > 0 THEN NULL ELSE v_out END,
        status = CASE WHEN public.attendance.status = 'leave' THEN 'leave' ELSE 'present' END,
        updated_at = now();
END; $$;

/* ============================================================
 * ب) الحضور والانصراف — جلسات متعددة في اليوم
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.rpc_attendance_punch(p_employee_id uuid, p_action text)
RETURNS public.attendance LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role text := public.loma_user_role();
  v_emp public.employees;
  v_row public.attendance;
  v_is_self boolean;
  v_open public.attendance_sessions;
BEGIN
  SELECT * INTO v_emp FROM public.employees e WHERE e.id = p_employee_id;
  IF v_emp.id IS NULL THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF v_emp.status = 'terminated' THEN RAISE EXCEPTION 'الموظف مسرّح — لا يمكن تسجيل حضور'; END IF;
  v_is_self := (v_emp.profile_id IS NOT NULL AND v_emp.profile_id = auth.uid());
  IF v_role <> 'owner' AND NOT v_is_self THEN
    RAISE EXCEPTION 'غير مصرّح بتسجيل حضور هذا الموظف' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'in' THEN
    SELECT * INTO v_open FROM public.attendance_sessions s
     WHERE s.employee_id = p_employee_id AND s.check_out IS NULL
     ORDER BY s.check_in DESC LIMIT 1;
    IF v_open.id IS NOT NULL THEN RAISE EXCEPTION 'فيه جلسة حضور مفتوحة — سجّل الانصراف الأول'; END IF;
    INSERT INTO public.attendance_sessions (employee_id, work_date, check_in, created_by)
    VALUES (p_employee_id, CURRENT_DATE, now(), auth.uid());
    PERFORM public.loma_attendance_refresh(p_employee_id, CURRENT_DATE);
  ELSIF p_action = 'out' THEN
    SELECT * INTO v_open FROM public.attendance_sessions s
     WHERE s.employee_id = p_employee_id AND s.check_out IS NULL
     ORDER BY s.check_in DESC LIMIT 1;
    IF v_open.id IS NULL THEN RAISE EXCEPTION 'مفيش جلسة حضور مفتوحة — سجّل الحضور الأول'; END IF;
    UPDATE public.attendance_sessions s SET check_out = now(), updated_at = now() WHERE s.id = v_open.id;
    PERFORM public.loma_attendance_refresh(p_employee_id, v_open.work_date);
  ELSE
    RAISE EXCEPTION 'الإجراء غير معروف (in أو out)';
  END IF;

  SELECT * INTO v_row FROM public.attendance a
   WHERE a.employee_id = p_employee_id AND a.work_date = CURRENT_DATE;
  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.attendance a
     WHERE a.employee_id = p_employee_id ORDER BY a.work_date DESC LIMIT 1;
  END IF;
  RETURN v_row;
END; $$;

DROP FUNCTION IF EXISTS public.rpc_my_attendance();
CREATE FUNCTION public.rpc_my_attendance()
RETURNS TABLE (employee_id uuid, full_name text, job_title text, work_date date, status text,
               check_in timestamptz, check_out timestamptz, hours numeric,
               sessions_count integer, open_session boolean, today_hours numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT e.id, e.full_name, e.job_title, CURRENT_DATE, COALESCE(a.status,'present'),
         a.check_in, a.check_out, public.loma_att_day_hours(e.id, CURRENT_DATE),
         COALESCE((SELECT count(*)::int FROM public.attendance_sessions s
                    WHERE s.employee_id = e.id AND s.work_date = CURRENT_DATE), 0),
         EXISTS (SELECT 1 FROM public.attendance_sessions s
                  WHERE s.employee_id = e.id AND s.check_out IS NULL),
         public.loma_att_day_hours(e.id, CURRENT_DATE)
    FROM public.employees e
    LEFT JOIN public.attendance a ON a.employee_id = e.id AND a.work_date = CURRENT_DATE
   WHERE e.profile_id = auth.uid() AND e.active AND e.status = 'active'
   LIMIT 1;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_attendance_log(p_from date, p_to date, p_employee_id uuid DEFAULT NULL)
RETURNS TABLE (work_date date, employee_id uuid, full_name text, job_title text, status text,
               check_in timestamptz, check_out timestamptz, hours numeric, note text, marked_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role(); v_self uuid;
BEGIN
  IF v_role IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  IF v_role <> 'owner' THEN
    SELECT e.id INTO v_self FROM public.employees e WHERE e.profile_id = auth.uid();
    IF v_self IS NULL OR (p_employee_id IS NOT NULL AND p_employee_id <> v_self) THEN
      RAISE EXCEPTION 'غير مصرّح بعرض حضور موظف آخر' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN QUERY
  SELECT a.work_date, a.employee_id, e.full_name, e.job_title, a.status,
         COALESCE(s.first_in, a.check_in), COALESCE(s.last_out, a.check_out),
         public.loma_att_day_hours(a.employee_id, a.work_date),
         a.note, a.updated_at
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.employee_id
    LEFT JOIN LATERAL (
      SELECT min(x.check_in) AS first_in,
             CASE WHEN count(*) FILTER (WHERE x.check_out IS NULL) = 0 THEN max(x.check_out) END AS last_out
        FROM public.attendance_sessions x
       WHERE x.employee_id = a.employee_id AND x.work_date = a.work_date
    ) s ON true
   WHERE a.work_date BETWEEN COALESCE(p_from, CURRENT_DATE) AND COALESCE(p_to, CURRENT_DATE)
     AND (p_employee_id IS NULL OR a.employee_id = p_employee_id)
     AND (v_role = 'owner' OR a.employee_id = v_self)
   ORDER BY a.work_date DESC, e.full_name;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_attendance_sessions(p_from date, p_to date, p_employee_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, employee_id uuid, full_name text, work_date date, check_in timestamptz,
               check_out timestamptz, hours numeric, note text, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role(); v_self uuid;
BEGIN
  IF v_role IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  IF v_role <> 'owner' THEN
    SELECT e.id INTO v_self FROM public.employees e WHERE e.profile_id = auth.uid();
    IF v_self IS NULL OR (p_employee_id IS NOT NULL AND p_employee_id <> v_self) THEN
      RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN QUERY
  SELECT s.id, s.employee_id, e.full_name, s.work_date, s.check_in, s.check_out,
         CASE WHEN s.check_out IS NOT NULL THEN round((EXTRACT(EPOCH FROM (s.check_out - s.check_in))/3600.0)::numeric, 2) END,
         s.note, s.created_at
    FROM public.attendance_sessions s
    JOIN public.employees e ON e.id = s.employee_id
   WHERE s.work_date BETWEEN COALESCE(p_from, CURRENT_DATE) AND COALESCE(p_to, CURRENT_DATE)
     AND (p_employee_id IS NULL OR s.employee_id = p_employee_id)
     AND (v_role = 'owner' OR s.employee_id = v_self)
   ORDER BY s.work_date DESC, s.check_in DESC;
END; $$;

-- تعديل/إضافة جلسة (المالك) مع إعادة بناء اليوم وتدقيق
CREATE OR REPLACE FUNCTION public.rpc_attendance_session_save(
  p_id uuid, p_employee_id uuid, p_work_date date,
  p_check_in timestamptz, p_check_out timestamptz, p_note text DEFAULT NULL)
RETURNS public.attendance_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.attendance_sessions; v_role text := public.loma_user_role(); v_day date;
BEGIN
  IF v_role <> 'owner' THEN RAISE EXCEPTION 'تعديل الحضور للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF p_check_in IS NULL THEN RAISE EXCEPTION 'وقت الدخول مطلوب'; END IF;
  IF p_check_out IS NOT NULL AND p_check_out <= p_check_in THEN RAISE EXCEPTION 'وقت الخروج لازم بعد الدخول'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.attendance_sessions (employee_id, work_date, check_in, check_out, note, created_by)
    VALUES (p_employee_id, COALESCE(p_work_date, p_check_in::date), p_check_in, p_check_out, p_note, auth.uid())
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.attendance_sessions s
       SET check_in = p_check_in, check_out = p_check_out, note = p_note, updated_at = now()
     WHERE s.id = p_id RETURNING * INTO v_row;
    IF v_row.id IS NULL THEN RAISE EXCEPTION 'الجلسة غير موجودة'; END IF;
  END IF;
  v_day := v_row.work_date;
  PERFORM public.loma_attendance_refresh(v_row.employee_id, v_day);
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'attendance_edit', 'attendance_sessions', v_row.id,
          jsonb_build_object('employee_id', v_row.employee_id, 'date', v_day, 'in', v_row.check_in, 'out', v_row.check_out));
  RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_attendance_session_delete(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.attendance_sessions;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'حذف جلسة حضور للمالك فقط' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.attendance_sessions s WHERE s.id = p_id RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'الجلسة غير موجودة'; END IF;
  PERFORM public.loma_attendance_refresh(v_row.employee_id, v_row.work_date);
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'attendance_session_delete', 'attendance_sessions', v_row.id,
          jsonb_build_object('employee_id', v_row.employee_id, 'date', v_row.work_date));
END; $$;

/* ============================================================
 * ج) صرف المستحقات بالساعة — أجر ساعة من نوع الراتب ونظام الساعات
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.loma_employee_hourly_rate(p_employee uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE e.salary_type
           WHEN 'hourly' THEN round(e.salary_amount, 2)
           WHEN 'daily' THEN round(e.salary_amount / NULLIF(e.work_hours_per_day, 0), 2)
           ELSE round(e.salary_amount / NULLIF(CASE WHEN e.hours_mode = 'monthly'
                                                    THEN e.monthly_hours
                                                    ELSE 30 * e.work_hours_per_day END, 0), 2)
         END
    FROM public.employees e WHERE e.id = p_employee;
$$;

CREATE OR REPLACE FUNCTION public.loma_post_hourly_payout(p_payout_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_p public.hourly_payouts;
BEGIN
  SELECT * INTO v_p FROM public.hourly_payouts x WHERE x.id = p_payout_id;
  IF v_p.id IS NULL THEN RETURN; END IF;
  PERFORM public.loma_ledger_post('hourly_payout', v_p.id, v_p.created_at::date, jsonb_build_array(
    jsonb_build_object('code','5300','debit',round(v_p.amount,2),'credit',0,'description','أجر ساعات فعلية'),
    jsonb_build_object('code','1130','debit',0,'credit',round(v_p.amount,2),'description','صرف أجر بالساعة')
  ), 'أجر بالساعة');
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_hourly_due(p_from date, p_to date)
RETURNS TABLE (employee_id uuid, full_name text, job_title text, salary_type text, hours_mode text,
               hours_worked numeric, paid_hours numeric, due_hours numeric, hourly_rate numeric,
               due_amount numeric, paid_amount numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'مستحقات الساعات للمالك فقط' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH h AS (
    SELECT e.id, e.full_name, e.job_title, e.salary_type, e.hours_mode,
           public.loma_employee_hourly_rate(e.id) AS rate,
           public.loma_attendance_hours(e.id, p_from, p_to) AS worked,
           COALESCE((SELECT sum(x.hours) FROM public.hourly_payouts x
                      WHERE x.employee_id = e.id AND x.period_from >= p_from AND x.period_to <= p_to), 0) AS paid_h,
           COALESCE((SELECT sum(x.amount) FROM public.hourly_payouts x
                      WHERE x.employee_id = e.id AND x.period_from >= p_from AND x.period_to <= p_to), 0) AS paid_a
      FROM public.employees e
     WHERE e.status = 'active' AND e.active
  )
  SELECT h.id, h.full_name, h.job_title, h.salary_type, h.hours_mode,
         round(h.worked, 2), round(h.paid_h, 2),
         round(GREATEST(h.worked - h.paid_h, 0), 2),
         COALESCE(h.rate, 0),
         round(GREATEST(h.worked - h.paid_h, 0) * COALESCE(h.rate, 0), 2),
         round(h.paid_a, 2)
    FROM h ORDER BY h.full_name;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_hourly_pay(p_employee_id uuid, p_from date, p_to date, p_note text DEFAULT NULL)
RETURNS public.hourly_payouts LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.hourly_payouts; v_worked numeric; v_paid numeric; v_rate numeric; v_due numeric;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'صرف الأجر بالساعة للمالك فقط' USING ERRCODE = '42501'; END IF;
  v_worked := public.loma_attendance_hours(p_employee_id, p_from, p_to);
  v_paid := COALESCE((SELECT sum(x.hours) FROM public.hourly_payouts x
                       WHERE x.employee_id = p_employee_id AND x.period_from = p_from AND x.period_to = p_to), 0);
  v_due := round(v_worked - v_paid, 2);
  IF v_due <= 0 THEN RAISE EXCEPTION 'مفيش ساعات مستحقة جديدة في هذه الفترة'; END IF;
  v_rate := COALESCE(public.loma_employee_hourly_rate(p_employee_id), 0);
  IF v_rate <= 0 THEN RAISE EXCEPTION 'سعر الساعة غير محدد للموظف'; END IF;
  INSERT INTO public.hourly_payouts (employee_id, period_from, period_to, hours, hourly_rate, amount, note, created_by)
  VALUES (p_employee_id, p_from, p_to, v_due, v_rate, round(v_due * v_rate, 2), p_note, auth.uid())
  RETURNING * INTO v_row;
  PERFORM public.loma_post_hourly_payout(v_row.id);
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'hourly_pay', 'hourly_payouts', v_row.id,
          jsonb_build_object('hours', v_row.hours, 'rate', v_row.hourly_rate, 'amount', v_row.amount));
  RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_employee_hours(p_employee_id uuid, p_from date, p_to date)
RETURNS TABLE (employee_id uuid, full_name text, hours_mode text, days_in_range integer, target_hours numeric,
               hours_worked numeric, hours_balance numeric, hourly_rate numeric, due_hours numeric,
               due_amount numeric, paid_hours numeric, paid_amount numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'للمالك فقط' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH e AS (
    SELECT x.id, x.full_name, x.hours_mode, x.work_hours_per_day, x.monthly_hours
      FROM public.employees x WHERE x.id = p_employee_id
  ), h AS (
    SELECT public.loma_attendance_hours(p_employee_id, p_from, p_to) AS worked,
           COALESCE((SELECT sum(pay.hours) FROM public.hourly_payouts pay
                      WHERE pay.employee_id = p_employee_id AND pay.period_from = p_from AND pay.period_to = p_to), 0) AS paid_h,
           COALESCE((SELECT sum(pay.amount) FROM public.hourly_payouts pay
                      WHERE pay.employee_id = p_employee_id AND pay.period_from = p_from AND pay.period_to = p_to), 0) AS paid_a
  )
  SELECT e.id, e.full_name, e.hours_mode, (p_to - p_from + 1)::int,
         CASE e.hours_mode WHEN 'monthly' THEN e.monthly_hours ELSE round(e.work_hours_per_day * (p_to - p_from + 1), 2) END,
         round(h.worked, 2),
         round(h.worked - CASE e.hours_mode WHEN 'monthly' THEN e.monthly_hours ELSE e.work_hours_per_day * (p_to - p_from + 1) END, 2),
         COALESCE(public.loma_employee_hourly_rate(p_employee_id), 0),
         round(GREATEST(h.worked - h.paid_h, 0), 2),
         round(GREATEST(h.worked - h.paid_h, 0) * COALESCE(public.loma_employee_hourly_rate(p_employee_id), 0), 2),
         round(h.paid_h, 2), round(h.paid_a, 2)
    FROM e, h;
END; $$;

/* ============================================================
 * د) المنتجات المجمّعة
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.rpc_composite_save(p_parent_id uuid, p_items jsonb, p_is_composite boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_item jsonb; v_role text := public.loma_user_role();
BEGIN
  IF v_role <> 'owner' THEN RAISE EXCEPTION 'إدارة المنتجات المجمعة للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_parent_id) THEN
    RAISE EXCEPTION 'المنتج غير موجود';
  END IF;
  IF p_is_composite AND (p_items IS NULL OR jsonb_array_length(p_items) = 0) THEN
    RAISE EXCEPTION 'أضف مكوّناً واحداً على الأقل';
  END IF;
  IF NOT p_is_composite THEN
    DELETE FROM public.product_components pc WHERE pc.parent_id = p_parent_id;
    UPDATE public.products p SET is_composite = false WHERE p.id = p_parent_id;
    RETURN;
  END IF;
  DELETE FROM public.product_components pc WHERE pc.parent_id = p_parent_id;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF (v_item->>'component_id')::uuid = p_parent_id THEN RAISE EXCEPTION 'ما ينفعش المنتج يكون مكوّن لنفسه'; END IF;
    IF EXISTS (SELECT 1 FROM public.product_components pc WHERE pc.parent_id = (v_item->>'component_id')::uuid) THEN
      RAISE EXCEPTION 'المكوّن نفسه منتج مجمع — استخدم مكوناته الأصلية';
    END IF;
    INSERT INTO public.product_components (parent_id, component_id, quantity)
    VALUES (p_parent_id, (v_item->>'component_id')::uuid, round((v_item->>'quantity')::numeric, 3));
  END LOOP;
  UPDATE public.products p SET is_composite = true WHERE p.id = p_parent_id;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'composite_save', 'products', p_parent_id,
          jsonb_build_object('components', jsonb_array_length(p_items)));
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_composites()
RETURNS TABLE (parent_id uuid, parent_name text, parent_unit text, price_sell numeric,
               components jsonb, available numeric, components_value numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() NOT IN ('owner','storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.unit, p.price_sell,
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'component_id', c.id, 'name', c.name, 'unit', c.unit,
                'quantity', pc.quantity, 'stock', c.stock,
                'available', floor(CASE WHEN pc.quantity > 0 THEN c.stock / pc.quantity ELSE 0 END),
                'avg_cost', c.avg_cost)
              ORDER BY c.name)
                FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
               WHERE pc.parent_id = p.id), '[]'::jsonb),
    COALESCE((SELECT min(floor(CASE WHEN pc.quantity > 0 THEN c.stock / pc.quantity ELSE 0 END))
                FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
               WHERE pc.parent_id = p.id), 0),
    COALESCE((SELECT sum(pc.quantity * c.avg_cost)
                FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
               WHERE pc.parent_id = p.id), 0)
    FROM public.products p
   WHERE p.is_composite AND p.deleted_at IS NULL
   ORDER BY p.name;
END; $$;

/* ============================================================
 * هـ) المصروفات: ربط التصنيف بالحساب في القيد
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.loma_post_expense(p_expense_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_exp public.expenses; v_code text;
BEGIN
  SELECT * INTO v_exp FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_exp.id IS NULL THEN RETURN; END IF;
  IF v_exp.deleted_at IS NOT NULL THEN PERFORM public.loma_ledger_clear('expense', p_expense_id); RETURN; END IF;
  SELECT COALESCE((SELECT ec.account_code FROM public.expense_categories ec WHERE ec.id = v_exp.category_id),
                  (SELECT ec.account_code FROM public.expense_categories ec WHERE ec.name = v_exp.category),
                  '5400') INTO v_code;
  PERFORM public.loma_ledger_post('expense', p_expense_id, v_exp.created_at::date, jsonb_build_array(
    jsonb_build_object('code', v_code, 'debit', round(v_exp.amount,2), 'credit', 0,
                       'description', 'مصروف: ' || COALESCE(v_exp.category,'متنوع')),
    jsonb_build_object('code','1130','debit',0,'credit',round(v_exp.amount,2),
                       'description','دفع مصروف: ' || COALESCE(v_exp.category,'متنوع'))
  ), 'مصروف: ' || COALESCE(v_exp.category,'متنوع'));
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_create_expense(p_amount numeric, p_category text, p_note text, p_seller_id uuid, p_shift_id uuid DEFAULT NULL::uuid)
RETURNS TABLE (id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text; v_expense_id uuid; v_cat public.expense_categories;
BEGIN
  SELECT role INTO v_role FROM public.profiles pf WHERE pf.id = p_seller_id;
  IF v_role NOT IN ('owner','seller') THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  IF p_amount <= 0 OR length(coalesce(p_note,'')) = 0 THEN RAISE EXCEPTION 'المصروف غير صالح' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_cat FROM public.expense_categories ec WHERE ec.name = btrim(p_category) AND ec.active LIMIT 1;
  INSERT INTO public.expenses (amount, category, category_id, note, shift_id, seller_id)
  VALUES (loma_round_money(p_amount), COALESCE(v_cat.name, 'مصاريف تشغيلية أخرى'), v_cat.id, p_note, p_shift_id, p_seller_id)
  RETURNING expenses.id INTO v_expense_id;
  RETURN QUERY SELECT v_expense_id;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_expense_categories()
RETURNS TABLE (id uuid, name text, account_code text, kind text, sort_order integer, active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() IS NULL THEN RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT ec.id, ec.name, ec.account_code, ec.kind, ec.sort_order, ec.active
    FROM public.expense_categories ec ORDER BY ec.sort_order, ec.name;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_expense_category_save(p_id uuid, p_name text, p_account_code text, p_kind text DEFAULT NULL)
RETURNS public.expense_categories LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.expense_categories; v_sort integer;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'إدارة التصنيفات للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF NULLIF(btrim(p_name),'') IS NULL THEN RAISE EXCEPTION 'اسم التصنيف مطلوب'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = p_account_code) THEN RAISE EXCEPTION 'حساب غير موجود في الشجرة'; END IF;
  IF p_id IS NULL THEN
    SELECT COALESCE(max(ec.sort_order),0) + 1 INTO v_sort FROM public.expense_categories ec;
    INSERT INTO public.expense_categories (name, account_code, kind, sort_order)
    VALUES (btrim(p_name), p_account_code, p_kind, v_sort) RETURNING * INTO v_row;
  ELSE
    UPDATE public.expense_categories ec SET name = btrim(p_name), account_code = p_account_code,
           kind = COALESCE(p_kind, ec.kind) WHERE ec.id = p_id RETURNING * INTO v_row;
  END IF;
  RETURN v_row;
END; $$;

/* ============================================================
 * و) الموظفون: قائمة موسّعة · تسريح · إعادة تعيين · ساعات شهرية
 * ==========================================================*/
DROP FUNCTION IF EXISTS public.rpc_employees_list();
CREATE FUNCTION public.rpc_employees_list()
RETURNS TABLE (id uuid, profile_id uuid, full_name text, job_title text, phone text, national_id text,
               address text, birth_date date, hire_date date, salary_type text, salary_amount numeric,
               work_hours_per_day numeric, id_card_url text, photo_url text, active boolean, notes text,
               today_status text, today_check_in timestamptz, today_check_out timestamptz,
               status text, hours_mode text, monthly_hours numeric, terminated_at date,
               termination_reason text, today_hours numeric, sessions_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'قائمة الموظفين للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT e.id, e.profile_id, e.full_name, e.job_title, e.phone, e.national_id, e.address,
         e.birth_date, e.hire_date, e.salary_type, e.salary_amount, e.work_hours_per_day,
         e.id_card_url, e.photo_url, e.active, e.notes,
         a.status, a.check_in, a.check_out,
         e.status, e.hours_mode, e.monthly_hours, e.terminated_at, e.termination_reason,
         public.loma_att_day_hours(e.id, CURRENT_DATE),
         COALESCE((SELECT count(*)::int FROM public.attendance_sessions s
                    WHERE s.employee_id = e.id AND s.work_date = CURRENT_DATE), 0)
    FROM public.employees e
    LEFT JOIN public.attendance a ON a.employee_id = e.id AND a.work_date = CURRENT_DATE
   ORDER BY (e.status = 'terminated'), e.full_name;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_employee_terminate(p_employee_id uuid, p_reason text, p_date date DEFAULT NULL)
RETURNS public.employees LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.employees; v_role text;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'تسريح الموظفين للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'سبب التسريح مطلوب'; END IF;
  SELECT * INTO v_row FROM public.employees e WHERE e.id = p_employee_id FOR UPDATE;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF v_row.profile_id IS NOT NULL THEN
    SELECT role INTO v_role FROM public.profiles p WHERE p.id = v_row.profile_id;
    IF v_role = 'owner' THEN RAISE EXCEPTION 'لا يمكن تسريح حساب المالك'; END IF;
  END IF;
  UPDATE public.employees e
     SET status = 'terminated', terminated_at = COALESCE(p_date, CURRENT_DATE),
         termination_reason = btrim(p_reason), active = false, updated_at = now()
   WHERE e.id = p_employee_id RETURNING * INTO v_row;
  IF v_row.profile_id IS NOT NULL THEN
    UPDATE public.profiles SET active = false, updated_at = now() WHERE id = v_row.profile_id;
  END IF;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'employee_terminate', 'employees', v_row.id,
          jsonb_build_object('reason', v_row.termination_reason, 'date', v_row.terminated_at));
  RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_employee_rehire(p_employee_id uuid, p_date date DEFAULT NULL)
RETURNS public.employees LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.employees;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'للمالك فقط' USING ERRCODE = '42501'; END IF;
  UPDATE public.employees e
     SET status = 'active', active = true, terminated_at = NULL, termination_reason = NULL,
         hire_date = COALESCE(p_date, e.hire_date), updated_at = now()
   WHERE e.id = p_employee_id RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF v_row.profile_id IS NOT NULL THEN
    UPDATE public.profiles SET active = true, updated_at = now() WHERE id = v_row.profile_id;
  END IF;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'employee_rehire', 'employees', v_row.id, jsonb_build_object('date', p_date));
  RETURN v_row;
END; $$;

/* راتب الشهر/الفترة مع هدف الساعات */
DROP FUNCTION IF EXISTS public.rpc_payroll(date, date);
CREATE FUNCTION public.rpc_payroll(p_from date, p_to date)
RETURNS TABLE (employee_id uuid, full_name text, job_title text, salary_type text, salary_amount numeric,
               daily_rate numeric, hourly_rate numeric, days_in_range integer, days_present integer,
               days_absent integer, days_leave integer, hours_total numeric, gross numeric, deduction numeric,
               net numeric, hours_mode text, monthly_hours numeric, target_hours numeric, hours_balance numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role(); v_from date := COALESCE(p_from, CURRENT_DATE - 30); v_to date := COALESCE(p_to, CURRENT_DATE);
BEGIN
  IF v_role <> 'owner' THEN RAISE EXCEPTION 'كشف الرواتب للمالك فقط' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH base AS (
    SELECT e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount, e.work_hours_per_day,
           e.hours_mode, e.monthly_hours,
           (v_to - v_from + 1)::int AS days_range,
           COUNT(a.id) FILTER (WHERE a.status IN ('present','late'))::int AS present_days,
           COUNT(a.id) FILTER (WHERE a.status = 'absent')::int AS absent_days,
           COUNT(a.id) FILTER (WHERE a.status = 'leave')::int AS leave_days,
           public.loma_attendance_hours(e.id, v_from, v_to) AS hrs,
           -- الساعات المصروفة بالفعل عبر hourly_payouts لا تُحتسب مرتين (0015)
           COALESCE((SELECT sum(hp.hours) FROM public.hourly_payouts hp
                      WHERE hp.employee_id = e.id AND hp.period_from >= v_from AND hp.period_to <= v_to), 0) AS paid_h
      FROM public.employees e
      LEFT JOIN public.attendance a ON a.employee_id = e.id AND a.work_date BETWEEN v_from AND v_to
     WHERE e.active AND e.status = 'active'
     GROUP BY e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
              e.work_hours_per_day, e.hours_mode, e.monthly_hours
  ), calc AS (
    SELECT b.*,
      CASE b.hours_mode WHEN 'monthly' THEN b.monthly_hours ELSE round(b.work_hours_per_day * b.days_range, 2) END AS target,
      CASE b.salary_type WHEN 'hourly' THEN round(b.salary_amount, 2)
                         WHEN 'daily' THEN round(b.salary_amount / NULLIF(b.work_hours_per_day,0), 2)
                         ELSE round(b.salary_amount / NULLIF(CASE WHEN b.hours_mode = 'monthly' THEN b.monthly_hours
                                                                 ELSE 30 * b.work_hours_per_day END, 0), 2) END AS rate
    FROM base b
  )
  SELECT c.id, c.full_name, c.job_title, c.salary_type, c.salary_amount,
         CASE c.salary_type WHEN 'monthly' THEN round(c.salary_amount / 30.0, 2)
                            WHEN 'daily' THEN c.salary_amount
                            ELSE round(c.salary_amount * c.work_hours_per_day, 2) END,
         c.rate, c.days_range, c.present_days, c.absent_days, c.leave_days, round(c.hrs, 2),
         CASE c.salary_type WHEN 'hourly' THEN round(GREATEST(c.hrs - c.paid_h, 0) * c.salary_amount, 2)
                            WHEN 'daily' THEN round(c.present_days * c.salary_amount, 2)
                            ELSE round((c.salary_amount / 30.0) * c.days_range, 2) END,
         CASE c.salary_type WHEN 'hourly' THEN 0 WHEN 'daily' THEN 0
                            ELSE round((c.salary_amount / 30.0) * c.absent_days, 2) END,
         CASE c.salary_type WHEN 'hourly' THEN round(GREATEST(c.hrs - c.paid_h, 0) * c.salary_amount, 2)
                            WHEN 'daily' THEN round(c.present_days * c.salary_amount, 2)
                            ELSE round((c.salary_amount / 30.0) * (c.days_range - c.absent_days), 2) END,
         c.hours_mode, c.monthly_hours, c.target,
         round(c.hrs - c.target, 2)
    FROM calc c ORDER BY c.full_name;
END; $$;

/* تعديل المبالغ المصروفة وسلف/خصومات الموظف من المالك */
CREATE OR REPLACE FUNCTION public.rpc_payroll_set_paid(p_payment_id uuid, p_paid_amount numeric)
RETURNS public.payroll_payments LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.payroll_payments;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF p_paid_amount < 0 THEN RAISE EXCEPTION 'المبلغ غير صالح'; END IF;
  SELECT * INTO v_row FROM public.payroll_payments pp WHERE pp.id = p_payment_id FOR UPDATE;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'سجل المرتب غير موجود'; END IF;
  IF p_paid_amount > v_row.net THEN RAISE EXCEPTION 'المدفوع أكبر من صافي المرتب (%)', v_row.net; END IF;
  UPDATE public.payroll_payments pp
     SET paid_amount = round(p_paid_amount, 2),
         status = CASE WHEN round(p_paid_amount, 2) >= round(pp.net, 2) THEN 'paid' ELSE 'unpaid' END,
         paid_at = CASE WHEN p_paid_amount > 0 THEN COALESCE(pp.paid_at, now()) ELSE NULL END
   WHERE pp.id = p_payment_id RETURNING * INTO v_row;
  PERFORM public.loma_post_payroll(v_row.id);
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'payroll_set_paid', 'payroll_payments', v_row.id,
          jsonb_build_object('paid', v_row.paid_amount, 'net', v_row.net, 'status', v_row.status));
  RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.rpc_employee_adjustment_update(p_id uuid, p_amount numeric, p_reason text, p_effective_date date DEFAULT NULL)
RETURNS public.employee_adjustments LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.employee_adjustments;
BEGIN
  IF public.loma_user_role() <> 'owner' THEN RAISE EXCEPTION 'للمالك فقط' USING ERRCODE = '42501'; END IF;
  IF p_amount <= 0 THEN RAISE EXCEPTION 'المبلغ غير صالح'; END IF;
  SELECT * INTO v_row FROM public.employee_adjustments a WHERE a.id = p_id FOR UPDATE;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'الحركة غير موجودة'; END IF;
  IF p_amount < v_row.settled_amount THEN RAISE EXCEPTION 'لا يمكن تقليل المبلغ أقل من المسدد (%)', v_row.settled_amount; END IF;
  UPDATE public.employee_adjustments a
     SET amount = round(p_amount, 2), reason = p_reason,
         effective_date = COALESCE(p_effective_date, a.effective_date),
         status = CASE WHEN round(p_amount,2) <= a.settled_amount THEN 'settled' ELSE 'open' END
   WHERE a.id = p_id RETURNING * INTO v_row;
  PERFORM public.loma_post_adjustment(v_row.id);
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()),
          'adjustment_update', 'employee_adjustments', v_row.id,
          jsonb_build_object('amount', v_row.amount, 'kind', v_row.kind));
  RETURN v_row;
END; $$;

GRANT EXECUTE ON FUNCTION public.rpc_attendance_punch(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_my_attendance() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_log(date, date, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_sessions(date, date, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_session_save(uuid, uuid, date, timestamptz, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_session_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_hourly_due(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_hourly_pay(uuid, date, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employee_hours(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_composite_save(uuid, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_composites() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_expense_categories() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_expense_category_save(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employees_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employee_terminate(uuid, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employee_rehire(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_payroll(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_payroll_set_paid(uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_employee_adjustment_update(uuid, numeric, text, date) TO authenticated;
