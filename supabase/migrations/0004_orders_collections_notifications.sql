-- ============================================================================
-- 0004: الطلبيات + التحصيل + إشعارات المالك
-- ============================================================================

-- 1) الطلبيات (طلبات العملاء)
CREATE SEQUENCE IF NOT EXISTS public.orders_no_seq;
CREATE TABLE IF NOT EXISTS public.orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no      text NOT NULL UNIQUE DEFAULT ('ORD-' || to_char(now(), 'YYMMDD') || '-' || lpad(nextval('public.orders_no_seq')::text, 3, '0')),
  customer_id   uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  phone         text,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ready','done','cancelled')),
  total         numeric(12,2) NOT NULL DEFAULT 0,
  note          text,
  created_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id   uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  quantity     numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price   numeric(12,2) NOT NULL DEFAULT 0,
  amount       numeric(12,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS orders_created_at_idx ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON public.order_items (order_id);

-- 2) فواتير التحصيل (سداد)
CREATE SEQUENCE IF NOT EXISTS public.collections_no_seq;
CREATE TABLE IF NOT EXISTS public.collections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_no text NOT NULL UNIQUE DEFAULT ('COL-' || to_char(now(), 'YYMMDD') || '-' || lpad(nextval('public.collections_no_seq')::text, 3, '0')),
  customer_id   uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  method        text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','wallet','instapay','card','credit')),
  note          text,
  created_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collections_created_at_idx ON public.collections (created_at DESC);

-- 3) الإشعارات (المالك فقط)
CREATE TABLE IF NOT EXISTS public.notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('invoice','collection','supply','order')),
  title      text NOT NULL,
  body       text,
  amount     numeric(12,2),
  ref_table  text,
  ref_id     uuid,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_created_at_idx ON public.notifications (created_at DESC);

-- 4) RLS
ALTER TABLE public.orders        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "orders_read" ON public.orders;
CREATE POLICY "orders_read" ON public.orders FOR SELECT USING (public.loma_user_role() IN ('owner','seller'));
DROP POLICY IF EXISTS "orders_write" ON public.orders;
CREATE POLICY "orders_write" ON public.orders FOR ALL USING (public.loma_user_role() IN ('owner','seller')) WITH CHECK (public.loma_user_role() IN ('owner','seller'));

DROP POLICY IF EXISTS "order_items_read" ON public.order_items;
CREATE POLICY "order_items_read" ON public.order_items FOR SELECT USING (public.loma_user_role() IN ('owner','seller'));
DROP POLICY IF EXISTS "order_items_write" ON public.order_items;
CREATE POLICY "order_items_write" ON public.order_items FOR ALL USING (public.loma_user_role() IN ('owner','seller')) WITH CHECK (public.loma_user_role() IN ('owner','seller'));

DROP POLICY IF EXISTS "collections_read" ON public.collections;
CREATE POLICY "collections_read" ON public.collections FOR SELECT USING (public.loma_user_role() IN ('owner','seller'));
DROP POLICY IF EXISTS "collections_write" ON public.collections;
CREATE POLICY "collections_write" ON public.collections FOR ALL USING (public.loma_user_role() IN ('owner','seller')) WITH CHECK (public.loma_user_role() IN ('owner','seller'));

DROP POLICY IF EXISTS "notifications_owner_read" ON public.notifications;
CREATE POLICY "notifications_owner_read" ON public.notifications FOR SELECT USING (public.loma_user_role() = 'owner');
DROP POLICY IF EXISTS "notifications_owner_update" ON public.notifications;
CREATE POLICY "notifications_owner_update" ON public.notifications FOR UPDATE USING (public.loma_user_role() = 'owner') WITH CHECK (public.loma_user_role() = 'owner');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders, public.order_items, public.collections TO authenticated;
GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.orders_no_seq TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.collections_no_seq TO authenticated;

-- 5) دالة إنشاء الإشعار (تُستدعى من الـ triggers فقط)
CREATE OR REPLACE FUNCTION public.loma_notify(
  p_kind text, p_title text, p_body text, p_amount numeric, p_ref_table text, p_ref_id uuid
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO public.notifications (kind, title, body, amount, ref_table, ref_id)
  VALUES (p_kind, p_title, p_body, p_amount, p_ref_table, p_ref_id);
$$;

REVOKE ALL ON FUNCTION public.loma_notify(text, text, text, numeric, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loma_notify(text, text, text, numeric, text, uuid) TO service_role;

-- 6) Triggers: بيع/مرتجع، تحصيل، توريد، طلب
CREATE OR REPLACE FUNCTION public.trg_notify_sale() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.type = 'sale' AND NEW.status = 'completed' THEN
    PERFORM public.loma_notify('invoice', 'فاتورة بيع جديدة #' || NEW.invoice_no,
      COALESCE('العميل: ' || NEW.customer_name, 'عميل نقدي'), NEW.total, 'sales', NEW.id);
  ELSIF NEW.type = 'return' AND NEW.status = 'completed' THEN
    PERFORM public.loma_notify('invoice', 'مرتجع جديد #' || NEW.invoice_no,
      COALESCE('العميل: ' || NEW.customer_name, 'عميل نقدي'), NEW.total, 'sales', NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_sale ON public.sales;
CREATE TRIGGER notify_sale AFTER INSERT ON public.sales FOR EACH ROW EXECUTE FUNCTION public.trg_notify_sale();

CREATE OR REPLACE FUNCTION public.trg_notify_collection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.loma_notify('collection', 'تحصيل جديد ' || NEW.collection_no,
    COALESCE('العميل: ' || NEW.customer_name, 'بدون عميل'), NEW.amount, 'collections', NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_collection ON public.collections;
CREATE TRIGGER notify_collection AFTER INSERT ON public.collections FOR EACH ROW EXECUTE FUNCTION public.trg_notify_collection();

CREATE OR REPLACE FUNCTION public.trg_notify_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.loma_notify('supply', 'توريد جديد #' || NEW.invoice_no, NULL, NEW.total, 'purchases', NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_purchase ON public.purchases;
CREATE TRIGGER notify_purchase AFTER INSERT ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.trg_notify_purchase();

CREATE OR REPLACE FUNCTION public.trg_notify_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.loma_notify('order', 'طلب جديد ' || NEW.order_no,
    COALESCE('العميل: ' || NEW.customer_name, 'بدون عميل'), NEW.total, 'orders', NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_order ON public.orders;
CREATE TRIGGER notify_order AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION public.trg_notify_order();
