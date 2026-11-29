-- ============================================================================
-- لوما (Loma) — بنية قاعدة البيانات الكاملة
-- نظام إدارة محل مخللات: كاشير، مخزون، إنتاج، موردين، تقارير
--
-- ملاحظات أساسية:
--   * كل الأرقام المالية numeric(12,2) وكل الأوزان numeric(12,3) — لا float أبداً.
--   * دور كل مستخدم في جدول profiles، وتُفرض الصلاحيات بـ Row Level Security.
--   * الحذف ناعم (soft delete) عبر deleted_at.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. دوال مساعدة (مكان واحد موحد للتقريب)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION loma_round_money(v numeric)
RETURNS numeric AS $$
  SELECT round(v, 2);
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION loma_round_weight(v numeric)
RETURNS numeric AS $$
  SELECT round(v, 3);
$$ LANGUAGE sql IMMUTABLE;

-- ---------------------------------------------------------------------------
-- 1. الموردين (suppliers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suppliers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  phone         text,
  address       text,
  notes         text,
  archived      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- 2. العملاء (customers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  phone         text,
  notes         text,
  balance       numeric(12,2) NOT NULL DEFAULT 0,   -- رصيد مستحق على العميل
  archived      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- 3. المنتجات (products)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  name_en       text,
  category      text,
  barcode       text UNIQUE,
  unit          text NOT NULL DEFAULT 'kg' CHECK (unit IN ('kg','piece')),
  price_sell    numeric(12,2) NOT NULL CHECK (price_sell >= 0),
  price_cost    numeric(12,2) NOT NULL DEFAULT 0 CHECK (price_cost >= 0),
  avg_cost      numeric(12,2) NOT NULL DEFAULT 0,
  stock         numeric(12,3) NOT NULL DEFAULT 0 CHECK (stock >= 0),
  min_order     numeric(12,3) NOT NULL DEFAULT 0,
  image_url     text,
  description   text,
  archived      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- 4. وحدات الشراء (purchase_units) — مثل: شكارة = 25 كجم
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_units (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  ratio         numeric(12,3) NOT NULL CHECK (ratio > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 5. الوصفات (recipes) — مكونات كل صنف للإنتاج
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recipes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  component_name text NOT NULL,
  quantity      numeric(12,3) NOT NULL CHECK (quantity > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, component_name)
);

-- ---------------------------------------------------------------------------
-- 6. الورديات (shifts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shifts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id     uuid NOT NULL REFERENCES auth.users(id),
  opened_at     timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  opening_cash  numeric(12,2) NOT NULL DEFAULT 0,
  closing_cash  numeric(12,2),
  expected_cash numeric(12,2),
  difference    numeric(12,2),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  notes         text
);

-- ---------------------------------------------------------------------------
-- 7. الفواتير (sales)
--    type: sale | return | suspended
--    invoice_no: رقم تسلسلي لا يتكرر (sequence)
--    idempotency_key: منع الفواتير المكررة (مفتاح فريد)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.sales_invoice_seq START 1001 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.sales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no      bigint NOT NULL UNIQUE DEFAULT nextval('public.sales_invoice_seq'),
  type            text NOT NULL DEFAULT 'sale' CHECK (type IN ('sale','return','suspended')),
  seller_id       uuid NOT NULL REFERENCES auth.users(id),
  shift_id        uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  customer_id     uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name   text,
  customer_phone  text,
  is_credit       boolean NOT NULL DEFAULT false,
  subtotal        numeric(12,2) NOT NULL DEFAULT 0,
  discount        numeric(12,2) NOT NULL DEFAULT 0,
  total           numeric(12,2) NOT NULL DEFAULT 0,
  paid_amount     numeric(12,2) NOT NULL DEFAULT 0,
  change_amount   numeric(12,2) NOT NULL DEFAULT 0,
  payments        jsonb NOT NULL DEFAULT '[]'::jsonb,
  payment_method  text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','wallet','instapay','card','credit')),
  status          text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','suspended','voided')),
  idempotency_key text UNIQUE,
  return_of       uuid REFERENCES public.sales(id),
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

-- ---------------------------------------------------------------------------
-- 8. أصناف الفاتورة (sale_items) — لقطة كاملة وقت البيع
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sale_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id       uuid NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES public.products(id),
  product_name  text NOT NULL,
  unit          text NOT NULL,
  unit_price    numeric(12,2) NOT NULL,
  unit_cost     numeric(12,2) NOT NULL DEFAULT 0,
  quantity      numeric(12,3) NOT NULL CHECK (quantity > 0),
  amount        numeric(12,2) NOT NULL,
  discount      numeric(12,2) NOT NULL DEFAULT 0,
  returned_qty  numeric(12,3) NOT NULL DEFAULT 0,
  amount_mode   boolean NOT NULL DEFAULT false,    -- true = بيع بالمبلغ (الكمية محسوبة)
  barcode        text
);

-- ---------------------------------------------------------------------------
-- 9. المشتريات (purchases)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.purchases_invoice_seq START 501 INCREMENT 1;

CREATE TABLE IF NOT EXISTS public.purchases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no      bigint NOT NULL UNIQUE DEFAULT nextval('public.purchases_invoice_seq'),
  supplier_id     uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  seller_id       uuid NOT NULL REFERENCES auth.users(id),
  total           numeric(12,2) NOT NULL DEFAULT 0,
  paid_amount     numeric(12,2) NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'received' CHECK (status IN ('received','paid','partial')),
  received_at     timestamptz NOT NULL DEFAULT now(),
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

-- ---------------------------------------------------------------------------
-- 10. أصناف المشتريات (purchase_items)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id   uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES public.products(id),
  product_name  text NOT NULL,
  unit          text NOT NULL,
  purchase_unit  text,
  quantity      numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_cost     numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
  amount        numeric(12,2) NOT NULL
);

-- ---------------------------------------------------------------------------
-- 11. دفعات الإنتاج (batches)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES public.products(id),
  batch_no      text NOT NULL,
  produced_at   timestamptz NOT NULL DEFAULT now(),
  expires_at    date,
  quantity      numeric(12,3) NOT NULL CHECK (quantity > 0),
  cost          numeric(12,2) NOT NULL DEFAULT 0,
  storekeeper_id uuid NOT NULL REFERENCES auth.users(id),
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 12. حركات المخزون (stock_movements)
--    type: sale | return | purchase | production | adjustment | waste | count
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES public.products(id),
  type          text NOT NULL CHECK (type IN ('sale','return','purchase','production','adjustment','waste','count')),
  quantity      numeric(12,3) NOT NULL,
  unit          text NOT NULL DEFAULT 'kg',
  reference     text,
  reference_id  uuid,
  batch_id      uuid REFERENCES public.batches(id) ON DELETE SET NULL,
  unit_cost     numeric(12,2) NOT NULL DEFAULT 0,
  note          text,
  created_by    uuid NOT NULL REFERENCES auth.users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 13. المصروفات (expenses)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  category      text NOT NULL DEFAULT 'أخرى',
  note          text NOT NULL,
  shift_id      uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  seller_id     uuid NOT NULL REFERENCES auth.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

-- ---------------------------------------------------------------------------
-- 14. الملف الشخصي (profiles) — دور كل مستخدم
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id            uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role          text NOT NULL DEFAULT 'seller' CHECK (role IN ('owner','seller','storekeeper')),
  full_name     text,
  phone         text,
  login_no      text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- رقم الدخول (بدل البريد) — يُستخدم للدخول إلى النظام
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS login_no text;

-- ---------------------------------------------------------------------------
-- 15. سجل التدقيق (audit_logs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id      uuid NOT NULL REFERENCES auth.users(id),
  actor_name    text,
  action        text NOT NULL,
  entity        text,
  entity_id     uuid,
  details       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 16. triggers عامة: updated_at
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION loma_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_products_updated   BEFORE UPDATE ON public.products   FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();
CREATE TRIGGER trg_suppliers_updated BEFORE UPDATE ON public.suppliers   FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();
CREATE TRIGGER trg_customers_updated BEFORE UPDATE ON public.customers   FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();
CREATE TRIGGER trg_sales_updated     BEFORE UPDATE ON public.sales       FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();
CREATE TRIGGER trg_profiles_updated  BEFORE UPDATE ON public.profiles    FOR EACH ROW EXECUTE FUNCTION loma_set_updated_at();

-- ---------------------------------------------------------------------------
-- 17. Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.suppliers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_units   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipes          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batches          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs       ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.loma_user_role()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

-- ---- profiles ----
DROP POLICY IF EXISTS "profiles_self_read" ON public.profiles;
CREATE POLICY "profiles_self_read" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "profiles_owner_write" ON public.profiles;
CREATE POLICY "profiles_owner_write" ON public.profiles
  FOR ALL USING (
    public.loma_user_role() = 'owner'
  ) WITH CHECK (
    public.loma_user_role() = 'owner'
  );

DROP POLICY IF EXISTS "profiles_self_update" ON public.profiles;
CREATE POLICY "profiles_self_update" ON public.profiles
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- ---- suppliers: المالك فقط ----
DROP POLICY IF EXISTS "suppliers_owner_all" ON public.suppliers;
CREATE POLICY "suppliers_owner_all" ON public.suppliers
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

-- ---- customers: المالك فقط ----
DROP POLICY IF EXISTS "customers_owner_all" ON public.customers;
CREATE POLICY "customers_owner_all" ON public.customers
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

-- ---- products: المالك فقط على الجدول الأصلي (الأسعار والتكلفة) ----
DROP POLICY IF EXISTS "products_owner_all" ON public.products;
CREATE POLICY "products_owner_all" ON public.products
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

-- ---- purchase_units: المالك فقط ----
DROP POLICY IF EXISTS "purchase_units_owner_all" ON public.purchase_units;
CREATE POLICY "purchase_units_owner_all" ON public.purchase_units
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

-- ---- recipes ----
DROP POLICY IF EXISTS "recipes_owner_all" ON public.recipes;
CREATE POLICY "recipes_owner_all" ON public.recipes
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "recipes_storekeeper_read" ON public.recipes;
CREATE POLICY "recipes_storekeeper_read" ON public.recipes
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'storekeeper'
  );

-- ---- shifts ----
DROP POLICY IF EXISTS "shifts_owner_all" ON public.shifts;
CREATE POLICY "shifts_owner_all" ON public.shifts
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "shifts_seller_own" ON public.shifts;
CREATE POLICY "shifts_seller_own" ON public.shifts
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND seller_id = auth.uid()
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND seller_id = auth.uid()
  );

