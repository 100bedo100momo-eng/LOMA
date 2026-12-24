-- ============================================================================
-- 0029: طريقة الدفع للطلبات الأونلاين (public_orders)
--
-- ⚠️ ملف migration — مش متطبّق. يتطبّق بعد موافقة المالك فقط.
--
-- القيم المسموحة: cash («كاش عند الاستلام») · visa («فيزا»)
--   • الافتراضي cash.
--   • الطلبات القديمة تظهر cash: ده افتراض للأوردرات القديمة فقط
--     (ما كانش فيه اختيار دفع وقت إنشائها) — مش بيانات دفع حقيقية.
--   • مفيش بوابة دفع أونلاين في المشروع: «فيزا» هنا تسجيل نية العميل فقط،
--     ومفيش أي تحصيل إلكتروني ولا ربط بمزوّد دفع.
--   • الطلبات الخارجية مش بتدخل الفواتير ولا الخزنة ولا الحسابات ولا المخزون
--     قبل التسليم (زي ما هي حالياً)، فالتعديل ده ما بيغيّرش أي حساب.
-- ============================================================================

-- 1) العمود: NOT NULL + افتراضي cash + قيد على القيم المسموحة بس
ALTER TABLE public.public_orders
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'cash';

ALTER TABLE public.public_orders
  DROP CONSTRAINT IF EXISTS public_orders_payment_method_check;
ALTER TABLE public.public_orders
  ADD CONSTRAINT public_orders_payment_method_check
  CHECK (payment_method IN ('cash', 'visa'));

COMMENT ON COLUMN public.public_orders.payment_method IS
  'cash = كاش عند الاستلام · visa = فيزا (تسجيل نية فقط، بدون بوابة دفع). الطلبات القديمة = cash كافتراض.';

-- 2) إنشاء الطلب: نسخة جديدة فيها p_payment_method (الدالة القديمة بـ8 بارامترات تتشال عشان مفيش overload)
DROP FUNCTION IF EXISTS public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_public_order_create(
  p_items           jsonb,
  p_customer_name   text,
  p_phone           text,
  p_area            text DEFAULT NULL,
  p_address         text DEFAULT NULL,
  p_delivery_method text DEFAULT 'delivery',
  p_preferred_time  text DEFAULT NULL,
  p_note            text DEFAULT NULL,
  p_payment_method  text DEFAULT 'cash'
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
  v_pay      text := COALESCE(NULLIF(btrim(COALESCE(p_payment_method, '')), ''), 'cash');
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
  IF v_pay NOT IN ('cash','visa') THEN
    RAISE EXCEPTION 'طريقة الدفع غير صحيحة' USING ERRCODE = '22023';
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
     payment_method, total, items_count, source_ip)
  VALUES
    (v_name, v_phone, NULLIF(btrim(COALESCE(p_area, '')), ''),
     NULLIF(btrim(COALESCE(p_address, '')), ''), v_method,
     NULLIF(btrim(COALESCE(p_preferred_time, '')), ''),
     NULLIF(btrim(COALESCE(p_note, '')), ''),
     v_pay, v_total, v_count, NULL)
  RETURNING id, public_orders.public_no INTO v_order_id, v_no;

  INSERT INTO public.public_order_items
    (public_order_id, product_id, product_name, unit, quantity, unit_price, amount)
  SELECT v_order_id,
         (l->>'product_id')::uuid, l->>'product_name', l->>'unit',
         (l->>'quantity')::numeric, (l->>'unit_price')::numeric, (l->>'amount')::numeric
    FROM jsonb_array_elements(v_lines) l;

  -- إشعار للمالك في لوحة التحكم (مع طريقة الدفع)
  PERFORM public.loma_notify(
    'order',
    'طلب خارجي جديد ' || v_no,
    v_name || ' · ' || v_phone || ' · ' || v_count || ' صنف · ' ||
      CASE WHEN v_pay = 'visa' THEN 'فيزا' ELSE 'كاش عند الاستلام' END,
    v_total, 'public_orders', v_order_id
  );

  RETURN QUERY SELECT v_no, v_total, v_count;
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_public_order_create(jsonb, text, text, text, text, text, text, text, text)
  TO anon, authenticated, service_role;

-- 3) قائمة الطلبات: تُرجع payment_method (لازم DROP لأن نوع الإرجاع اتغيّر)
DROP FUNCTION IF EXISTS public.rpc_public_orders_list(integer, text);

CREATE OR REPLACE FUNCTION public.rpc_public_orders_list(p_limit integer DEFAULT 100, p_status text DEFAULT NULL)
RETURNS TABLE (
  id uuid, public_no text, customer_name text, phone text, area text, address text,
  delivery_method text, preferred_time text, note text, total numeric, items_count integer,
  status text, owner_note text, created_at timestamptz, items jsonb, payment_method text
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
                     FROM public.public_order_items i WHERE i.public_order_id = o.id), '[]'::jsonb),
         o.payment_method
    FROM public.public_orders o
   WHERE p_status IS NULL OR o.status = p_status
   ORDER BY o.created_at DESC
   LIMIT GREATEST(COALESCE(p_limit, 100), 1);
END; $$;

REVOKE ALL ON FUNCTION public.rpc_public_orders_list(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_public_orders_list(integer, text) TO authenticated, service_role;
