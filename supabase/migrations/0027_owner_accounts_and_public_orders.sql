-- ============================================================================
-- 0027 — المالك يدير شجرة الحسابات بالكامل + اختيار سريع للكاشير + طلبات خارجية عامة
-- يعتمد على 0013..0026.
--
--  ١) شجرة الحسابات: المالك فقط. إضافة/تعديل/أرشفة/تغيير الكود مع نقل القيود،
--     والمراجع الثابتة في الأكواد ممنوعة من التغيير (تُرفض برسالة واضحة).
--  ٢) اختيار سريع: أعمدة على المنتجات + دالة حفظ للمالك.
--  ٣) طلبات خارجية: جدول طلبات عام + كتالوج عام + دالة إنشاء آمنة للزوار.
-- ملاحظة تشغيلية: طُبّق على الإنتاج على ٤ دفعات متتالية بنفس الترتيب
--   (١) شجرة الحسابات  (٢) الاختيار السريع  (٣) جداول الطلبات  (٤) الدوال + سحب anon
--   وكل الأجزاء idempotent — يمكن إعادة تنفيذ الملف كاملاً بأمان.

BEGIN;

-- ============================================================================
-- ١) شجرة الحسابات — للمالك فقط، وتغيير الكود مع نقل كل المراجع
-- ============================================================================

-- الأكواد المرجعية الثابتة في محرّك الترحيل (0013/0014/0018/0022/0024)
-- لا يجوز تغييرها وإلا انكسرت القيود — نرفضها برسالة مفهومة بدل صمت.
CREATE OR REPLACE FUNCTION public.loma_account_code_locked(p_code text)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT p_code IN (
    '1130', '1140', '1150',           -- صندوق / مديونية عملاء / سلف موظفين
    '1110', '1120', '2100', '3100',   -- مخزون مواد / مخزون منتجات / موردون / رأس مال
    '4100', '4110', '4120', '4200',   -- إيرادات / خصومات / إيرادات أخرى / مردودات
    '5100', '5200', '5300', '5310',   -- COGS / هالك / رواتب / مكافآت
    '5400', '5410', '5420', '5430', '5440', '5450', '2110'
  );
$$;