-- ---- sales ----
DROP POLICY IF EXISTS "sales_owner_all" ON public.sales;
CREATE POLICY "sales_owner_all" ON public.sales
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "sales_seller_own" ON public.sales;
CREATE POLICY "sales_seller_own" ON public.sales
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND seller_id = auth.uid()
  );
-- ملاحظة: لا توجد سياسة INSERT/UPDATE/DELETE للبائع على sales
-- (البيع والمرتجع يمران عبر RPCs محققة داخلياً، والتعديلات الحساسة للمالك)

-- ---- sale_items ----
DROP POLICY IF EXISTS "sale_items_owner_all" ON public.sale_items;
CREATE POLICY "sale_items_owner_all" ON public.sale_items
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "sale_items_seller_own" ON public.sale_items;
CREATE POLICY "sale_items_seller_own" ON public.sale_items
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND sale_id IN (SELECT id FROM public.sales WHERE seller_id = auth.uid())
  );

-- ---- purchases ----
DROP POLICY IF EXISTS "purchases_owner_all" ON public.purchases;
CREATE POLICY "purchases_owner_all" ON public.purchases
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "purchases_seller_today" ON public.purchases;
CREATE POLICY "purchases_seller_today" ON public.purchases
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND received_at >= date_trunc('day', now())::timestamptz
  );

