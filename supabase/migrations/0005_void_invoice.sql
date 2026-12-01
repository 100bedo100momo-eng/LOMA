-- ============================================================================
-- 0005 — حذف/إلغاء الفواتير (المالك فقط) مع إرجاع المخزون والأرصدة
--   * rpc_void_sale      : حذف فاتورة بيع/مرتجع (ناعم) + إرجاع المخزون ورصيد العميل
--   * rpc_void_collection: حذف فاتورة تحصيل + إرجاع المبلغ لرصيد العميل
--   * الصلاحية مفحوصة في قاعدة البيانات (ليس في الواجهة فقط): owner فقط.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) حذف فاتورة بيع/مرتجع (ناعم) — المالك فقط
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_void_sale(
  p_sale_id  uuid,
  p_actor_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role     text;
  v_sale     public.sales%ROWTYPE;
  v_item     public.sale_items%ROWTYPE;
  v_qty      numeric;
  v_restored numeric := 0;
  v_item_json jsonb;
BEGIN
  -- 1) الصلاحية: المالك فقط + يجب أن يكون هو المستخدم الحالي
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح: حذف الفواتير للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS DISTINCT FROM p_actor_id THEN
    RAISE EXCEPTION 'غير مصرّح: يجب أن تكون مسجّل الدخول هو المالك' USING ERRCODE = '42501';
  END IF;

  -- 2) الفاتورة
  SELECT * INTO v_sale FROM public.sales
  WHERE id = p_sale_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة غير موجودة أو محذوفة بالفعل' USING ERRCODE = '22023';
  END IF;

  IF v_sale.type = 'sale' THEN
    -- إرجاع الكميات غير المرتجعة إلى المخزون
    FOR v_item IN SELECT * FROM public.sale_items WHERE sale_id = p_sale_id LOOP
      v_qty := loma_round_weight(v_item.quantity - COALESCE(v_item.returned_qty, 0));
      IF v_qty > 0 THEN
        UPDATE public.products SET stock = stock + v_qty WHERE id = v_item.product_id;
        INSERT INTO public.stock_movements (
          product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
        ) VALUES (
          v_item.product_id, 'adjustment', v_qty, v_item.unit,
          'حذف فاتورة ' || v_sale.invoice_no, p_sale_id, v_item.unit_cost,
          'إرجاع مخزون بسبب حذف الفاتورة', p_actor_id
        );
        v_restored := v_restored + v_qty;
      END IF;
    END LOOP;

    -- البيع الآجل: إلغاء المتبقي من رصيد العميل
    IF v_sale.is_credit AND v_sale.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET balance = GREATEST(loma_round_money(balance - v_sale.total), 0), updated_at = now()
      WHERE id = v_sale.customer_id;
    END IF;

  ELSIF v_sale.type = 'return' THEN
    -- المرتجع: نسحب الكميات من المخزون ونرجع «المرتجع» لأصناف الفاتورة الأصلية
    FOR v_item_json IN SELECT * FROM jsonb_array_elements(COALESCE(v_sale.payments, '[]'::jsonb)) LOOP
      v_qty := loma_round_weight(COALESCE((v_item_json->>'quantity')::numeric, 0));
      CONTINUE WHEN v_qty <= 0;

      UPDATE public.products SET stock = stock - v_qty
      WHERE id = (v_item_json->>'product_id')::uuid;

      INSERT INTO public.stock_movements (
        product_id, type, quantity, unit, reference, reference_id, unit_cost, note, created_by
      ) VALUES (
        (v_item_json->>'product_id')::uuid, 'adjustment', -v_qty,
        (SELECT unit FROM public.products WHERE id = (v_item_json->>'product_id')::uuid),
        'حذف مرتجع ' || v_sale.invoice_no, p_sale_id, 0,
        'إلغاء مرتجع بسبب حذفه', p_actor_id
      );
      v_restored := v_restored - v_qty;

      IF v_sale.return_of IS NOT NULL THEN
        UPDATE public.sale_items
        SET returned_qty = GREATEST(returned_qty - v_qty, 0)
        WHERE sale_id = v_sale.return_of
          AND product_id = (v_item_json->>'product_id')::uuid;
      END IF;
    END LOOP;

    -- رصيد العميل الآجل يرجع كما كان
    IF v_sale.is_credit AND v_sale.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET balance = GREATEST(loma_round_money(balance + ABS(v_sale.total)), 0), updated_at = now()
      WHERE id = v_sale.customer_id;
    END IF;
  END IF;

  -- 3) الحذف الناعم
  UPDATE public.sales
  SET deleted_at = now(), status = 'voided', updated_at = now()
  WHERE id = p_sale_id;

  -- 4) إزالة الإشعار المرتبط بالفاتورة
  DELETE FROM public.notifications WHERE ref_table = 'sales' AND ref_id = p_sale_id;

  -- 5) تسجيل في التدقيق
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (
    p_actor_id,
    (SELECT COALESCE(full_name, p_actor_id::text) FROM public.profiles WHERE id = p_actor_id),
    'sale_delete', 'sales', p_sale_id,
    jsonb_build_object(
      'invoice_no', v_sale.invoice_no,
      'type', v_sale.type,
      'total', v_sale.total,
      'stock_restored', v_restored
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sale_id', p_sale_id,
    'invoice_no', v_sale.invoice_no,
    'type', v_sale.type,
    'total', v_sale.total,
    'stock_restored', v_restored
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) حذف فاتورة تحصيل — المالك فقط + إرجاع المبلغ لرصيد العميل
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_void_collection(
  p_collection_id uuid,
  p_actor_id      uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_row  public.collections%ROWTYPE;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح: حذف الفواتير للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS DISTINCT FROM p_actor_id THEN
    RAISE EXCEPTION 'غير مصرّح: يجب أن تكون مسجّل الدخول هو المالك' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.collections WHERE id = p_collection_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'فاتورة التحصيل غير موجودة' USING ERRCODE = '22023';
  END IF;

  IF v_row.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET balance = loma_round_money(balance + v_row.amount), updated_at = now()
    WHERE id = v_row.customer_id;
  END IF;

  DELETE FROM public.notifications WHERE ref_table = 'collections' AND ref_id = p_collection_id;
  DELETE FROM public.collections WHERE id = p_collection_id;

  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (
    p_actor_id,
    (SELECT COALESCE(full_name, p_actor_id::text) FROM public.profiles WHERE id = p_actor_id),
    'collection_delete', 'collections', p_collection_id,
    jsonb_build_object('collection_no', v_row.collection_no, 'amount', v_row.amount)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'collection_id', p_collection_id,
    'collection_no', v_row.collection_no,
    'amount', v_row.amount
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3) صلاحيات التنفيذ
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.rpc_void_sale(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_void_collection(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_void_sale(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_void_collection(uuid, uuid) TO authenticated;
