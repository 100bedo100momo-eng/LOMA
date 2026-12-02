-- 0017 — تصحيح وحدات الشراء (ratio) + خصم مكوّنات التركيبات في البيع/المرتجع/الحذف + فلاتر المخزون والكاشير
-- يعتمد على 0015/0016.

/* ============================================================
 * 1) رصيد المنتجات المجمّعة يُقرأ من المكوّنات في الكاشير والمخزن
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric, min_order numeric, image_url text, barcode text)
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
         p.min_order, p.image_url, p.barcode
    FROM public.products p
   WHERE p.deleted_at IS NULL AND NOT p.archived
   ORDER BY p.sort_order NULLS LAST, p.name;
END; $$;

-- استبعاد الأصناف المجمّعة من قوائم المخزون (مكوّناتها هي التي لها رصيد)
DO $$
DECLARE f record; v_new text;
BEGIN
  FOR f IN
    SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('rpc_inventory_status', 'rpc_inventory_products')
  LOOP
    IF f.prosrc LIKE '%is_composite%' THEN CONTINUE; END IF;
    v_new := replace(f.prosrc, 'AND NOT p.archived', 'AND NOT p.archived AND NOT COALESCE(p.is_composite, false)');
    IF v_new = f.prosrc THEN
      RAISE EXCEPTION 'PATCH NO MATCH %', f.proname;
    END IF;
    IF f.proname = 'rpc_inventory_status' THEN
      EXECUTE 'CREATE OR REPLACE FUNCTION public.rpc_inventory_status(p_actor_id uuid DEFAULT auth.uid()) '
        || 'RETURNS TABLE (product_id uuid, name text, unit text, stock numeric, min_order numeric, image_url text, daily_avg numeric, status text) '
        || 'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$' || v_new || '$fn$';
    ELSE
      EXECUTE 'CREATE OR REPLACE FUNCTION public.rpc_inventory_products() '
        || 'RETURNS TABLE (id uuid, name text, unit text, stock numeric, min_order numeric, image_url text, description text) '
        || 'LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$' || v_new || '$fn$';
    END IF;
  END LOOP;
END $$;

/* ============================================================
 * 2) البيع: خصم مكوّنات التركيبة بدل الصنف النهائي
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.rpc_create_sale(p_idempotency_key text, p_seller_id uuid, p_shift_id uuid DEFAULT NULL::uuid, p_customer_id uuid DEFAULT NULL::uuid, p_customer_name text DEFAULT NULL::text, p_customer_phone text DEFAULT NULL::text, p_is_credit boolean DEFAULT false, p_items jsonb DEFAULT '[]'::jsonb, p_discount numeric DEFAULT 0, p_paid_amount numeric DEFAULT 0, p_payments jsonb DEFAULT '[]'::jsonb, p_payment_method text DEFAULT 'cash'::text, p_note text DEFAULT NULL::text)
RETURNS TABLE (sale_id uuid, invoice_no bigint, total numeric, idempotent boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_item jsonb; v_product public.products%ROWTYPE; v_comp record;
  v_qty numeric; v_price numeric; v_amount numeric; v_subtotal numeric := 0;
  v_total numeric; v_paid numeric; v_change numeric; v_sale_id uuid; v_invoice_no bigint;
  v_seller_role text; v_need numeric;
BEGIN
  SELECT role INTO v_seller_role FROM public.profiles WHERE id = p_seller_id;
  IF v_seller_role NOT IN ('owner', 'seller') THEN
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

    INSERT INTO public.sale_items (sale_id, product_id, product_name, unit, unit_price, unit_cost,
      quantity, amount, discount, amount_mode, barcode)
    VALUES (v_sale_id, v_product.id, v_product.name, v_product.unit, v_price, v_product.price_cost,
      v_qty, v_amount, 0, COALESCE((v_item->>'amount_mode')::boolean, false), v_product.barcode);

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

/* ============================================================
 * 3) المرتجع وحذف الفاتورة: إرجاع/سحب مكوّنات التركيبة
 * ==========================================================*/
