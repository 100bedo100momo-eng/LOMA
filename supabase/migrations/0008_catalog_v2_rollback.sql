-- ============================================================================
-- تراجع كامل عن كتالوج catalog-2026-11
-- يعيد المنتجات القديمة (archived = false) ويؤرشف الدفعة الجديدة — بدون حذف.
-- ============================================================================
BEGIN;

-- 1) إرجاع حالة الأرشفة الأصلية للمنتجات القديمة
UPDATE public.products p
   SET archived    = b.archived,
       archived_at = b.archived_at,
       updated_at  = now()
  FROM public.products_backup_catalog_2026_11 b
 WHERE p.id = b.id;

-- 2) أرشفة منتجات الدفعة الجديدة
UPDATE public.products
   SET archived    = true,
       archived_at = now(),
       updated_at  = now()
 WHERE catalog_batch = 'catalog-2026-11';

-- 3) إرجاع ترتيب العرض القديم (بالاسم)
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric, min_order numeric, image_url text, barcode text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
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

COMMIT;
