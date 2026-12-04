-- ============================================================================
-- 0020 — إصلاح الرصيد الافتتاحي للمخزون
--
-- المشكلة المكتشفة أثناء مراجعة الميزانية:
--   القيد الافتتاحي (source_type = 'opening') سجّل مخزون المنتجات (1120)
--   بمبلغ 35,424.19 ج.م فقط، بينما القيمة الفعلية للمخزون
--   (sum(stock * avg_cost) للمنتجات غير المحذوفة) كانت 123,231.22 ج.م.
--
--   الفرق 89,990.81 ج.م لم يكن مُقيَّداً في أي حساب، فظهرت الميزانية
--   ناقصة: المخزون يبدو 35 ألفاً بدل 123 ألفاً، ورأس المال المناظر
--   مفقود أيضاً. أي أن حقوق الملكية كانت مقلَّلة بـ 90 ألف جنيه.
--
-- سبب الخطأ: القيد الافتتاحي حُسب يدوياً عند الإعداد ولم يُبنَ من
--   بيانات المنتجات الفعلية، ثم أُضيفت منتجات بعد ذلك دون تحديث القيد.
--
-- الإصلاح: قيد تسوية متوازن يرفع 1120 و3100 بالمبلغ المفقود بالضبط.
--   استخدمنا source_type = 'opening_adjustment' ليبقى الإصلاح مميزاً
--   ومرئياً في تقرير القيود، وقابلاً للعكس إن لزم.
--
-- التحقق بعد التطبيق:
--   SELECT round(sum(debit)-sum(credit),2) FROM ledger_entries;  -- 0.00
--   SELECT sum(stock*avg_cost) FROM products WHERE deleted_at IS NULL;
--     ↔ SELECT sum(debit)-sum(credit) FROM ledger_entries WHERE account_code='1120';
-- ============================================================================

-- احسب الفرق ديناميكياً بدل تثبيت رقم، حتى يصلح السكربت أي قاعدة بيانات
DO $$
DECLARE
  v_inventory_actual numeric;
  v_movements        numeric;
  v_opening_needed   numeric;
  v_opening_booked   numeric;
  v_diff             numeric;
  v_entry_id         uuid := gen_random_uuid();
BEGIN
  -- قيمة المخزون الحالية بالتكلفة
  SELECT round(COALESCE(sum(stock * COALESCE(avg_cost, 0)), 0), 2)
    INTO v_inventory_actual
    FROM public.products WHERE deleted_at IS NULL;

  -- صافي ما سُجّل من حركات مخزون (مبيعات/تسويات)
  SELECT round(COALESCE(sum(quantity * COALESCE(unit_cost, 0)), 0), 2)
    INTO v_movements
    FROM public.stock_movements;

  -- ما كان يجب أن يكون عليه الرصيد الافتتاحي
  v_opening_needed := round(v_inventory_actual - v_movements, 2);

  -- ما سُجّل فعلاً
  SELECT round(COALESCE(sum(COALESCE(debit, 0) - COALESCE(credit, 0)), 0), 2)
    INTO v_opening_booked
    FROM public.ledger_entries
   WHERE source_type = 'opening' AND account_code = '1120';

  v_diff := round(v_opening_needed - v_opening_booked, 2);

  IF abs(v_diff) < 0.01 THEN
    RAISE NOTICE 'لا حاجة لتسوية — الرصيد الافتتاحي مطابق (فرق %)', v_diff;
    RETURN;
  END IF;

  INSERT INTO public.ledger_entries
    (entry_date, account_code, debit, credit, source_type, source_id, description)
  VALUES
    (public.loma_today(), '1120',  v_diff, 0,      'opening_adjustment', v_entry_id,
     'تسوية الرصيد الافتتاحي للمخزون — تصحيح قيمة المخزون الفعلية'),
    (public.loma_today(), '3100', 0, abs(v_diff), 'opening_adjustment', v_entry_id,
     'تسوية الرصيد الافتتاحي للمخزون — تصحيح رأس المال');

  RAISE NOTICE 'تمت التسوية: مخزون فعلي % · افتتاحي صحيح % · مسجّل % · الفرق %',
    v_inventory_actual, v_opening_needed, v_opening_booked, v_diff;
END $$;