DO $$
DECLARE v_src text; v_new text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_register_return' LIMIT 1;
  IF v_src LIKE '%product_components pc WHERE pc.parent_id = v_pid%' THEN RETURN; END IF;
  v_new := replace(v_src,
    'UPDATE public.products p SET stock = p.stock + v_qty WHERE p.id = v_pid;',
    'IF EXISTS (SELECT 1 FROM public.product_components pc WHERE pc.parent_id = v_pid) THEN
        UPDATE public.products c SET stock = c.stock + (v_qty * pc.quantity)
          FROM public.product_components pc
         WHERE pc.parent_id = v_pid AND c.id = pc.component_id;
      ELSE
        UPDATE public.products p SET stock = p.stock + v_qty WHERE p.id = v_pid;
      END IF;');
  IF v_new = v_src THEN RAISE EXCEPTION 'RETURN PATCH NO MATCH'; END IF;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.rpc_register_return(p_sale_id uuid, p_customer_name text, p_customer_phone text, p_reason text, p_disposition text, p_refund_method text, p_note text, p_items jsonb) RETURNS TABLE(id uuid, return_no bigint, return_total numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$' || v_new || '$fn$';
END $$;

DO $$
DECLARE v_src text; v_new text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_void_sale' LIMIT 1;
  IF v_src LIKE '%product_components pc WHERE pc.parent_id = v_item.product_id%' THEN RETURN; END IF;
  v_new := replace(v_src,
    'UPDATE public.products SET stock = stock + v_qty WHERE id = v_item.product_id;',
    'IF EXISTS (SELECT 1 FROM public.product_components pc WHERE pc.parent_id = v_item.product_id) THEN
          UPDATE public.products c SET stock = c.stock + (v_qty * pc.quantity)
            FROM public.product_components pc
           WHERE pc.parent_id = v_item.product_id AND c.id = pc.component_id;
        ELSE
          UPDATE public.products SET stock = stock + v_qty WHERE id = v_item.product_id;
        END IF;');
  IF v_new = v_src THEN RAISE EXCEPTION 'VOID PATCH NO MATCH'; END IF;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.rpc_void_sale(p_sale_id uuid, p_actor_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$' || v_new || '$fn$';
END $$;

/* ============================================================
 * 4) الشراء: مضاعف الوحدة الصحيح (purchase_units.ratio) وسعر الوحدة الأساسية
 *    كان الكود القديم يقرأ عموداً غير موجود فيبقى المضاعف 1 دائماً.
 * ==========================================================*/
CREATE OR REPLACE FUNCTION public.rpc_create_purchase(p_supplier_id uuid, p_seller_id uuid, p_items jsonb DEFAULT '[]'::jsonb, p_paid_amount numeric DEFAULT 0, p_note text DEFAULT NULL::text)
RETURNS TABLE (purchase_id uuid, invoice_no bigint, total numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_item jsonb; v_product public.products%ROWTYPE;
  v_qty numeric; v_cost numeric; v_base_cost numeric; v_amount numeric;
  v_total numeric := 0; v_purchase_id uuid; v_invoice_no bigint; v_role text;
  v_old_stock numeric; v_old_cost numeric; v_new_cost numeric; v_factor numeric := 1;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح: المشتريات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'أضف صنفاً واحداً على الأقل' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود' USING ERRCODE = '22023'; END IF;
    IF v_product.is_composite THEN
      RAISE EXCEPTION 'الصنف «%» مجمّع — اشترِ مكوناته من المخزن', v_product.name USING ERRCODE = '22023';
    END IF;
    v_factor := 1;
    IF NULLIF(v_item->>'purchase_unit','') IS NOT NULL THEN
      SELECT COALESCE(pu.ratio, 1) INTO v_factor FROM public.purchase_units pu
       WHERE pu.name = v_item->>'purchase_unit' LIMIT 1;
      v_factor := COALESCE(v_factor, 1);
    END IF;
    IF v_factor <= 0 THEN v_factor := 1; END IF;
    v_qty  := loma_round_weight((v_item->>'quantity')::numeric) * v_factor;
    v_cost := (v_item->>'unit_cost')::numeric;
    IF v_qty <= 0 OR v_cost < 0 THEN RAISE EXCEPTION 'كميات وأسعار غير صالحة' USING ERRCODE = '22023'; END IF;
    v_amount := loma_round_money((v_item->>'quantity')::numeric * v_cost);
    v_total := v_total + v_amount;
  END LOOP;

  INSERT INTO public.purchases AS p (supplier_id, seller_id, total, paid_amount, note)
  VALUES (p_supplier_id, p_seller_id, v_total, loma_round_money(COALESCE(p_paid_amount,0)), p_note)
  RETURNING p.id, p.invoice_no INTO v_purchase_id, v_invoice_no;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_product FROM public.products WHERE id = (v_item->>'product_id')::uuid;
    v_factor := 1;
    IF NULLIF(v_item->>'purchase_unit','') IS NOT NULL THEN
      SELECT COALESCE(pu.ratio, 1) INTO v_factor FROM public.purchase_units pu
       WHERE pu.name = v_item->>'purchase_unit' LIMIT 1;
    END IF;
    IF v_factor IS NULL OR v_factor <= 0 THEN v_factor := 1; END IF;
    v_qty  := loma_round_weight((v_item->>'quantity')::numeric) * v_factor;
    v_cost := (v_item->>'unit_cost')::numeric;
    v_amount := loma_round_money((v_item->>'quantity')::numeric * v_cost);
    v_base_cost := round(v_cost / v_factor, 4);

    INSERT INTO public.purchase_items (purchase_id, product_id, product_name, unit, purchase_unit, quantity, unit_cost, amount)
    VALUES (v_purchase_id, v_product.id, v_product.name, v_product.unit, v_item->>'purchase_unit', v_qty, v_base_cost, v_amount);

    v_old_stock := v_product.stock;
    v_old_cost  := v_product.avg_cost;
    IF v_old_stock + v_qty > 0 THEN
      v_new_cost := loma_round_money((GREATEST(v_old_stock,0) * v_old_cost + v_qty * v_base_cost) / (GREATEST(v_old_stock,0) + v_qty));
    ELSE
      v_new_cost := v_base_cost;
    END IF;

    UPDATE public.products SET stock = stock + v_qty, avg_cost = v_new_cost, price_cost = v_new_cost
     WHERE id = v_product.id;

    INSERT INTO public.stock_movements (product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by)
    VALUES (v_product.id, 'purchase', v_qty, v_product.unit, 'شراء ' || v_invoice_no, v_purchase_id, v_base_cost,
            NULLIF(v_item->>'purchase_unit',''), p_seller_id);
  END LOOP;

  RETURN QUERY SELECT v_purchase_id, v_invoice_no, v_total;
END; $$;

/* آخر أسعار/وحدات شراء كل مورد — لتعبئة سحب متعدد */
CREATE OR REPLACE FUNCTION public.rpc_supplier_items(p_supplier_id uuid)
RETURNS TABLE (product_id uuid, product_name text, unit text, purchase_unit text, last_cost numeric,
               total_qty numeric, last_purchase date, stock numeric, avg_cost numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.loma_user_role() NOT IN ('owner','storekeeper') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT pi.product_id, p.name, p.unit, pi.purchase_unit,
         (array_agg(pi.unit_cost ORDER BY pu2.created_at DESC))[1],
         sum(pi.quantity), max(pu2.created_at)::date, p.stock, p.avg_cost
    FROM public.purchase_items pi
    JOIN public.purchases pu2 ON pu2.id = pi.purchase_id
    JOIN public.products p ON p.id = pi.product_id
   WHERE pu2.supplier_id = p_supplier_id
   GROUP BY pi.product_id, p.name, p.unit, pi.purchase_unit, p.stock, p.avg_cost
   ORDER BY p.name;
END; $$;

GRANT EXECUTE ON FUNCTION public.rpc_create_purchase(uuid, uuid, jsonb, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_supplier_items(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_pos_products() TO authenticated;
