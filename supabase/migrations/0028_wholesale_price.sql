-- ============================================================================
-- 0028 — سعر الجملة الاختياري (POS)
--
-- الهدف:
--   ١) سعر جملة اختياري لكل منتج، بوحدة بيعه المعتمدة (كجم أو قطعة).
--      NULL = لا يوجد سعر جملة (الافتراضي، ولا تُخترع أي أسعار).
--   ٢) حفظ نوع السعر على سطر الفاتورة (قطاعي / جملة) كـ «لقطة» وقت البيع،
--      بجانب unit_price الفعلي الموجود أصلاً — فلا تؤثر تغييرات السعر
--      اللاحقة في الفواتير القديمة.
--   ٣) تمرير سعر الجملة إلى الكاشير عبر rpc_pos_products فقط (واجهة داخلية
--      محمية)، مع تحقق صارم داخل rpc_create_sale (طبقة الحفظ) وليس في
--      واجهة الكاشير فقط.
--   ٤) عدم تغيير سلوك أسعار القطاعي أو أي فاتورة قديمة.
--
-- متوافق مع البيانات القديمة:
--   - لا يوجد backfill لأسعار الجملة (تبقى NULL حتى تدخلها الإدارة).
--   - الفواتير القديمة تُوسم «retail» — نفس السعر والإجماليات المحفوظة
--     بدون أي تغيير في المبالغ أو حركة المخزون.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ١) عمود سعر الجملة على المنتج (فارغ = غير متاح)
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS price_wholesale numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'products_price_wholesale_check'
       AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_price_wholesale_check
      CHECK (price_wholesale IS NULL OR price_wholesale > 0);
  END IF;
END $$;

COMMENT ON COLUMN public.products.price_wholesale IS
  'سعر الجملة الاختياري لوحدة بيع المنتج (unit). NULL = لا يوجد سعر جملة. لا يغيّر price_sell.';

-- ----------------------------------------------------------------------------
-- ٢) نوع السعر على سطر الفاتورة (لقطة وقت البيع)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS price_type text;

-- البيانات القديمة كانت كلها قطاعي — الوسم لا يغيّر أي مبلغ محفوظ.
UPDATE public.sale_items
   SET price_type = 'retail'
 WHERE price_type IS NULL;

ALTER TABLE public.sale_items
  ALTER COLUMN price_type SET DEFAULT 'retail';

ALTER TABLE public.sale_items
  ALTER COLUMN price_type SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sale_items_price_type_check'
       AND conrelid = 'public.sale_items'::regclass
  ) THEN
    ALTER TABLE public.sale_items
      ADD CONSTRAINT sale_items_price_type_check
      CHECK (price_type IN ('retail', 'wholesale'));
  END IF;
END $$;

COMMENT ON COLUMN public.sale_items.price_type IS
  'نوع السعر وقت البيع: retail = قطاعي، wholesale = جملة. unit_price يظل السعر الفعلي المحفوظ.';

-- ----------------------------------------------------------------------------
-- ٣) الكاشير: إتاحة سعر الجملة للبائع/المالك فقط (واجهة داخلية مصادَق عليها)
--    ملاحظة: الجدول نفسه يبقى مقروءاً للمالك فقط عبر RLS — الأسعار لا تُعرض
--    في أي واجهة عامة، وrpc_public_catalog لا يقرأ هذا العمود.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_pos_products();
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, price_wholesale numeric,
               stock numeric, min_order numeric, image_url text, barcode text,
               quick_picks numeric[], quick_labels text[], category text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text;
