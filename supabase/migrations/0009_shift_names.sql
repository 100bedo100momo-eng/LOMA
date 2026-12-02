-- ============================================================================
-- 0009 — الورديات باسم الكاشير الذي فتحها + الفترة (صباحية / مسائية)
--
-- المشكلة: الكاشير يقرأ الوردية المفتوحة من الجدول مباشرة، وبعد تغييرات RLS
-- (profiles / shifts) قد لا تصل الصفوف أو لا يصل اسم من فتحها، فيظهر زر
-- «فتح وردية» وكأنه لا يعمل. الحل: قراءة آمنة عبر دالة واحدة.
--
-- الاسم: «وردية {اسم الكاشير} — الفترة الصباحية/المسائية»
-- الفترة: تُحفظ في عمود shifts.period عند الفتح (تُختار في الكاشير أو تُحسب
-- من الوقت: صباحية حتى ٣ عصراً، بعدها مسائية — بتوقيت مصر). الورديات القديمة
-- (period = NULL) تُحسب فترتها من وقت فتحها.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) عمود الفترة على الوردية (آمن التكرار)
-- ---------------------------------------------------------------------------
ALTER TABLE public.shifts ADD COLUMN IF NOT EXISTS period text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shifts'::regclass AND conname = 'shifts_period_check'
  ) THEN
    ALTER TABLE public.shifts
      ADD CONSTRAINT shifts_period_check
      CHECK (period IS NULL OR period IN ('morning', 'evening'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) الاسم المعروض للمستخدم (البائع / الكاشير)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_display_name(p_user_id uuid)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    NULLIF(btrim(p.full_name), ''),
    CASE p.role
      WHEN 'owner' THEN 'المالك'
      WHEN 'seller' THEN 'الكاشير'
      WHEN 'storekeeper' THEN 'أمين المخزن'
      ELSE NULL
    END,
    'المستخدم'
  )
  FROM public.profiles p
  WHERE p.id = p_user_id;
$$;

GRANT EXECUTE ON FUNCTION public.loma_display_name(uuid) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) الفترة من وقت الفتح (بتوقيت مصر): صباحية حتى ٣ عصراً، ثم مسائية
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_shift_period(p_at timestamptz)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN EXTRACT(HOUR FROM (COALESCE(p_at, now()) AT TIME ZONE 'Africa/Cairo')) >= 15
      THEN 'evening'
    ELSE 'morning'
  END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_shift_period(timestamptz) TO anon, authenticated, service_role;

-- الفترة النهائية للوردية: المحفوظة إن وُجدت، وإلا المحسوبة من وقت الفتح
CREATE OR REPLACE FUNCTION public.loma_shift_period_of(p_stored text, p_opened_at timestamptz)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_stored IN ('morning', 'evening') THEN p_stored
    ELSE public.loma_shift_period(p_opened_at)
  END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_shift_period_of(text, timestamptz) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) اسم الوردية: «وردية البائع / الكاشير — الفترة المسائية»
--    (يُستبدل التوقيع القديم ثنائي المعاملات بتوقيع ثلاثي اختياري)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.loma_shift_label(uuid, timestamptz);

CREATE OR REPLACE FUNCTION public.loma_shift_label(
  p_seller_id uuid,
  p_opened_at timestamptz,
  p_period text DEFAULT NULL
)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    'وردية ' || COALESCE(public.loma_display_name(p_seller_id), 'الكاشير')
    || ' — ' ||
    CASE public.loma_shift_period_of(p_period, p_opened_at)
      WHEN 'evening' THEN 'الفترة المسائية'
      ELSE 'الفترة الصباحية'
    END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_shift_label(uuid, timestamptz, text) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) الوردية المفتوحة الحالية (أي مستخدم) — الأحدث أولاً
--    تُستخدم في شاشة الكاشير: اسم من فتحها + فترتها + نقدية الفتح
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_current_shift();

CREATE OR REPLACE FUNCTION public.rpc_current_shift()
RETURNS TABLE (
  id uuid,
  seller_id uuid,
  seller_name text,
  status text,
  opening_cash numeric,
  opened_at timestamptz,
  period text,
  label text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    s.id,
    s.seller_id,
    COALESCE(public.loma_display_name(s.seller_id), '—') AS seller_name,
    s.status,
    s.opening_cash,
    s.opened_at,
    public.loma_shift_period_of(s.period, s.opened_at) AS period,
    public.loma_shift_label(s.seller_id, s.opened_at, s.period) AS label
  FROM public.shifts s
  WHERE s.status = 'open'
  ORDER BY s.opened_at DESC
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_current_shift() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) الوردية المفتوحة للمستخدم الحالي — لعرضها في شاشة الكاشير
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_my_open_shift();

CREATE OR REPLACE FUNCTION public.rpc_my_open_shift()
RETURNS TABLE (
  id uuid,
  seller_id uuid,
  status text,
  opening_cash numeric,
  opened_at timestamptz,
  period text,
  label text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    s.id,
    s.seller_id,
    s.status,
    s.opening_cash,
    s.opened_at,
    public.loma_shift_period_of(s.period, s.opened_at) AS period,
    public.loma_shift_label(s.seller_id, s.opened_at, s.period) AS label
  FROM public.shifts s
  WHERE s.status = 'open'
    AND s.seller_id = auth.uid()
  ORDER BY s.opened_at DESC
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_my_open_shift() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) فتح وردية — نفس المعاملات السابقة + الفترة الاختيارية.
--    النوع المرتجع تغيّر (shift_id + opened_at + label + period) لذلك يجب
--    إسقاط الدالة القديمة أولاً — لا يوجد كائن يعتمد عليها.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_open_shift(uuid, numeric);

CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_seller_id uuid,
  p_opening_cash numeric DEFAULT 0,
  p_period text DEFAULT NULL
) RETURNS TABLE (shift_id uuid, opened_at timestamptz, period text, label text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_actor_role text;
  v_shift_id uuid;
  v_opened_at timestamptz;
  v_period text;
BEGIN
  IF p_period IS NOT NULL AND p_period NOT IN ('morning', 'evening') THEN
    RAISE EXCEPTION 'فترة وردية غير معروفة' USING ERRCODE = '22023';
  END IF;

  -- المستخدم الذي ينفذ العملية (المالك يجوز له فتح وردية لنفسه)
  SELECT p.role INTO v_actor_role FROM public.profiles p WHERE p.id = auth.uid();
  IF p_seller_id IS DISTINCT FROM auth.uid()
     AND COALESCE(v_actor_role, '') <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_seller_id;
  IF COALESCE(v_role, '') NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.shifts s
             WHERE s.seller_id = p_seller_id AND s.status = 'open') THEN
    RAISE EXCEPTION 'لديك وردية مفتوحة بالفعل' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.shifts (seller_id, opening_cash, status, period)
  VALUES (p_seller_id, loma_round_money(COALESCE(p_opening_cash, 0)), 'open', p_period)
  RETURNING shifts.id, shifts.opened_at INTO v_shift_id, v_opened_at;

  v_period := public.loma_shift_period_of(p_period, v_opened_at);

  RETURN QUERY SELECT
    v_shift_id,
    v_opened_at,
    v_period,
    public.loma_shift_label(p_seller_id, v_opened_at, v_period);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_open_shift(uuid, numeric, text) TO anon, authenticated, service_role;
