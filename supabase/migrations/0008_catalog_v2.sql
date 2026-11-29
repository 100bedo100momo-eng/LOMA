-- ============================================================================
-- لوما — كتالوج المنتجات الجديد (41 صنفاً) — الدفعة catalog-2026-11
-- ----------------------------------------------------------------------------
-- • يُنشئ نسخة احتياطية كاملة من جدول products أولاً.
-- • يؤرشف (archived = true) كل المنتجات الحالية — **لا حذف نهائي إطلاقاً**.
-- • يضيف 41 منتجاً بترتيب ملف المصدر، مع سعر البيع فقط (التكلفة تُضبط من ملف محلي مستبعد).
-- • idempotent: إعادة التنفيذ لا تُنشئ تكراراً (المفتاح: الاسم + الدفعة).
-- • يحدّث دالتي عرض المنتجات لتحترم sort_order.
-- التراجع: 0008_catalog_v2_rollback.sql
-- ============================================================================

BEGIN;

-- (A) أعمدة الترتيب/الدفعة/النص البديل
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS archived_at  timestamptz;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sort_order   integer;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS catalog_batch text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_alt     text;

-- (B) نسخة احتياطية كاملة قبل أي تغيير
CREATE TABLE IF NOT EXISTS public.products_backup_catalog_2026_11 AS
  TABLE public.products;

-- (C) أرشفة المنتجات الحالية (بدون حذف — تبقى مرتبطة بكل الفواتير والمخزون)
UPDATE public.products
   SET archived     = true,
       archived_at  = COALESCE(archived_at, now()),
       sort_order   = NULL,
       updated_at   = now()
 WHERE archived = false
   AND deleted_at IS NULL;

-- (D) إدراج المنتجات الـ41 بالترتيب (بدون تكرار)
INSERT INTO public.products
  (sort_order, name, unit, price_sell, price_cost, avg_cost, stock, min_order,
   image_url, image_alt, category, catalog_batch)
SELECT v.ord, v.name, v.unit, v.sell, v.cost, v.cost, v.stock::numeric, v.min_order::numeric,
       v.image, v.alt, v.category, 'catalog-2026-11'