BEGIN
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('seller','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.unit, p.price_sell, p.price_wholesale,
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

-- ----------------------------------------------------------------------------
-- ٤) حفظ البيع: تحقق من نوع السعر والوحدة والسعر المعتمد داخل قاعدة البيانات
--
--    - retail: نفس سلوك النظام الحالي تماماً (لا تحقق من السعر — بعض شاشات
--      الفواتير تسمح بسعر مخصص، ولا نغيّر ذلك).
--    - wholesale: لا بد أن يكون للمنتج سعر جملة معتمد، وأن يطابقه unit_price
--      بالقرش، وأن تكون وحدة البيع المرسلة هي وحدة المنتج نفسها.
--    - الوحدة (إن أُرسلت) يجب أن تطابق وحدة المنتج دائماً.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_sale(
  p_idempotency_key text,
  p_seller_id uuid,
  p_shift_id uuid DEFAULT NULL::uuid,
  p_customer_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT NULL::text,
  p_customer_phone text DEFAULT NULL::text,
  p_is_credit boolean DEFAULT false,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_discount numeric DEFAULT 0,
  p_paid_amount numeric DEFAULT 0,
  p_payments jsonb DEFAULT '[]'::jsonb,
  p_payment_method text DEFAULT 'cash'::text,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE (sale_id uuid, invoice_no bigint, total numeric, idempotent boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_item jsonb; v_product public.products%ROWTYPE; v_comp record;
  v_qty numeric; v_price numeric; v_amount numeric; v_subtotal numeric := 0;
  v_total numeric; v_paid numeric; v_change numeric; v_sale_id uuid; v_invoice_no bigint;
  v_seller_role text; v_need numeric;
  v_price_type text; v_item_unit text;
BEGIN
  SELECT role INTO v_seller_role FROM public.profiles WHERE id = p_seller_id;
  IF v_seller_role IS NULL OR v_seller_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح: هذا الحساب ليس بائعاً' USING ERRCODE = '42501';
  END IF;

  SELECT s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total
  FROM public.sales s WHERE s.idempotency_key = p_idempotency_key AND s.deleted_at IS NULL;
  IF FOUND THEN RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, true; RETURN; END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products
    WHERE id = (v_item->>'product_id')::uuid AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023'; END IF;

    v_qty := loma_round_weight((v_item->>'quantity')::numeric);
    v_price := (v_item->>'unit_price')::numeric;
    IF v_qty <= 0 OR v_price <= 0 THEN RAISE EXCEPTION 'كمية أو سعر غير صالح' USING ERRCODE = '22023'; END IF;

    -- نوع السعر: الافتراضي قطاعي (توافق كامل مع العملاء القدامى)
    v_price_type := COALESCE(NULLIF(btrim(v_item->>'price_type'), ''), 'retail');
    IF v_price_type NOT IN ('retail', 'wholesale') THEN
      RAISE EXCEPTION 'نوع سعر غير معروف: %', v_price_type USING ERRCODE = '22023';
    END IF;

    -- وحدة البيع (إن أرسلها العميل) لا بد أن تكون وحدة المنتج نفسها
    v_item_unit := NULLIF(btrim(v_item->>'unit'), '');
    IF v_item_unit IS NOT NULL AND v_item_unit <> v_product.unit THEN
      RAISE EXCEPTION 'وحدة البيع (%) لا تطابق وحدة الصنف «%» (%)',
        v_item_unit, v_product.name, v_product.unit USING ERRCODE = '22023';
    END IF;

    IF v_price_type = 'wholesale' THEN
      IF v_product.price_wholesale IS NULL THEN
        RAISE EXCEPTION 'لا يوجد سعر جملة معتمد للصنف «%» — اختَر سعر القطاعي',
          v_product.name USING ERRCODE = '22023';
      END IF;
      IF v_item_unit IS DISTINCT FROM v_product.unit THEN
        RAISE EXCEPTION 'سعر الجملة مرتبط بوحدة الصنف «%» (%) — أعد اختيار الوحدة',
          v_product.name, v_product.unit USING ERRCODE = '22023';
      END IF;
      IF round(v_price, 2) <> v_product.price_wholesale THEN
        RAISE EXCEPTION 'سعر الجملة المرسل لا يطابق السعر المعتمد للصنف «%»',
          v_product.name USING ERRCODE = '22023';
      END IF;
    END IF;

    IF v_product.is_composite THEN
      IF NOT EXISTS (SELECT 1 FROM public.product_components pc WHERE pc.parent_id = v_product.id) THEN
        RAISE EXCEPTION 'المنتج المجمع «%» ليس له مكونات', v_product.name USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
                  WHERE pc.parent_id = v_product.id AND c.stock < pc.quantity * v_qty) THEN
        RAISE EXCEPTION 'مكونات «%» غير كافية للمخزون', v_product.name USING ERRCODE = '22023';
      END IF;
    ELSE
      IF v_product.stock < v_qty THEN
        RAISE EXCEPTION 'الرصيد غير كافي للصنف % (المتاح: %)', v_product.name, v_product.stock USING ERRCODE = '22023';
      END IF;
    END IF;

    IF COALESCE((v_item->>'amount_mode')::boolean, false) THEN
      v_amount := loma_round_money((v_item->>'amount')::numeric);
    ELSE
      v_amount := loma_round_money(v_qty * v_price);
    END IF;
    v_subtotal := v_subtotal + v_amount;
  END LOOP;

  v_total := loma_round_money(GREATEST(v_subtotal - loma_round_money(p_discount), 0));
  v_paid := loma_round_money(GREATEST(COALESCE(p_paid_amount, 0), 0));
  v_change := loma_round_money(GREATEST(v_paid - v_total, 0));

  BEGIN
    INSERT INTO public.sales AS s (idempotency_key, seller_id, shift_id, customer_id, customer_name, customer_phone,
      is_credit, subtotal, discount, total, paid_amount, change_amount, payment_method, payments, note, status)
    VALUES (p_idempotency_key, p_seller_id, p_shift_id, p_customer_id, p_customer_name, p_customer_phone,
      p_is_credit, v_subtotal, loma_round_money(p_discount), v_total, v_paid, v_change,
      p_payment_method, p_payments, p_note, 'completed')
    RETURNING s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total;
  EXCEPTION WHEN unique_violation THEN
    SELECT s.id, s.invoice_no, s.total INTO v_sale_id, v_invoice_no, v_total
    FROM public.sales s WHERE s.idempotency_key = p_idempotency_key;
    RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, true; RETURN;
  END;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid;
    v_qty := loma_round_weight((v_item->>'quantity')::numeric);
    v_price := (v_item->>'unit_price')::numeric;
    IF COALESCE((v_item->>'amount_mode')::boolean, false) THEN
      v_amount := loma_round_money((v_item->>'amount')::numeric);
    ELSE
      v_amount := loma_round_money(v_qty * v_price);
    END IF;

    -- نوع السعر المحفوظ مع السطر (نفس القيمة التي تم التحقق منها في الحلقة الأولى)
    v_price_type := COALESCE(NULLIF(btrim(v_item->>'price_type'), ''), 'retail');
    INSERT INTO public.sale_items (sale_id, product_id, product_name, unit, unit_price, unit_cost,
      quantity, amount, discount, amount_mode, barcode, price_type)
    VALUES (v_sale_id, v_product.id, v_product.name, v_product.unit, v_price, v_product.price_cost,
      v_qty, v_amount, 0, COALESCE((v_item->>'amount_mode')::boolean, false), v_product.barcode, v_price_type);

    IF v_product.is_composite THEN
      FOR v_comp IN SELECT pc.component_id, pc.quantity, c.unit, c.avg_cost
                      FROM public.product_components pc JOIN public.products c ON c.id = pc.component_id
                     WHERE pc.parent_id = v_product.id LOOP
        v_need := loma_round_weight(v_comp.quantity * v_qty);
        UPDATE public.products SET stock = stock - v_need WHERE id = v_comp.component_id;
        INSERT INTO public.stock_movements (product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by)
        VALUES (v_comp.component_id, 'sale', -v_need, v_comp.unit, 'فاتورة ' || v_invoice_no, v_sale_id,
                v_comp.avg_cost, 'مكوّن من ' || v_product.name, p_seller_id);
      END LOOP;
    ELSE
      UPDATE public.products SET stock = stock - v_qty WHERE id = v_product.id;
      INSERT INTO public.stock_movements (product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by)
      VALUES (v_product.id, 'sale', -v_qty, v_product.unit, 'فاتورة ' || v_invoice_no, v_sale_id,
              v_product.price_cost, NULL, p_seller_id);
    END IF;
  END LOOP;

  IF p_is_credit AND p_customer_id IS NOT NULL THEN
    UPDATE public.customers SET balance = balance + v_total, updated_at = now() WHERE id = p_customer_id;
  END IF;

  RETURN QUERY SELECT v_sale_id, v_invoice_no, v_total, false;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_create_sale(text, uuid, uuid, uuid, text, text, boolean, jsonb, numeric, numeric, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_sale(text, uuid, uuid, uuid, text, text, boolean, jsonb, numeric, numeric, jsonb, text, text) TO authenticated, service_role;

-- ============================================================================
-- التحقق بعد التطبيق (اختياري):
--   SELECT id, name, unit, price_sell, price_wholesale FROM products LIMIT 5;
--   SELECT price_type, count(*) FROM sale_items GROUP BY 1;   -- retail فقط قبل التعديل
-- ============================================================================
