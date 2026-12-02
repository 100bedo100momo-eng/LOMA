-- 0012 — سجل الحضور بالتوقيتات (دخول/خروج/ساعات) + تحسين دقة التسجيل
-- يكمّل 0011 (المرتجعات + الموظفون + الحضور + الرواتب)

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) تسجيل الحضور/الانصراف — حماية من تكرار الانصراف وإرجاع التوقيت المسجّل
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
    SELECT * INTO v_row
      FROM public.attendance a
     WHERE a.employee_id = p_employee_id AND a.work_date = CURRENT_DATE;

    IF v_row.id IS NULL OR v_row.check_in IS NULL THEN
      RAISE EXCEPTION 'مسجّلش حضور النهارده — سجّل الحضور الأول';
    END IF;
    IF v_row.check_out IS NOT NULL THEN
      RAISE EXCEPTION 'تم تسجيل الانصراف بالفعل النهارده';
    END IF;

    UPDATE public.attendance a
       SET check_out  = now(),
           updated_at = now()
     WHERE a.id = v_row.id
     RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'الإجراء غير معروف (in أو out)';
  END IF;

  RETURN v_row;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2) سجل الحضور بالتوقيتات لفترة (المالك يرى الجميع، والموظف يرى نفسه فقط)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_attendance_log(
  p_from        date,
  p_to          date,
  p_employee_id uuid DEFAULT NULL
)
RETURNS TABLE (
  work_date   date,
  employee_id uuid,
  full_name   text,
  job_title   text,
  status      text,
  check_in    timestamptz,
  check_out   timestamptz,
  hours       numeric,
  note        text,
  marked_at   timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text := public.loma_user_role();
  v_self uuid;
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'owner' THEN
    SELECT e.id INTO v_self FROM public.employees e WHERE e.profile_id = auth.uid();
    IF v_self IS NULL OR (p_employee_id IS NOT NULL AND p_employee_id <> v_self) THEN
      RAISE EXCEPTION 'غير مصرّح بعرض حضور موظف آخر' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN QUERY
  SELECT a.work_date,
         a.employee_id,
         e.full_name,
         e.job_title,
         a.status,
         a.check_in,
         a.check_out,
         CASE
           WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL
             THEN round((EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600)::numeric, 2)
           ELSE NULL
         END AS hours,
         a.note,
         a.updated_at AS marked_at
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.employee_id
   WHERE a.work_date BETWEEN COALESCE(p_from, CURRENT_DATE) AND COALESCE(p_to, CURRENT_DATE)
     AND (p_employee_id IS NULL OR a.employee_id = p_employee_id)
     AND (v_role = 'owner' OR a.employee_id = v_self)
   ORDER BY a.work_date DESC, a.check_in DESC NULLS LAST, e.full_name;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_attendance_punch(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attendance_log(date, date, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) حضور المستخدم الحالي (زر الحضور/الانصراف في الشريط العلوي)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_my_attendance()
RETURNS TABLE (
  employee_id uuid,
  full_name   text,
  job_title   text,
  work_date   date,
  status      text,
  check_in    timestamptz,
  check_out   timestamptz,
  hours       numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT e.id,
         e.full_name,
         e.job_title,
         a.work_date,
         a.status,
         a.check_in,
         a.check_out,
         CASE
           WHEN a.check_in IS NOT NULL AND a.check_out IS NOT NULL
             THEN round((EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 3600)::numeric, 2)
           ELSE NULL
         END
    FROM public.employees e
    LEFT JOIN public.attendance a
      ON a.employee_id = e.id AND a.work_date = CURRENT_DATE
   WHERE e.profile_id = auth.uid() AND e.active
   LIMIT 1;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_my_attendance() TO authenticated;

COMMIT;