-- الحسابات المستخدمة فعلاً في القيود أو التصنيفات (لا تُحذف، تُؤرشف فقط)
CREATE OR REPLACE FUNCTION public.loma_account_usage(p_code text)
RETURNS TABLE (ledger_count bigint, category_count bigint, child_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT
    (SELECT count(*) FROM public.ledger_entries l WHERE l.account_code = p_code),
    (SELECT count(*) FROM public.expense_categories c WHERE c.account_code = p_code),
    (SELECT count(*) FROM public.accounts a WHERE a.parent_code = p_code);
$$;

-- اسم المستخدم الحالي لسجل التدقيق (بدل تمرير الاسم من الواجهة)
CREATE OR REPLACE FUNCTION public.loma_user_name()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE((SELECT pr.full_name FROM public.profiles pr WHERE pr.id = auth.uid()),
                  auth.uid()::text, 'نظام');
$$;

-- ---------------------------------------------------------------------------
-- حفظ حساب (إنشاء / تعديل) — المالك فقط
--   p_code = null عند الإنشاء؟ لا: الكود مطلوب دائماً. عند التعديل يُمرَّر p_old_code.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_account_save(
  p_code        text,
  p_name        text,
  p_kind        text,
  p_nature      text,
  p_parent_code text DEFAULT NULL,
  p_sort_order  integer DEFAULT NULL,
  p_active      boolean DEFAULT true,
  p_old_code    text DEFAULT NULL
) RETURNS TABLE (code text, name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role   text := public.loma_user_role();
  v_code   text := btrim(COALESCE(p_code, ''));
  v_old    text := NULLIF(btrim(COALESCE(p_old_code, '')), '');
  v_referenced boolean;
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'تعديل شجرة الحسابات للمالك فقط' USING ERRCODE = '42501';
  END IF;

  IF v_code = '' OR v_code !~ '^[0-9]{3,6}$' THEN
    RAISE EXCEPTION 'كود الحساب لازم أرقام من ٣ إلى ٦ خانات' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_name, '')) = '' THEN
    RAISE EXCEPTION 'اسم الحساب مطلوب' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_kind, '') NOT IN ('asset', 'liability', 'equity', 'revenue', 'expense', 'contra') THEN
    RAISE EXCEPTION 'نوع الحساب غير صحيح: %', p_kind USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_nature, '') NOT IN ('debit', 'credit') THEN
    RAISE EXCEPTION 'طبيعة الحساب غير صحيحة: %', p_nature USING ERRCODE = '22023';
  END IF;
  IF p_parent_code = v_code THEN
    RAISE EXCEPTION 'الحساب لا يكون أباً لنفسه' USING ERRCODE = '22023';
  END IF;
  IF p_parent_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = p_parent_code) THEN
    RAISE EXCEPTION 'الحساب الأب غير موجود: %', p_parent_code USING ERRCODE = '22023';
  END IF;

  -- إنشاء حساب جديد
  IF v_old IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = v_code) THEN
      RAISE EXCEPTION 'كود الحساب % مستخدم بالفعل', v_code USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.accounts (code, name, kind, nature, parent_code, sort_order, active, is_system)
    VALUES (
      v_code, btrim(p_name), p_kind, p_nature, p_parent_code,
      COALESCE(p_sort_order, (SELECT COALESCE(max(a.sort_order), 0) + 1 FROM public.accounts a)),
      COALESCE(p_active, true), false
    );

    PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(), 'account_create', 'accounts', NULL,
      jsonb_build_object('code', v_code, 'name', btrim(p_name), 'kind', p_kind, 'nature', p_nature,
                         'parent_code', p_parent_code));

    RETURN QUERY SELECT v_code, btrim(p_name);
    RETURN;
  END IF;

  -- تعديل حساب موجود
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = v_old) THEN
    RAISE EXCEPTION 'الحساب غير موجود: %', v_old USING ERRCODE = 'P0002';
  END IF;

  IF v_code <> v_old THEN
    IF public.loma_account_code_locked(v_old) THEN
      RAISE EXCEPTION 'كود الحساب % مرتبط بمحرّك القيود ولا يمكن تغييره (غيّر الاسم أو النوع فقط)', v_old
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = v_code) THEN
      RAISE EXCEPTION 'كود الحساب % مستخدم بالفعل', v_code USING ERRCODE = '23505';
    END IF;

    -- نقل كل المراجع: أبناء + قيود + تصنيفات مصروفات (الـ FK يتطلب نقل القيود أولاً)
    UPDATE public.accounts a SET parent_code = v_code WHERE a.parent_code = v_old;
    UPDATE public.ledger_entries l SET account_code = v_code WHERE l.account_code = v_old;
    UPDATE public.expense_categories c SET account_code = v_code WHERE c.account_code = v_old;
    UPDATE public.accounts a SET code = v_code WHERE a.code = v_old;
  END IF;

  UPDATE public.accounts a
     SET name        = btrim(p_name),
         kind        = p_kind,
         nature      = p_nature,
         parent_code = p_parent_code,
         sort_order  = COALESCE(p_sort_order, a.sort_order),
         active      = COALESCE(p_active, a.active)
   WHERE a.code = v_code;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(),
    CASE WHEN v_code <> v_old THEN 'account_recode' ELSE 'account_update' END,
    'accounts', NULL,
    jsonb_build_object('old_code', v_old, 'code', v_code, 'name', btrim(p_name),
                       'kind', p_kind, 'nature', p_nature, 'parent_code', p_parent_code,
                       'active', p_active));

  RETURN QUERY SELECT v_code, btrim(p_name);
END; $$;