-- ---- purchase_items ----
DROP POLICY IF EXISTS "purchase_items_owner_all" ON public.purchase_items;
CREATE POLICY "purchase_items_owner_all" ON public.purchase_items
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "purchase_items_seller_today" ON public.purchase_items;
CREATE POLICY "purchase_items_seller_today" ON public.purchase_items
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND purchase_id IN (
      SELECT id FROM public.purchases
      WHERE received_at >= date_trunc('day', now())::timestamptz
    )
  );

-- ---- batches ----
DROP POLICY IF EXISTS "batches_owner_all" ON public.batches;
CREATE POLICY "batches_owner_all" ON public.batches
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "batches_storekeeper_all" ON public.batches;
CREATE POLICY "batches_storekeeper_all" ON public.batches
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'storekeeper'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'storekeeper'
  );

-- ---- stock_movements ----
DROP POLICY IF EXISTS "movements_owner_all" ON public.stock_movements;
CREATE POLICY "movements_owner_all" ON public.stock_movements
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "movements_storekeeper_all" ON public.stock_movements;
CREATE POLICY "movements_storekeeper_all" ON public.stock_movements
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'storekeeper'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'storekeeper'
  );

-- ---- expenses ----
DROP POLICY IF EXISTS "expenses_owner_all" ON public.expenses;
CREATE POLICY "expenses_owner_all" ON public.expenses
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "expenses_seller_own" ON public.expenses;
CREATE POLICY "expenses_seller_own" ON public.expenses
  FOR ALL USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND seller_id = auth.uid()
  ) WITH CHECK (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'seller'
    AND seller_id = auth.uid()
  );

-- ---- audit_logs ----
DROP POLICY IF EXISTS "audit_owner_read" ON public.audit_logs;
CREATE POLICY "audit_owner_read" ON public.audit_logs
  FOR SELECT USING (
    (SELECT role FROM public.profiles p WHERE p.id = auth.uid()) = 'owner'
  );

DROP POLICY IF EXISTS "audit_service_insert" ON public.audit_logs;
CREATE POLICY "audit_service_insert" ON public.audit_logs
  FOR INSERT WITH CHECK (auth.role() = 'service_role');

-- ============================================================================
-- 18. دوال RPC لعرض المنتجات حسب الدور (بديل الـ views — السياسات لا تعمل
--     على الـ views في PostgreSQL، فالدوال المحققة داخلياً أكثر أماناً)
--    البائع يرى سعر البيع فقط (بدون تكلفة) — عبر rpc_pos_products
--    أمين المخزن يرى المخزون فقط (بدون أي أسعار) — عبر rpc_inventory_products
-- ============================================================================

