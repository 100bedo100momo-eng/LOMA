-- ============================================================================
-- تدقيق سلامة البيانات — لوما
--
-- سكربت تشخيصي للقراءة فقط (لا يعدّل شيئاً). شغّله بعد أي تغيير كبير،
-- أو دورياً على الإنتاج، للتأكد أن النظام المالي سليم.
--
-- كل صف يُرجع: الفحص، النتيجة، والحالة (✅ سليم / ❌ يحتاج انتباه).
-- ============================================================================

WITH checks AS (
  -- ١) الميزان المحاسبي: مجموع المدين يجب أن يساوي مجموع الدائن
  SELECT
    'الميزان المحاسبي' AS check_name,
    (SELECT round(sum(debit) - sum(credit), 2) FROM public.ledger_entries) AS value,
    (SELECT round(sum(debit) - sum(credit), 2) FROM public.ledger_entries) = 0 AS ok

  UNION ALL
  -- ٢) كل قيد (voucher) يجب أن يكون متوازناً منفرداً
  SELECT
    'قيود غير متوازنة',
    (SELECT count(*) FROM (
       SELECT source_type, source_id FROM public.ledger_entries
       GROUP BY 1, 2 HAVING abs(sum(debit) - sum(credit)) > 0.01
     ) x)::numeric,
    (SELECT count(*) FROM (
       SELECT source_type, source_id FROM public.ledger_entries
       GROUP BY 1, 2 HAVING abs(sum(debit) - sum(credit)) > 0.01
     ) x) = 0

  UNION ALL
  -- ٣) قيمة المخزون الدفتري مقابل الفعلي (تسامح 2% لانحراف متوسط التكلفة)
  SELECT
    'المخزون: دفتري مقابل فعلي',
    round(
      (SELECT sum(debit) - sum(credit) FROM public.ledger_entries WHERE account_code = '1120')
      - (SELECT sum(stock * COALESCE(avg_cost,0)) FROM public.products WHERE deleted_at IS NULL), 2),
    abs(
      (SELECT sum(debit) - sum(credit) FROM public.ledger_entries WHERE account_code = '1120')
      - (SELECT sum(stock * COALESCE(avg_cost,0)) FROM public.products WHERE deleted_at IS NULL))
      <= 0.02 * GREATEST((SELECT sum(stock * COALESCE(avg_cost,0)) FROM public.products WHERE deleted_at IS NULL), 1)

  UNION ALL
  -- ٤) فواتير سارية بلا قيد محاسبي (لا يجب أن يوجد)
  SELECT
    'فواتير سارية بلا قيد',
    (SELECT count(*) FROM public.sales s
      WHERE s.deleted_at IS NULL AND s.status <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM public.ledger_entries l
                        WHERE l.source_id = s.id AND l.source_type = 'sale'))::numeric,
    (SELECT count(*) FROM public.sales s
      WHERE s.deleted_at IS NULL AND s.status <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM public.ledger_entries l
                        WHERE l.source_id = s.id AND l.source_type = 'sale')) = 0

  UNION ALL
  -- ٥) مصروفات سارية بلا قيد
  SELECT
    'مصروفات سارية بلا قيد',
    (SELECT count(*) FROM public.expenses e
      WHERE e.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.ledger_entries l
                        WHERE l.source_id = e.id AND l.source_type = 'expense'))::numeric,
    (SELECT count(*) FROM public.expenses e
      WHERE e.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.ledger_entries l
                        WHERE l.source_id = e.id AND l.source_type = 'expense')) = 0

  UNION ALL
  -- ٦) مخزون سالب (خطأ في العمليات)
  SELECT
    'منتجات بمخزون سالب',
    (SELECT count(*) FROM public.products WHERE deleted_at IS NULL AND stock < 0)::numeric,
    (SELECT count(*) FROM public.products WHERE deleted_at IS NULL AND stock < 0) = 0

  UNION ALL
  -- ٧) كميات مرتجعة أكثر من المباعة
  SELECT
    'بنود مرتجعة أكثر من المباع',
    (SELECT count(*) FROM public.sale_items WHERE COALESCE(returned_qty,0) > quantity + 0.0001)::numeric,
    (SELECT count(*) FROM public.sale_items WHERE COALESCE(returned_qty,0) > quantity + 0.0001) = 0

  UNION ALL
  -- ٨) فواتير مجموعها لا يطابق بنودها ناقص الخصم
  SELECT
    'فواتير بمجموع غير متسق',
    (SELECT count(*) FROM public.sales s
      WHERE s.deleted_at IS NULL AND s.status <> 'voided'
        AND abs(s.total - (s.subtotal - COALESCE(s.discount,0))) > 0.01)::numeric,
    (SELECT count(*) FROM public.sales s
      WHERE s.deleted_at IS NULL AND s.status <> 'voided'
        AND abs(s.total - (s.subtotal - COALESCE(s.discount,0))) > 0.01) = 0

  UNION ALL
  -- ٩) حسابات مفتوحة بلا RLS (ثغرة أمنية)
  SELECT
    'جداول بلا RLS',
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity)::numeric,
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity) = 0

  UNION ALL
  -- ١٠) تواريخ القيود مقابل توقيت القاهرة
  SELECT
    'قيود بتاريخ UTC خاطئ',
    (SELECT count(*) FROM public.ledger_entries le
      WHERE le.entry_date <> (le.created_at AT TIME ZONE 'Africa/Cairo')::date)::numeric,
    (SELECT count(*) FROM public.ledger_entries le
      WHERE le.entry_date <> (le.created_at AT TIME ZONE 'Africa/Cairo')::date) = 0
)
SELECT
  CASE WHEN ok THEN '✅' ELSE '❌' END AS status,
  check_name AS "الفحص",
  value AS "القيمة"
FROM checks
ORDER BY ok, check_name;