REVOKE ALL ON FUNCTION public.rpc_account_save(text, text, text, text, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_account_save(text, text, text, text, text, integer, boolean, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- أرشفة/إعادة تنشيط حساب — المالك فقط. لا حذف نهائي إطلاقاً (قيود محاسبية).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_account_archive(p_code text, p_active boolean DEFAULT false)
RETURNS TABLE (code text, active boolean, ledger_count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role text := public.loma_user_role();
  v_use  record;
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'تعديل شجرة الحسابات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = p_code) THEN
    RAISE EXCEPTION 'الحساب غير موجود: %', p_code USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_use FROM public.loma_account_usage(p_code);

  IF COALESCE(p_active, false) = false THEN
    IF v_use.ledger_count > 0 OR v_use.category_count > 0 OR v_use.child_count > 0 THEN
      RAISE EXCEPTION
        'الحساب مستخدم (% قيد، % تصنيف، % حساب فرعي) — لا يمكن أرشفته. استخدم حساباً جديداً.',
        v_use.ledger_count, v_use.category_count, v_use.child_count
        USING ERRCODE = '23503';
    END IF;
  END IF;

  UPDATE public.accounts a SET active = COALESCE(p_active, false) WHERE a.code = p_code;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(),
    CASE WHEN COALESCE(p_active,false) THEN 'account_activate' ELSE 'account_archive' END,
    'accounts', NULL, jsonb_build_object('code', p_code));

  RETURN QUERY SELECT p_code, COALESCE(p_active, false), v_use.ledger_count;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_account_archive(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_account_archive(text, boolean) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- كل الحسابات (بما فيها غير النشطة) للمالك فقط — شاشة التعديل
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_accounts_admin()
RETURNS TABLE (
  code text, name text, kind text, nature text, parent_code text,
  sort_order integer, active boolean, is_system boolean,
  ledger_count bigint, category_count bigint, child_count bigint,
  balance numeric, code_locked boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'شجرة الحسابات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.code, a.name, a.kind, a.nature, a.parent_code, a.sort_order, a.active, a.is_system,
         u.ledger_count, u.category_count, u.child_count,
         COALESCE((SELECT CASE WHEN a.nature = 'debit'
                               THEN sum(l.debit) - sum(l.credit)
                               ELSE sum(l.credit) - sum(l.debit) END
                     FROM public.ledger_entries l WHERE l.account_code = a.code), 0),
         public.loma_account_code_locked(a.code)
    FROM public.accounts a
    CROSS JOIN LATERAL public.loma_account_usage(a.code) u
   ORDER BY a.code;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_accounts_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_accounts_admin() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- تعديل تصنيف مصروف موجود — المالك فقط (تصحيح `rpc_expense_category_save`
-- التي كانت تحاول INSERT مع وجود id فتفشل).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_expense_category_update(
  p_id uuid, p_name text, p_account_code text, p_kind text DEFAULT NULL, p_active boolean DEFAULT true
) RETURNS TABLE (id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'تصنيفات المصروفات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = p_account_code AND a.kind = 'expense') THEN
    RAISE EXCEPTION 'لازم اختيار حساب من حسابات المصروفات: %', p_account_code USING ERRCODE = '22023';
  END IF;

  UPDATE public.expense_categories c
     SET name = btrim(p_name), account_code = p_account_code,
         kind = COALESCE(p_kind, c.kind), active = COALESCE(p_active, c.active)
   WHERE c.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'التصنيف غير موجود' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(), 'expense_category_update',
    'expense_categories', p_id,
    jsonb_build_object('name', btrim(p_name), 'account_code', p_account_code));

  RETURN QUERY SELECT p_id;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_expense_category_update(uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_expense_category_update(uuid, text, text, text, boolean) TO authenticated, service_role;

-- ============================================================================
-- ٢) الاختيار السريع في الكاشير — يظهر بمجرد مرور الماوس
-- ============================================================================

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS quick_picks  numeric(12,3)[];
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS quick_labels text[];

COMMENT ON COLUMN public.products.quick_picks IS
  'كميات الاختيار السريع في الكاشير (بوحدة الصنف: كجم للوزن، قطع للعدّ). فاضي = الافتراضي حسب الوحدة.';
COMMENT ON COLUMN public.products.quick_labels IS
  'تسميات الاختيار السريع بنفس ترتيب quick_picks (مثل: ١ كيلو / عبوة). فاضي = تسمية تلقائية.';

-- حفظ الاختيارات السريعة — المالك فقط
CREATE OR REPLACE FUNCTION public.rpc_product_quick_picks_save(
  p_product_id uuid, p_quick_picks numeric[], p_quick_labels text[] DEFAULT NULL
) RETURNS TABLE (product_id uuid, quick_picks numeric[], quick_labels text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role  text := public.loma_user_role();
  v_qty   numeric[];
  v_lbl   text[];
  i       integer;
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'تعديل الاختيار السريع للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_product_id AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = 'P0002';
  END IF;

  -- تنظيف: موجبة فقط، بحد أقصى ٦ اختيارات، بلا تكرار
  IF p_quick_picks IS NOT NULL THEN
    FOR i IN 1..array_length(p_quick_picks, 1) LOOP
      IF p_quick_picks[i] IS NOT NULL AND p_quick_picks[i] > 0
         AND NOT (p_quick_picks[i] = ANY (COALESCE(v_qty, ARRAY[]::numeric[]))) THEN
        v_qty := COALESCE(v_qty, ARRAY[]::numeric[]) || round(p_quick_picks[i], 3);
        v_lbl := COALESCE(v_lbl, ARRAY[]::text[]) || NULLIF(btrim(COALESCE(p_quick_labels[i], '')), '');
      END IF;
    END LOOP;
    IF array_length(v_qty, 1) > 0 THEN
      v_qty := v_qty[1:LEAST(6, array_length(v_qty, 1))];
      v_lbl := v_lbl[1:array_length(v_qty, 1)];
    END IF;
  END IF;

  UPDATE public.products p
     SET quick_picks = v_qty, quick_labels = v_lbl, updated_at = now()
   WHERE p.id = p_product_id;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(), 'product_quick_picks', 'products',
    p_product_id, jsonb_build_object('quick_picks', to_jsonb(v_qty), 'quick_labels', to_jsonb(v_lbl)));

  RETURN QUERY SELECT p_product_id, v_qty, v_lbl;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_product_quick_picks_save(uuid, numeric[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_product_quick_picks_save(uuid, numeric[], text[]) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.rpc_pos_products();
-- الكاشير يحتاج قراءة الاختيارات السريعة (بجانب بقية بيانات الصنف)
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric,
               min_order numeric, image_url text, barcode text,
               quick_picks numeric[], quick_labels text[], category text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text;
BEGIN
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('seller','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.unit, p.price_sell,
         CASE WHEN p.is_composite THEN
           COALESCE((SELECT min(floor(CASE WHEN pc.quantity > 0 THEN c.stock / pc.quantity ELSE 0 END))
                       FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
                      WHERE pc.parent_id = p.id), 0)
         ELSE p.stock END AS stock,
         p.min_order, p.image_url, p.barcode,
         p.quick_picks, p.quick_labels, p.category
    FROM public.products p
   WHERE p.deleted_at IS NULL AND NOT p.archived
   ORDER BY p.sort_order NULLS LAST, p.name;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_pos_products() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_pos_products() TO authenticated, service_role;

-- ============================================================================
-- ٣) الطلبات الخارجية — سايت عام يفتح بدون تسجيل دخول
-- ============================================================================

-- إعدادات السايت العام (سطر واحد)
CREATE TABLE IF NOT EXISTS public.public_order_settings (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled         boolean NOT NULL DEFAULT true,
  shop_name       text NOT NULL DEFAULT 'لوما',
  headline        text NOT NULL DEFAULT 'اطلب مخللات لوما الأصلي — طازة من عندنا للبيت',
  subheadline     text,
  phone           text,
  whatsapp        text,
  address         text,
  notes           text,
  min_order       numeric(12,2) NOT NULL DEFAULT 0,
  show_prices     boolean NOT NULL DEFAULT true,
  allow_delivery  boolean NOT NULL DEFAULT true,
  allow_pickup    boolean NOT NULL DEFAULT true,
  delivery_note   text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.public_order_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- كتالوج عام (عرض للزوار فقط — لا يحتوي أي بيانات داخلية مثل التكلفة أو المخزون)
CREATE TABLE IF NOT EXISTS public.public_order_catalog (
  product_id  uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  visible     boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  unit_label  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- طلبات العملاء الخارجية (مستقلة عن orders الداخلية حتى لا تختلط الحسابات)
CREATE SEQUENCE IF NOT EXISTS public.public_orders_no_seq;

CREATE TABLE IF NOT EXISTS public.public_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_no      text NOT NULL UNIQUE DEFAULT ('EXT-' || to_char(now(), 'YYMMDD') || '-' || lpad(nextval('public.public_orders_no_seq')::text, 4, '0')),
  customer_name  text NOT NULL,
  phone          text NOT NULL,
  area           text,
  address        text,
  delivery_method text NOT NULL DEFAULT 'delivery' CHECK (delivery_method IN ('delivery','pickup')),
  preferred_time text,
  note           text,
  total          numeric(12,2) NOT NULL DEFAULT 0,
  items_count    integer NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','ready','delivered','cancelled')),
  owner_note     text,
  order_id       uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  source_ip      text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.public_order_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_order_id uuid NOT NULL REFERENCES public.public_orders(id) ON DELETE CASCADE,
  product_id   uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  unit         text NOT NULL DEFAULT 'kg',
  quantity     numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price   numeric(12,2) NOT NULL DEFAULT 0,
  amount       numeric(12,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS public_orders_created_idx ON public.public_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS public_orders_status_idx ON public.public_orders (status);
CREATE INDEX IF NOT EXISTS public_order_items_order_idx ON public.public_order_items (public_order_id);

ALTER TABLE public.public_order_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_order_catalog  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_orders         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_order_items    ENABLE ROW LEVEL SECURITY;

-- الإعدادات: قراءة للجميع (السايت العام)، كتابة للمالك
DROP POLICY IF EXISTS public_order_settings_read ON public.public_order_settings;
CREATE POLICY public_order_settings_read ON public.public_order_settings FOR SELECT USING (true);
DROP POLICY IF EXISTS public_order_settings_owner_write ON public.public_order_settings;
CREATE POLICY public_order_settings_owner_write ON public.public_order_settings
  FOR ALL USING (public.loma_user_role() = 'owner') WITH CHECK (public.loma_user_role() = 'owner');

-- الكتالوج والطلبات: المالك والبائع فقط مباشرةً. الزوار لا يصلون للجداول
-- إطلاقاً — كل وصولهم عبر دوال SECURITY DEFINER مخصّصة أدناه.
DROP POLICY IF EXISTS public_order_catalog_staff ON public.public_order_catalog;
CREATE POLICY public_order_catalog_staff ON public.public_order_catalog
  FOR ALL USING (public.loma_user_role() IN ('owner','seller'))
  WITH CHECK (public.loma_user_role() IN ('owner','seller'));

DROP POLICY IF EXISTS public_orders_staff ON public.public_orders;
CREATE POLICY public_orders_staff ON public.public_orders
  FOR ALL USING (public.loma_user_role() IN ('owner','seller'))
  WITH CHECK (public.loma_user_role() IN ('owner','seller'));

DROP POLICY IF EXISTS public_order_items_staff ON public.public_order_items;
CREATE POLICY public_order_items_staff ON public.public_order_items
  FOR ALL USING (public.loma_user_role() IN ('owner','seller'))
  WITH CHECK (public.loma_user_role() IN ('owner','seller'));

REVOKE ALL ON public.public_order_settings, public.public_order_catalog,
              public.public_orders, public.public_order_items FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.public_order_settings, public.public_order_catalog TO authenticated;
GRANT SELECT, UPDATE ON public.public_orders TO authenticated;
GRANT SELECT ON public.public_order_items TO authenticated;

-- ---------------------------------------------------------------------------
-- الكتالوج العام — بيانات عرض فقط (لا تكلفة ولا مخزون دقيق)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_public_catalog()
RETURNS TABLE (
  product_id uuid, name text, category text, unit text, price numeric,
  image_url text, unit_label text, min_order numeric, in_stock boolean,
  quick_picks numeric[], quick_labels text[], sort_order integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.name, p.category, p.unit, p.price_sell, p.image_url,
         COALESCE(poc.unit_label, CASE WHEN p.unit = 'kg' THEN 'كيلو' ELSE 'قطعة' END),
         GREATEST(COALESCE(p.min_order, 0), 0.25),
         (CASE WHEN p.is_composite THEN
            COALESCE((SELECT min(floor(CASE WHEN pc.quantity > 0 THEN c.stock / pc.quantity ELSE 0 END))
                        FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
                       WHERE pc.parent_id = p.id), 0)
          ELSE p.stock END) > 0,
         p.quick_picks, p.quick_labels,
         COALESCE(poc.sort_order, 0)
    FROM public.products p
    LEFT JOIN public.public_order_catalog poc ON poc.product_id = p.id
   WHERE p.deleted_at IS NULL
     AND NOT p.archived
     AND COALESCE(poc.visible, true)
     AND (SELECT s.enabled FROM public.public_order_settings s WHERE s.id) IS TRUE
   ORDER BY COALESCE(poc.sort_order, 0), p.sort_order NULLS LAST, p.name;
$$;

-- إعدادات السايت العام — للقراءة من صفحة الطلب (بدون بيانات حساسة)
CREATE OR REPLACE FUNCTION public.rpc_public_settings()
RETURNS TABLE (
  enabled boolean, shop_name text, headline text, subheadline text, phone text,
  whatsapp text, address text, notes text, min_order numeric, show_prices boolean,
  allow_delivery boolean, allow_pickup boolean, delivery_note text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.enabled, s.shop_name, s.headline, s.subheadline, s.phone, s.whatsapp,
         s.address, s.notes, s.min_order, s.show_prices, s.allow_delivery,
         s.allow_pickup, s.delivery_note
    FROM public.public_order_settings s WHERE s.id;
$$;

-- ---------------------------------------------------------------------------
-- إنشاء طلب خارجي من زائر مجهول — التحقق كله على السيرفر
--   • الأسعار تُقرأ من قاعدة البيانات، لا تُصدَّق من المتصفح
--   • حد أدنى للطلب + منع الطلب عند إغلاق السايت
--   • منع التكرار السريع (نفس الهاتف خلال دقيقة)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_public_order_create(
  p_items           jsonb,
  p_customer_name   text,
  p_phone           text,
  p_area            text DEFAULT NULL,
  p_address         text DEFAULT NULL,
  p_delivery_method text DEFAULT 'delivery',
  p_preferred_time  text DEFAULT NULL,
  p_note            text DEFAULT NULL
) RETURNS TABLE (public_no text, total numeric, items_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s          record;
  v_item     jsonb;
  v_pid      uuid;
  v_qty      numeric;
  v_prod     record;
  v_total    numeric := 0;
  v_count    integer := 0;
  v_lines    jsonb := '[]'::jsonb;
  v_name     text := btrim(COALESCE(p_customer_name, ''));
  v_phone    text := btrim(COALESCE(p_phone, ''));
  v_order_id uuid;
  v_no       text;
  v_method   text := COALESCE(NULLIF(p_delivery_method, ''), 'delivery');
BEGIN
  SELECT * INTO s FROM public.public_order_settings WHERE id;
  IF s IS NULL OR NOT s.enabled THEN
    RAISE EXCEPTION 'الطلبات متوقفة حالياً — كلّمنا على الهاتف' USING ERRCODE = '55000';
  END IF;

  IF v_name = '' OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'اسم العميل مطلوب (٨٠ حرفاً كحد أقصى)' USING ERRCODE = '22023';
  END IF;
  IF v_phone !~ '^[0-9+()\-\s]{8,20}$' THEN
    RAISE EXCEPTION 'رقم الهاتف غير صحيح' USING ERRCODE = '22023';
  END IF;
  IF v_method NOT IN ('delivery','pickup') THEN
    RAISE EXCEPTION 'طريقة الاستلام غير صحيحة' USING ERRCODE = '22023';
  END IF;
  IF v_method = 'delivery' AND NOT s.allow_delivery THEN
    RAISE EXCEPTION 'التوصيل غير متاح حالياً — اختر الاستلام من المحل' USING ERRCODE = '22023';
  END IF;
  IF v_method = 'pickup' AND NOT s.allow_pickup THEN
    RAISE EXCEPTION 'الاستلام من المحل غير متاح حالياً' USING ERRCODE = '22023';
  END IF;
  IF v_method = 'delivery' AND btrim(COALESCE(p_address, '')) = '' THEN
    RAISE EXCEPTION 'العنوان مطلوب للتوصيل' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'الطلب فاضي — أضف صنفاً واحداً على الأقل' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) > 60 THEN
    RAISE EXCEPTION 'عدد الأصناف كبير جداً' USING ERRCODE = '22023';
  END IF;

  -- حماية بسيطة من التكرار: نفس الهاتف خلال ٦٠ ثانية
  IF EXISTS (
    SELECT 1 FROM public.public_orders po
     WHERE regexp_replace(po.phone, '[^0-9]', '', 'g') = regexp_replace(v_phone, '[^0-9]', '', 'g')
       AND po.created_at > now() - interval '60 seconds'
  ) THEN
    RAISE EXCEPTION 'فيه طلب بنفس الرقم لسه مرفوع — استنى دقيقة أو كلّمنا على الهاتف' USING ERRCODE = '23505';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_pid := NULLIF(v_item->>'product_id', '')::uuid;
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);

    IF v_pid IS NULL THEN
      RAISE EXCEPTION 'صنف غير معروف في الطلب' USING ERRCODE = '22023';
    END IF;
    IF v_qty <= 0 OR v_qty > 500 THEN
      RAISE EXCEPTION 'كمية غير صحيحة (%)', v_qty USING ERRCODE = '22023';
    END IF;

    SELECT p.id, p.name, p.unit, p.price_sell, p.archived, p.deleted_at
      INTO v_prod
      FROM public.products p WHERE p.id = v_pid;

    IF v_prod.id IS NULL OR v_prod.archived OR v_prod.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'الصنف غير متاح حالياً' USING ERRCODE = '22023';
    END IF;
    IF NOT COALESCE((SELECT poc.visible FROM public.public_order_catalog poc
                      WHERE poc.product_id = v_prod.id), true) THEN
      RAISE EXCEPTION 'الصنف «%» غير متاح للطلب أونلاين', v_prod.name USING ERRCODE = '22023';
    END IF;

    -- الوحدة: كجم للوزن / قطعة للعدّ — والكمية تُقرَّب لـ3 خانات
    v_qty := round(v_qty, 3);

    v_lines := v_lines || jsonb_build_object(
      'product_id', v_prod.id,
      'product_name', v_prod.name,
      'unit', v_prod.unit,
      'quantity', v_qty,
      'unit_price', v_prod.price_sell,
      'amount', round(v_qty * v_prod.price_sell, 2)
    );
    v_total := v_total + round(v_qty * v_prod.price_sell, 2);
    v_count := v_count + 1;
  END LOOP;

  v_total := round(v_total, 2);

  IF v_total < COALESCE(s.min_order, 0) THEN
    RAISE EXCEPTION 'الحد الأدنى للطلب % جنيه', COALESCE(s.min_order, 0) USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.public_orders
    (customer_name, phone, area, address, delivery_method, preferred_time, note,
     total, items_count, source_ip)
  VALUES
    (v_name, v_phone, NULLIF(btrim(COALESCE(p_area, '')), ''),
     NULLIF(btrim(COALESCE(p_address, '')), ''), v_method,
     NULLIF(btrim(COALESCE(p_preferred_time, '')), ''),
     NULLIF(btrim(COALESCE(p_note, '')), ''),
     v_total, v_count, NULL)
  RETURNING id, public_orders.public_no INTO v_order_id, v_no;

  INSERT INTO public.public_order_items
    (public_order_id, product_id, product_name, unit, quantity, unit_price, amount)
  SELECT v_order_id,
         (l->>'product_id')::uuid, l->>'product_name', l->>'unit',
         (l->>'quantity')::numeric, (l->>'unit_price')::numeric, (l->>'amount')::numeric
    FROM jsonb_array_elements(v_lines) l;

  -- إشعار للمالك في لوحة التحكم
  PERFORM public.loma_notify(
    'order',
    'طلب خارجي جديد ' || v_no,
    v_name || ' · ' || v_phone || ' · ' || v_count || ' صنف',
    v_total, 'public_orders', v_order_id
  );

  RETURN QUERY SELECT v_no, v_total, v_count;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- إعدادات المالك للسايت العام
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_public_order_settings_save(p_payload jsonb)
RETURNS TABLE (enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'إعدادات الطلبات الخارجية للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF (p_payload->>'allow_delivery')::boolean IS FALSE
     AND (p_payload->>'allow_pickup')::boolean IS FALSE THEN
    RAISE EXCEPTION 'لازم طريقة استلام واحدة على الأقل (توصيل أو استلام من المحل)' USING ERRCODE = '22023';
  END IF;

  UPDATE public.public_order_settings s SET
    enabled        = COALESCE((p_payload->>'enabled')::boolean, s.enabled),
    shop_name      = COALESCE(NULLIF(btrim(p_payload->>'shop_name'), ''), s.shop_name),
    headline       = COALESCE(p_payload->>'headline', s.headline),
    subheadline    = p_payload->>'subheadline',
    phone          = p_payload->>'phone',
    whatsapp       = p_payload->>'whatsapp',
    address        = p_payload->>'address',
    notes          = p_payload->>'notes',
    min_order      = COALESCE((p_payload->>'min_order')::numeric, s.min_order),
    show_prices    = COALESCE((p_payload->>'show_prices')::boolean, s.show_prices),
    allow_delivery = COALESCE((p_payload->>'allow_delivery')::boolean, s.allow_delivery),
    allow_pickup   = COALESCE((p_payload->>'allow_pickup')::boolean, s.allow_pickup),
    delivery_note  = p_payload->>'delivery_note',
    updated_at     = now()
   WHERE s.id;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(), 'public_order_settings',
    'public_order_settings', NULL, p_payload);

  RETURN QUERY SELECT s.enabled FROM public.public_order_settings s WHERE s.id;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_order_settings_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_order_settings_save(jsonb) TO authenticated, service_role;

-- كتالوج المالك: إظهار/إخفاء أصناف وترتيبها في السايت العام
CREATE OR REPLACE FUNCTION public.rpc_public_catalog_admin()
RETURNS TABLE (product_id uuid, name text, category text, unit text, price numeric,
               visible boolean, sort_order integer, unit_label text, archived boolean,
               quick_picks numeric[], quick_labels text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'كتالوج الطلبات الخارجية للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.category, p.unit, p.price_sell,
         COALESCE(poc.visible, true), COALESCE(poc.sort_order, 0), poc.unit_label, p.archived,
         p.quick_picks, p.quick_labels
    FROM public.products p
    LEFT JOIN public.public_order_catalog poc ON poc.product_id = p.id
   WHERE p.deleted_at IS NULL
   ORDER BY COALESCE(poc.sort_order, 0), p.sort_order NULLS LAST, p.name;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_catalog_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_catalog_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_public_catalog_set(p_product_id uuid, p_visible boolean, p_sort_order integer DEFAULT 0, p_unit_label text DEFAULT NULL)
RETURNS TABLE (product_id uuid, visible boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'كتالوج الطلبات الخارجية للمالك فقط' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.public_order_catalog (product_id, visible, sort_order, unit_label, updated_at)
  VALUES (p_product_id, COALESCE(p_visible, true), COALESCE(p_sort_order, 0), NULLIF(btrim(p_unit_label), ''), now())
  ON CONFLICT (product_id) DO UPDATE
    SET visible = COALESCE(EXCLUDED.visible, public.public_order_catalog.visible),
        sort_order = COALESCE(EXCLUDED.sort_order, public.public_order_catalog.sort_order),
        unit_label = EXCLUDED.unit_label,
        updated_at = now();
  RETURN QUERY SELECT p_product_id, COALESCE(p_visible, true);
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_catalog_set(uuid, boolean, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_catalog_set(uuid, boolean, integer, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- الطلبات الخارجية داخل اللوحة (البائع والمالك)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_public_orders_list(p_limit integer DEFAULT 100, p_status text DEFAULT NULL)
RETURNS TABLE (
  id uuid, public_no text, customer_name text, phone text, area text, address text,
  delivery_method text, preferred_time text, note text, total numeric, items_count integer,
  status text, owner_note text, created_at timestamptz, items jsonb
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role NOT IN ('owner','seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT o.id, o.public_no, o.customer_name, o.phone, o.area, o.address,
         o.delivery_method, o.preferred_time, o.note, o.total, o.items_count,
         o.status, o.owner_note, o.created_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'product_name', i.product_name, 'unit', i.unit,
                     'quantity', i.quantity, 'unit_price', i.unit_price, 'amount', i.amount)
                   ORDER BY i.id)
                     FROM public.public_order_items i WHERE i.public_order_id = o.id), '[]'::jsonb)
    FROM public.public_orders o
   WHERE p_status IS NULL OR o.status = p_status
   ORDER BY o.created_at DESC
   LIMIT GREATEST(COALESCE(p_limit, 100), 1);
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_orders_list(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_orders_list(integer, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_public_order_status(p_id uuid, p_status text, p_owner_note text DEFAULT NULL)
RETURNS TABLE (id uuid, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role NOT IN ('owner','seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('new','confirmed','ready','delivered','cancelled') THEN
    RAISE EXCEPTION 'حالة غير صحيحة: %', p_status USING ERRCODE = '22023';
  END IF;

  UPDATE public.public_orders o
     SET status = p_status,
         owner_note = COALESCE(NULLIF(btrim(p_owner_note), ''), o.owner_note),
         updated_at = now()
   WHERE o.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.rpc_audit(auth.uid(), public.loma_user_name(), 'public_order_status',
    'public_orders', p_id, jsonb_build_object('status', p_status));

  RETURN QUERY SELECT p_id, p_status;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_order_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_order_status(uuid, text, text) TO authenticated, service_role;

-- ============================================================================
-- سحب صلاحيات anon من كل دوال rpc_* (طبقة ثانية فوق grant الصريح)
-- ============================================================================
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname LIKE 'rpc\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f.sig);
  END LOOP;
END $$;

-- إعادة منح الدوال العامة المخصّصة للزوار بعد السحب الجماعي
GRANT EXECUTE ON FUNCTION public.rpc_public_catalog() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_public_settings() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text)
  TO anon, authenticated, service_role;

COMMIT;