-- شاشة الكاشير: الاسم، الوحدة، سعر البيع، المخزون، الصورة، الباركود
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric, min_order numeric, image_url text, barcode text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
  -- مرجع الأعمدة مؤهَّل بـ pr حتى لا يتعارض مع عمود id في RETURNS TABLE
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('seller','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.name, p.unit, p.price_sell, p.stock, p.min_order, p.image_url, p.barcode
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
    ORDER BY p.name;
END;
$$;

-- أمين المخزن: كل شيء إلا الأسعار والمال (المخزون، حد الطلب، الصورة، الوصف)
CREATE OR REPLACE FUNCTION public.rpc_inventory_products()
RETURNS TABLE (id uuid, name text, unit text, stock numeric, min_order numeric, image_url text, description text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
  -- مرجع الأعمدة مؤهَّل بـ pr حتى لا يتعارض مع عمود id في RETURNS TABLE
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('storekeeper','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.name, p.unit, p.stock, p.min_order, p.image_url, p.description
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
    ORDER BY p.name;
END;
$$;

-- ============================================================================
-- 19. RPCs — المعاملات الذرية
-- ============================================================================

-- ----------------------------------------------------------------------
-- RPC 1: تسجيل بيع (ذرّي): فاتورة + أصناف + خصم مخزون + حركة
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_sale(
  p_idempotency_key text,
  p_seller_id uuid,
  p_shift_id uuid DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_is_credit boolean DEFAULT false,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_discount numeric DEFAULT 0,
  p_paid_amount numeric DEFAULT 0,
  p_payments jsonb DEFAULT '[]'::jsonb,
  p_payment_method text DEFAULT 'cash',
  p_note text DEFAULT NULL
) RETURNS TABLE (sale_id uuid, invoice_no bigint, total numeric, idempotent boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_qty numeric;
  v_price numeric;
  v_amount numeric;
  v_subtotal numeric := 0;
  v_total numeric;
  v_paid numeric;
  v_change numeric;
  v_sale_id uuid;
  v_invoice_no bigint;
  v_seller_role text;
BEGIN
  -- فحص الدور على السيرفر (إضافة لحماية RLS)
  SELECT role INTO v_seller_role FROM public.profiles WHERE id = p_seller_id;
  IF v_seller_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح: هذا الحساب ليس بائعاً' USING ERRCODE = '42501';
  END IF;

  -- منع الفاتورة المكررة: إذا وُجد المفتاح، أعد الفاتورة الموجودة
  SELECT s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total
  FROM public.sales s
  WHERE s.idempotency_key = p_idempotency_key AND s.deleted_at IS NULL;
  IF FOUND THEN
    RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, true;
    RETURN;
  END IF;

  -- حساب الأصناف والتحقق من المخزون
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid AND deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023';
    END IF;

    v_qty   := loma_round_weight((v_item->>'quantity')::numeric);
    v_price := (v_item->>'unit_price')::numeric;
    IF v_qty <= 0 OR v_price <= 0 THEN
      RAISE EXCEPTION 'كمية أو سعر غير صالح' USING ERRCODE = '22023';
    END IF;

    -- منع بيع صنف رصيده صفر / رصيد غير كافي
    IF v_product.stock < v_qty THEN
      RAISE EXCEPTION 'الرصيد غير كافي للصنف % (المتاح: %)', v_product.name, v_product.stock
        USING ERRCODE = '22023';
    END IF;

    -- البيع بالمبلغ: الكمية محسوبة مسبقاً (إلى أقرب جرام)، والقيمة هي المبلغ المطلوب بالضبط
    IF (v_item->>'amount_mode')::boolean THEN
      v_amount := loma_round_money((v_item->>'amount')::numeric);
    ELSE
      v_amount := loma_round_money(v_qty * v_price);
    END IF;
    v_subtotal := v_subtotal + v_amount;
  END LOOP;

  v_total := loma_round_money(GREATEST(v_subtotal - loma_round_money(p_discount), 0));
  v_paid   := loma_round_money(GREATEST(COALESCE(p_paid_amount, 0), 0));
  v_change := loma_round_money(GREATEST(v_paid - v_total, 0));

  BEGIN
    INSERT INTO public.sales AS s (
      idempotency_key, seller_id, shift_id, customer_id, customer_name, customer_phone,
      is_credit, subtotal, discount, total, paid_amount, change_amount,
      payment_method, payments, note, status
    ) VALUES (
      p_idempotency_key, p_seller_id, p_shift_id, p_customer_id, p_customer_name, p_customer_phone,
      p_is_credit, v_subtotal, loma_round_money(p_discount), v_total, v_paid, v_change,
      p_payment_method, p_payments, p_note, 'completed'
    ) RETURNING s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total;
  EXCEPTION WHEN unique_violation THEN
    -- حالة الضغط المزدوج المتزامن: أعيد الفاتورة التي دخلت بالفعل
    SELECT s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total
    FROM public.sales s WHERE s.idempotency_key = p_idempotency_key;
    RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, true;
    RETURN;
  END;

  -- أصناف الفاتورة (لقطة كاملة) + خصم المخزون + حركات
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid;
    v_qty   := loma_round_weight((v_item->>'quantity')::numeric);
    v_price := (v_item->>'unit_price')::numeric;
    IF (v_item->>'amount_mode')::boolean THEN
      v_amount := loma_round_money((v_item->>'amount')::numeric);
    ELSE
      v_amount := loma_round_money(v_qty * v_price);
    END IF;

    INSERT INTO public.sale_items (
      sale_id, product_id, product_name, unit, unit_price, unit_cost,
      quantity, amount, discount, amount_mode, barcode
    ) VALUES (
      v_sale_id, v_product.id, v_product.name, v_product.unit, v_price, v_product.price_cost,
      v_qty, v_amount, 0, (v_item->>'amount_mode')::boolean, v_product.barcode
    );

    UPDATE public.products
    SET stock = stock - v_qty
    WHERE id = v_product.id;

    INSERT INTO public.stock_movements (
      product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
    ) VALUES (
      v_product.id, 'sale', -v_qty, v_product.unit, 'فاتورة ' || v_invoice_no, v_sale_id,
      v_product.price_cost, NULL, p_seller_id
    );
  END LOOP;

  -- بيع آجل: يزيد رصيد العميل المستحق
  IF p_is_credit AND p_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = balance + v_total, updated_at = now()
    WHERE id = p_customer_id;
  END IF;

  RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, false;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 2: مرتجع (ذرّي) — يزيد المخزون، بحد أقصى الكمية المباعة
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_return(
  p_sale_id uuid,
  p_seller_id uuid,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_paid_amount numeric DEFAULT 0,
  p_payment_method text DEFAULT 'cash',
  p_note text DEFAULT NULL
) RETURNS TABLE (return_id uuid, invoice_no bigint, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_sale public.sales%ROWTYPE;
  v_orig public.sale_items%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_qty numeric;
  v_amount numeric;
  v_total numeric := 0;
  v_paid numeric;
  v_return_id uuid;
  v_invoice_no bigint;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_sale FROM public.sales
  WHERE id = p_sale_id AND type = 'sale' AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة الأصلية غير موجودة' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := loma_round_weight((v_item->>'quantity')::numeric);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'كمية المرتجع يجب أن تكون أكبر من صفر' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_orig FROM public.sale_items
    WHERE sale_id = p_sale_id AND product_id = (v_item->>'product_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود في الفاتورة الأصلية' USING ERRCODE = '22023';
    END IF;
    IF v_orig.returned_qty + v_qty > v_orig.quantity THEN
      RAISE EXCEPTION 'كمية المرتجع تتجاوز الكمية المباعة لهذا الصنف' USING ERRCODE = '22023';
    END IF;

    v_amount := loma_round_money(v_qty * v_orig.unit_price);
    v_total := v_total + v_amount;
  END LOOP;

  IF v_total <= 0 THEN
    RAISE EXCEPTION 'لا يوجد محتوى للمرتجع' USING ERRCODE = '22023';
  END IF;

  v_paid := loma_round_money(GREATEST(COALESCE(p_paid_amount, 0), 0));

  INSERT INTO public.sales AS s (
    type, seller_id, shift_id, customer_id, customer_name, customer_phone,
    is_credit, subtotal, discount, total, paid_amount, change_amount,
    payment_method, payments, note, status, return_of
  ) VALUES (
    'return', p_seller_id, v_sale.shift_id, v_sale.customer_id, v_sale.customer_name, v_sale.customer_phone,
    false, v_total, 0, -v_total, v_paid, 0,
    p_payment_method, p_items, p_note, 'completed', v_sale.id
  ) RETURNING s.id, s.invoice_no INTO v_return_id, v_invoice_no;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_orig FROM public.sale_items
    WHERE sale_id = p_sale_id AND product_id = (v_item->>'product_id')::uuid;
    v_qty := loma_round_weight((v_item->>'quantity')::numeric);

    UPDATE public.sale_items SET returned_qty = returned_qty + v_qty WHERE id = v_orig.id;

    SELECT * INTO v_product FROM public.products WHERE id = v_orig.product_id;
    UPDATE public.products SET stock = stock + v_qty WHERE id = v_product.id;

    INSERT INTO public.stock_movements (
      product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
    ) VALUES (
      v_product.id, 'return', v_qty, v_orig.unit, 'مرتجع فاتورة ' || v_sale.invoice_no, v_return_id,
      v_orig.unit_cost, p_note, p_seller_id
    );
  END LOOP;

  -- إلغاء جزء من رصيد العميل المستحق في المرتجع الآجل
  IF v_sale.is_credit AND v_sale.customer_id IS NOT NULL AND p_payment_method = 'credit' THEN
    UPDATE public.customers
    SET balance = GREATEST(balance - v_total, 0), updated_at = now()
    WHERE id = v_sale.customer_id;
  END IF;

  RETURN QUERY SELECT v_return_id, v_invoice_no, v_total;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 3: شراء (ذرّي) — إضافة للمخزون + متوسط تكلفة متحرك
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_purchase(
  p_supplier_id uuid,
  p_seller_id uuid,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_paid_amount numeric DEFAULT 0,
  p_note text DEFAULT NULL
) RETURNS TABLE (purchase_id uuid, invoice_no bigint, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_qty numeric;
  v_cost numeric;
  v_amount numeric;
  v_total numeric := 0;
  v_purchase_id uuid;
  v_invoice_no bigint;
  v_role text;
  v_old_stock numeric;
  v_old_cost numeric;
  v_new_cost numeric;
  v_factor numeric := 1;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح: المشتريات للمالك فقط' USING ERRCODE = '42501';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid AND deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023';
    END IF;
    -- تحويل وحدة الشراء: «جوال = ٢٥ كجم» يصبح ٥٠ كجم عند إدخال رقمين
    v_factor := 1;
    IF v_item->>'purchase_unit' IS NOT NULL THEN
      SELECT ratio INTO v_factor FROM public.purchase_units
      WHERE name = v_item->>'purchase_unit';
    END IF;
    v_qty  := loma_round_weight((v_item->>'quantity')::numeric) * v_factor;
    v_cost := (v_item->>'unit_cost')::numeric;
    IF v_qty <= 0 OR v_cost < 0 THEN
      RAISE EXCEPTION 'كميات وأسعار غير صالحة' USING ERRCODE = '22023';
    END IF;
    v_amount := loma_round_money(v_qty * v_cost);
    v_total := v_total + v_amount;
  END LOOP;

  INSERT INTO public.purchases AS p (supplier_id, seller_id, total, paid_amount, note)
  VALUES (p_supplier_id, p_seller_id, v_total, loma_round_money(p_paid_amount), p_note)
  RETURNING p.id, p.invoice_no INTO v_purchase_id, v_invoice_no;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid;
    v_factor := 1;
    IF v_item->>'purchase_unit' IS NOT NULL THEN
      SELECT ratio INTO v_factor FROM public.purchase_units
      WHERE name = v_item->>'purchase_unit';
    END IF;
    v_qty  := loma_round_weight((v_item->>'quantity')::numeric) * v_factor;
    v_cost := (v_item->>'unit_cost')::numeric;
    v_amount := loma_round_money(v_qty * v_cost);

    INSERT INTO public.purchase_items (
      purchase_id, product_id, product_name, unit, purchase_unit,
      quantity, unit_cost, amount
    ) VALUES (
      v_purchase_id, v_product.id, v_product.name, v_product.unit,
      v_item->>'purchase_unit', v_qty, v_cost, v_amount
    );

    -- متوسط تكلفة متحرك
    v_old_stock := v_product.stock;
    v_old_cost  := v_product.avg_cost;
    IF v_old_stock + v_qty > 0 THEN
      v_new_cost := loma_round_money(
        (v_old_stock * v_old_cost + v_qty * v_cost) / (v_old_stock + v_qty)
      );
    ELSE
      v_new_cost := v_cost;
    END IF;

    UPDATE public.products
    SET stock = stock + v_qty,
        avg_cost = v_new_cost,
        price_cost = v_new_cost
    WHERE id = v_product.id;

    INSERT INTO public.stock_movements (
      product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
    ) VALUES (
      v_product.id, 'purchase', v_qty, v_product.unit, 'شراء ' || v_invoice_no, v_purchase_id,
      v_cost, p_note, p_seller_id
    );
  END LOOP;

  RETURN QUERY SELECT v_purchase_id, v_invoice_no, v_total;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 4: تشغيلة إنتاج (ذرّي) — تخصم المكونات وتضيف المنتج النهائي
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_batch(
  p_product_id uuid,
  p_storekeeper_id uuid,
  p_batch_no text,
  p_quantity numeric,
  p_produced_at timestamptz DEFAULT now(),
  p_expires_at date DEFAULT NULL,
  p_cost numeric DEFAULT 0,
  p_note text DEFAULT NULL
) RETURNS TABLE (batch_id uuid, batch_no text, quantity numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec public.recipes%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_comp public.products%ROWTYPE;
  v_batch_id uuid;
  v_role text;
  v_needed numeric;
  v_actual numeric;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_storekeeper_id;
  IF v_role NOT IN ('owner', 'storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح: الإنتاج لأمين المخزن أو المالك فقط' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المنتج غير موجود' USING ERRCODE = '22023';
  END IF;

  IF p_quantity <= 0 THEN
    RAISE EXCEPTION 'كمية الإنتاج يجب أن تكون أكبر من صفر' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.batches AS b (product_id, batch_no, produced_at, expires_at, quantity, cost, storekeeper_id, note)
  VALUES (p_product_id, p_batch_no, p_produced_at, p_expires_at, p_quantity,
          loma_round_money(p_cost), p_storekeeper_id, p_note)
  RETURNING b.id, b.batch_no, b.quantity INTO v_batch_id;

  -- خصم المكونات من الوصفات (المكون الذي هو صنف معروف في الكتالوج يُخصم منه)
  FOR v_rec IN SELECT * FROM public.recipes WHERE product_id = p_product_id LOOP
    v_needed := v_rec.quantity * p_quantity;
    SELECT * INTO v_comp FROM public.products
    WHERE name = v_rec.component_name AND deleted_at IS NULL;
    IF FOUND THEN
      v_actual := GREATEST(v_comp.stock - v_needed, 0);
      UPDATE public.products SET stock = v_actual WHERE id = v_comp.id;
      INSERT INTO public.stock_movements (
        product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
      ) VALUES (
        v_comp.id, 'production', -(v_comp.stock - v_actual), v_comp.unit,
        'تشغيلة ' || p_batch_no, v_batch_id, v_comp.avg_cost, p_note, p_storekeeper_id
      );
    END IF;
  END LOOP;

  -- إضافة المنتج النهائي للمخزون + حركة
  UPDATE public.products
  SET stock = stock + p_quantity
  WHERE id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
  ) VALUES (
    p_product_id, 'production', p_quantity, v_product.unit,
    'تشغيلة ' || p_batch_no, v_batch_id, loma_round_money(p_cost), p_note, p_storekeeper_id
  );

  RETURN QUERY SELECT v_batch_id, p_batch_no, p_quantity;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 5: حركة مخزون يدوية (تسوية / هالك)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_adjust_stock(
  p_product_id uuid,
  p_actor_id uuid,
  p_quantity numeric,
  p_type text DEFAULT 'adjustment',
  p_note text DEFAULT NULL
) RETURNS TABLE (movement_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_product public.products%ROWTYPE;
  v_movement_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role NOT IN ('owner', 'storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023';
  END IF;

  IF p_quantity = 0 THEN
    RAISE EXCEPTION 'الكمية لا يمكن أن تكون صفراً' USING ERRCODE = '22023';
  END IF;

  UPDATE public.products
  SET stock = GREATEST(stock + p_quantity, 0)
  WHERE id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
  ) VALUES (
    p_product_id, p_type, p_quantity, v_product.unit,
    'تسوية مخزون', NULL, v_product.avg_cost, p_note, p_actor_id
  ) RETURNING id INTO v_movement_id;

  RETURN QUERY SELECT v_movement_id;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 6: جرد — تسوية حسب الفرق مع سبب
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_count_stock(
  p_product_id uuid,
  p_actor_id uuid,
  p_actual_qty numeric,
  p_note text DEFAULT NULL
) RETURNS TABLE (movement_id uuid, difference numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_product public.products%ROWTYPE;
  v_diff numeric;
  v_movement_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role NOT IN ('owner', 'storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023';
  END IF;

  IF p_actual_qty < 0 THEN
    RAISE EXCEPTION 'الكمية الفعلية لا يمكن أن تكون سالبة' USING ERRCODE = '22023';
  END IF;

  v_diff := loma_round_weight(p_actual_qty - v_product.stock);

  UPDATE public.products
  SET stock = p_actual_qty
  WHERE id = p_product_id;

  INSERT INTO public.stock_movements (
    product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
  ) VALUES (
    p_product_id, 'count', v_diff, v_product.unit,
    'جرد', NULL, v_product.avg_cost, p_note, p_actor_id
  ) RETURNING id INTO v_movement_id;

  RETURN QUERY SELECT v_movement_id, v_diff;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 7: تسجيل مصروف من درج الكاشير
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_expense(
  p_amount numeric,
  p_category text,
  p_note text,
  p_seller_id uuid,
  p_shift_id uuid DEFAULT NULL
) RETURNS TABLE (expense_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_expense_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF p_amount <= 0 OR length(coalesce(p_note,'')) = 0 THEN
    RAISE EXCEPTION 'المصروف غير صالح' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.expenses (amount, category, note, shift_id, seller_id)
  VALUES (loma_round_money(p_amount), coalesce(p_category,'أخرى'), p_note, p_shift_id, p_seller_id)
  RETURNING id INTO v_expense_id;

  RETURN QUERY SELECT v_expense_id;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 8: فتح / تقفيل وردية
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_seller_id uuid,
  p_opening_cash numeric DEFAULT 0
) RETURNS TABLE (shift_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_shift_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.shifts
             WHERE seller_id = p_seller_id AND status = 'open') THEN
    RAISE EXCEPTION 'لديك وردية مفتوحة بالفعل' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.shifts (seller_id, opening_cash, status)
  VALUES (p_seller_id, loma_round_money(p_opening_cash), 'open')
  RETURNING id INTO v_shift_id;

  RETURN QUERY SELECT v_shift_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_close_shift(
  p_shift_id uuid,
  p_seller_id uuid,
  p_closing_cash numeric,
  p_note text DEFAULT NULL
) RETURNS TABLE (expected_cash numeric, difference numeric, shift_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_expected numeric;
  v_diff numeric;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.shifts
                 WHERE id = p_shift_id AND status = 'open') THEN
    RAISE EXCEPTION 'لا توجد وردية مفتوحة بهذا الرقم' USING ERRCODE = '22023';
  END IF;

  -- المتوقع = نقدية الفتح + مبيعات الكاش - مرتجعات - مصروفات
  SELECT loma_round_money(
    s.opening_cash
    + COALESCE((SELECT SUM(x.total) FROM public.sales x
                WHERE x.shift_id = p_shift_id AND x.type = 'sale' AND x.payment_method = 'cash'), 0)
    - COALESCE((SELECT SUM(x.total) FROM public.sales x
                WHERE x.shift_id = p_shift_id AND x.type = 'return'), 0)
    - COALESCE((SELECT SUM(e.amount) FROM public.expenses e
                WHERE e.shift_id = p_shift_id), 0)
  ) INTO v_expected
  FROM public.shifts s
  WHERE s.id = p_shift_id;

  v_diff := loma_round_money(COALESCE(p_closing_cash, 0) - v_expected);

  UPDATE public.shifts
  SET status = 'closed', closed_at = now(),
      closing_cash = loma_round_money(COALESCE(p_closing_cash, 0)),
      expected_cash = v_expected, difference = v_diff, notes = p_note
  WHERE id = p_shift_id;

  RETURN QUERY SELECT v_expected, v_diff, p_shift_id;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 9: قراءة فاتورة للإيصال (بتفويض بالدور)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_sale_for_receipt(p_sale_id uuid)
RETURNS TABLE (sale jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_row jsonb;
BEGIN
  -- مرجع الأعمدة مؤهَّل بـ pr حتى لا يتعارض مع عمود id في RETURNS TABLE
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'sale', row_to_json(s),
    'items', (SELECT jsonb_agg(row_to_json(si))
              FROM public.sale_items si WHERE si.sale_id = s.id)
  )
  INTO v_row
  FROM public.sales s
  WHERE s.id = p_sale_id AND deleted_at IS NULL
    AND (v_role = 'owner' OR s.seller_id = auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة غير موجودة أو غير مصرّح بها' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY SELECT v_row;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 10: إحصائيات لوحة تحكم «النهارده»
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_dashboard_today(p_date date DEFAULT NULL)
RETURNS TABLE (
  day date, total_sales numeric, profit numeric, invoice_count bigint,
  avg_invoice numeric, top_items jsonb, alerts jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_date date := COALESCE(p_date, (now() AT TIME ZONE 'Africa/Cairo')::date);
  v_total numeric;
  v_cost numeric;
  v_count bigint;
  v_top jsonb;
  v_alerts jsonb;
BEGIN
  SELECT loma_round_money(COALESCE(SUM(s.total), 0)),
         loma_round_money(COALESCE(SUM(si.quantity * si.unit_cost), 0)),
         COUNT(*)
  INTO v_total, v_cost, v_count
  FROM public.sales s
  LEFT JOIN public.sale_items si ON si.sale_id = s.id
  WHERE s.type = 'sale' AND s.deleted_at IS NULL
    AND (s.created_at AT TIME ZONE 'Africa/Cairo')::date = v_date;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'product_name', x.product_name,
      'quantity', x.quantity,
      'amount', x.amount
    ) ORDER BY x.amount DESC
  ), '[]'::jsonb)
  INTO v_top
  FROM (
    SELECT si.product_name, SUM(si.quantity) AS quantity, SUM(si.amount) AS amount
    FROM public.sales s
    JOIN public.sale_items si ON si.sale_id = s.id
    WHERE s.type = 'sale' AND s.deleted_at IS NULL
      AND (s.created_at AT TIME ZONE 'Africa/Cairo')::date = v_date
    GROUP BY si.product_name
    ORDER BY SUM(si.amount) DESC
    LIMIT 5
  ) x;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'product_name', p.name, 'stock', p.stock, 'min_order', p.min_order
  ) ORDER BY p.stock ASC), '[]'::jsonb)
  INTO v_alerts
  FROM public.products p
  WHERE p.deleted_at IS NULL AND NOT p.archived
    AND p.stock <= p.min_order
  LIMIT 10;

  RETURN QUERY SELECT v_date, v_total, loma_round_money(GREATEST(v_total - v_cost, 0)),
         v_count,
         CASE WHEN v_count > 0 THEN loma_round_money(v_total / v_count) ELSE 0 END,
         v_top, v_alerts;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 11: حالة المخزون الثلاثية
--   أخضر = متوفر | أصفر = تحت حد الطلب | أحمر = متوسط البيع اليومي > الرصيد
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_inventory_status(p_actor_id uuid DEFAULT auth.uid())
RETURNS TABLE (
  product_id uuid, name text, unit text, stock numeric, min_order numeric,
  image_url text, daily_avg numeric, status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec record;
  v_avg numeric;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role NOT IN ('storekeeper','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  FOR v_rec IN
    SELECT p.id, p.name, p.unit, p.stock, p.min_order, p.image_url
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
    ORDER BY p.name
  LOOP
    -- متوسط البيع اليومي من آخر 30 يوماً
    SELECT COALESCE(SUM(si.quantity) / 30, 0)
    INTO v_avg
    FROM public.sales s
    JOIN public.sale_items si ON si.sale_id = s.id
    WHERE s.type = 'sale' AND s.deleted_at IS NULL
      AND s.created_at >= now() - interval '30 days'
      AND si.product_id = v_rec.id;

    IF v_rec.stock <= 0 THEN
      RETURN QUERY SELECT v_rec.id, v_rec.name, v_rec.unit, v_rec.stock, v_rec.min_order,
                    v_rec.image_url, loma_round_weight(v_avg), 'red';
    ELSIF v_avg > v_rec.stock THEN
      RETURN QUERY SELECT v_rec.id, v_rec.name, v_rec.unit, v_rec.stock, v_rec.min_order,
                    v_rec.image_url, loma_round_weight(v_avg), 'red';
    ELSIF v_rec.stock <= v_rec.min_order THEN
      RETURN QUERY SELECT v_rec.id, v_rec.name, v_rec.unit, v_rec.stock, v_rec.min_order,
                    v_rec.image_url, loma_round_weight(v_avg), 'yellow';
    ELSE
      RETURN QUERY SELECT v_rec.id, v_rec.name, v_rec.unit, v_rec.stock, v_rec.min_order,
                    v_rec.image_url, loma_round_weight(v_avg), 'green';
    END IF;
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 12: كتابة سجل التدقيق
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_audit(
  p_actor_id uuid, p_actor_name text, p_action text, p_entity text,
  p_entity_id uuid, p_details jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (log_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (p_actor_id, p_actor_name, p_action, p_entity, p_entity_id, p_details)
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 13: اقتراح نواقص (مبنية على الأصناف تحت حد الطلب)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reorder_suggestions()
RETURNS TABLE (product_id uuid, name text, unit text, stock numeric, min_order numeric, suggested numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
    SELECT p.id, p.name, p.unit, p.stock, p.min_order,
           loma_round_weight(GREATEST(p.min_order * 2 - p.stock, p.min_order - p.stock))
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
      AND p.stock <= p.min_order
    ORDER BY (p.min_order - p.stock) DESC;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 14: كشف حساب مورد
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_supplier_statement(p_supplier_id uuid)
RETURNS TABLE (
  total_purchases numeric, total_paid numeric, balance numeric, purchase_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total numeric;
  v_paid numeric;
  v_count bigint;
BEGIN
  SELECT loma_round_money(COALESCE(SUM(total), 0)),
         loma_round_money(COALESCE(SUM(paid_amount), 0)),
         COUNT(*)
  INTO v_total, v_paid, v_count
  FROM public.purchases
  WHERE supplier_id = p_supplier_id AND deleted_at IS NULL;

  RETURN QUERY SELECT v_total, v_paid, loma_round_money(GREATEST(v_total - v_paid, 0)), v_count;
END;
$$;

-- ----------------------------------------------------------------------
-- RPC 15: تحويل رقم الدخول إلى البريد الداخلي (للدخول بالعدد)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_login_resolve(p_login_no text)
RETURNS TABLE (email text, user_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT u.email, u.id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.login_no = p_login_no AND p.active = true;
$$;

-- ============================================================================
-- إتمام: منح صلاحيات تنفيذ الـ RPCs
-- ============================================================================
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- ============================================================================
-- تحقّق نهائي: أي دالة RETURNS TABLE فيها عمود اسمه id يجب أن تؤهّل كل إشارة
-- إلى عمود id في جسمها (وإلا يفشل الاستدعاء بخطأ 42702 ambiguous column).
--   كانت rpc_pos_products (شاشة الكاشير) وrpc_inventory_products (المخزون)
--   تفشل لهذا السبب فتظهر الشاشة بلا أي أصناف.
-- ============================================================================
DO $$
DECLARE
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND 'id' = ANY (p.proargnames)
      AND pg_get_functiondef(p.oid) ~* '(?<![\w.])id\s*=\s*auth\.uid\(\)'
  LOOP
    RAISE EXCEPTION 'دالة % فيها تعارض على عمود id — أهّل الأعمدة', v_rec.sig;
  END LOOP;
END;
$$;