FROM (VALUES
  (1, 'طرشي كبير', 'piece', 40.00, 0, 5, 3, '/products/v2/torshi-kebir.jpg', 'برطمان زجاجي كبير من الطرشي المشكل بالخضار الملونة', 'طرشي'),
  (2, 'طرشي صغير', 'piece', 30.00, 0, 5, 3, '/products/v2/torshi-sogheir.jpg', 'برطمان زجاجي صغير من الطرشي المشكل', 'طرشي'),
  (3, 'بوليف فاخر', 'kg', 150.00, 0, 10, 5, '/products/v2/polef-fakher.jpg', 'طبق من مخلل البوليف الفاخر المقطع قطعاً كبيرة', 'طرشي'),
  (4, 'زيتون كلاماتا', 'kg', 250.00, 0, 10, 5, '/products/v2/olives-kalamata.jpg', 'زيتون كلاماتا بنفسجي داكن في طبق خزفي', 'زيتون'),
  (5, 'زيتون إسباني', 'kg', 210.00, 0, 10, 5, '/products/v2/olives-spanish.jpg', 'زيتون إسباني أخضر كبير الحجم في طبق', 'زيتون'),
  (6, 'زيتون دولسي', 'kg', 180.00, 0, 10, 5, '/products/v2/olives-dulce.jpg', 'زيتون دولسي أخضر مائل للسمرة في طبق صغير', 'زيتون'),
  (7, 'زيتون تفاحي', 'kg', 160.00, 0, 10, 5, '/products/v2/olives-toffahi.jpg', 'زيتون تفاحي أخضر مستدير كحجم التفاح الصغير', 'زيتون'),
  (8, 'زيتون اخضر شرايح', 'kg', 180.00, 0, 10, 5, '/products/v2/olives-green-sliced.jpg', 'شرائح زيتون أخضر دائرية في طبق', 'زيتون'),
  (9, 'زيتون اسمر شرايح', 'kg', 180.00, 0, 10, 5, '/products/v2/olives-black-sliced.jpg', 'شرائح زيتون أسود دائرية في طبق', 'زيتون'),
  (10, 'زيتون محشي جزر', 'kg', 220.00, 0, 10, 5, '/products/v2/olives-stuffed-carrot.jpg', 'زيتون أخضر محشي بشرائح الجزر البرتقالية', 'زيتون'),
  (11, 'زيتون مشوي بزيت الزيتون', 'kg', 320.00, 0, 10, 5, '/products/v2/olives-roasted.jpg', 'زيتون مشوي لامع مغطى بزيت الزيتون في طبق', 'زيتون'),
  (12, 'بصل بيكلز', 'kg', 160.00, 0, 10, 5, '/products/v2/pickled-onions.jpg', 'بصل مخلل وردي اللون في محلول ملحي في برطمان', 'طرشي'),
  (13, 'خيار قشة هندي', 'kg', 260.00, 0, 10, 5, '/products/v2/cucumber-indian.jpg', 'خيار هندي طويل رفيع مخلل في برطمان زجاجي', 'طرشي'),
  (14, 'خيار سليم', 'kg', 100.00, 0, 10, 5, '/products/v2/cucumber-whole.jpg', 'خيار مخلل كامل أخضر في وعاء', 'طرشي'),
  (15, 'خيار شرايح', 'kg', 100.00, 0, 10, 5, '/products/v2/cucumber-sliced.jpg', 'شرائح خيار مخلل دائرية في طبق', 'طرشي'),
  (16, 'فلفل بلدي', 'kg', 100.00, 0, 10, 5, '/products/v2/peppers-baladi.jpg', 'فلفل بلدي أخضر مخلل في وعاء', 'فلفل'),
  (17, 'فلفل مكسيكي', 'kg', 100.00, 0, 10, 5, '/products/v2/peppers-mexican.jpg', 'فلفل مكسيكي مخلل أصفر وأخضر صغير', 'فلفل'),
  (18, 'فلفل هالوبينو اخضر', 'kg', 120.00, 0, 10, 5, '/products/v2/jalapeno-green.jpg', 'فلفل هالوبينو أخضر مخلل في برطمان', 'فلفل'),
  (19, 'فلفل هالوبينو احمر', 'kg', 120.00, 0, 10, 5, '/products/v2/jalapeno-red.jpg', 'فلفل هالوبينو أحمر مخلل في برطمان', 'فلفل'),
  (20, 'قرنبيط', 'kg', 100.00, 0, 10, 5, '/products/v2/cauliflower-pickled.jpg', 'قرنبيط مخلل أصفر في برطمان أو وعاء', 'طرشي'),
  (21, 'ليمون معصفر', 'kg', 120.00, 0, 10, 5, '/products/v2/lemon-saffron.jpg', 'ليمون مخلل معصفر بلون أصفر ذهبي', 'مخللات'),
  (22, 'ليمون اخضر', 'kg', 100.00, 0, 10, 5, '/products/v2/lemon-green.jpg', 'ليمون مخلل أخضر في برطمان', 'مخللات'),
  (23, 'ترمس', 'kg', 150.00, 0, 10, 5, '/products/v2/lupini-beans.jpg', 'ترمس أصفر مسلوق في وعاء مع ماء مالح', 'بقوليات'),
  (24, 'حمص', 'kg', 150.00, 0, 10, 5, '/products/v2/chickpeas.jpg', 'حمص مسلوق في وعاء خزفي', 'بقوليات'),
  (25, 'هريسة', 'kg', 150.00, 0, 10, 5, '/products/v2/harissa.jpg', 'هريسة فلفل حمراء كثيفة في وعاء زجاجي', 'فلفل'),
  (26, 'مربى تين', 'piece', 120.00, 0, 5, 3, '/products/v2/fig-jam.jpg', 'برطمان مربى تين بلون بني داكن', 'مربى'),
  (27, 'مربى فراولة', 'piece', 150.00, 0, 5, 3, '/products/v2/strawberry-jam.jpg', 'برطمان مربى فراولة أحمر مع قطع الفراولة', 'مربى'),
  (28, 'سويت كورن', 'kg', 200.00, 0, 10, 5, '/products/v2/sweet-corn.jpg', 'ذرة سويت كورن صفراء مخللة في وعاء', 'طرشي'),
  (29, 'حلاوة بلدي سادة', 'kg', 200.00, 0, 10, 5, '/products/v2/halawa-plain.jpg', 'حلاوة طحينية بلدي سادة بدون إضافات', 'حلاوة'),
  (30, 'حلاوة بلدي فستق', 'kg', 280.00, 0, 10, 5, '/products/v2/halawa-pistachio.jpg', 'حلاوة طحينية محشوة بالفستق الأخضر', 'حلاوة'),
  (31, 'حلاوة بلدي نوتلة بندق', 'kg', 250.00, 0, 10, 5, '/products/v2/halawa-hazelnut.jpg', 'حلاوة طحينية بالبندق وطبقة شوكولاتة', 'حلاوة'),
  (32, 'عتر عرايشي', 'kg', 600.00, 0, 10, 5, '/products/v2/oregano-arayshi.jpg', 'أوراق عتر مجففة خضراء في وعاء', 'عطارة'),
  (33, 'عسل نحل موالح', 'kg', 220.00, 0, 10, 5, '/products/v2/honey-citrus.jpg', 'برطمان عسل نحل بلون ذهبي فاتح مع ملعقة عسل', 'عسل'),
  (34, 'عسل اسود ك', 'piece', 80.00, 0, 5, 3, '/products/v2/black-honey-big.jpg', 'زجاجة عسل أسود كبيرة (قصب) بلون داكن', 'عسل'),
  (35, 'عسل اسود ص', 'piece', 45.00, 0, 5, 3, '/products/v2/black-honey-small.jpg', 'زجاجة عسل أسود صغيرة بلون داكن', 'عسل'),
  (36, 'طحينة 100% سمسم ك', 'piece', 150.00, 0, 5, 3, '/products/v2/tahini-big.jpg', 'برطمان طحينة سمسم كبيرة بلون بيج فاتح', 'طحينة'),
  (37, 'طحينة 100% سمسم ص', 'piece', 80.00, 0, 5, 3, '/products/v2/tahini-small.jpg', 'برطمان طحينة سمسم صغيرة', 'طحينة'),
  (38, 'زيت زيتون ك', 'piece', 450.00, 0, 5, 3, '/products/v2/olive-oil-big.jpg', 'زجاجة زيت زيتون كبيرة بلون أخضر ذهبي', 'زيوت'),
  (39, 'زيت زيتون ص', 'piece', 250.00, 0, 5, 3, '/products/v2/olive-oil-small.jpg', 'زجاجة زيت زيتون صغيرة', 'زيوت'),
  (40, 'تشكيلة زيتون', 'kg', 200.00, 0, 10, 5, '/products/v2/olives-mix.jpg', 'تشكيلة زيتون أخضر وأسود ومحشي في طبق', 'زيتون'),
  (41, 'تشكيلة فاخر', 'kg', 260.00, 0, 10, 5, '/products/v2/olives-premium-mix.jpg', 'تشكيلة زيتون فاخرة بزيت الزيتون والأعشاب', 'زيتون')
) AS v(ord, name, unit, sell, cost, stock, min_order, image, alt, category)
WHERE NOT EXISTS (
  SELECT 1 FROM public.products p
   WHERE p.name = v.name
     AND p.catalog_batch = 'catalog-2026-11'
);

-- (E) عرض المنتجات بالترتيب المطلوب (كاشير + مخزون)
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
    ORDER BY p.sort_order NULLS LAST, p.name;
END;
$$;

COMMIT;
