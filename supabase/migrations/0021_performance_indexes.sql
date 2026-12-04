-- ============================================================================
-- 0021 — فهارس الأداء المفقودة
--
-- اكتُشفت أثناء فحص pg_stat_user_tables:
--   sale_items و stock_movements كانا بلا فهرس على مفاتيح الربط، فأي
--   عرض فاتورة أو تقرير مخزون كان يمسح الجدول كاملاً (Seq Scan).
--   مع نمو عدد الفواتير يتضخم زمن الاستجابة خطياً.
--
-- أُضيف أيضاً فهارس على أعمدة الفرز الشائعة (created_at DESC و entry_date)
-- لأن صفحات الفواتير والتقارير والدفتر تفرز تنازلياً دائماً.
--
-- ملاحظة: كلها IF NOT EXISTS فإعادة التطبيق آمنة.
-- ============================================================================

-- بنود الفواتير: البحث بالفاتورة أو بالمنتج
CREATE INDEX IF NOT EXISTS sale_items_sale_id_idx    ON public.sale_items(sale_id);
CREATE INDEX IF NOT EXISTS sale_items_product_id_idx ON public.sale_items(product_id);

-- حركات المخزون: تتبع منتج أو فرز زمني
CREATE INDEX IF NOT EXISTS stock_movements_product_idx ON public.stock_movements(product_id);
CREATE INDEX IF NOT EXISTS stock_movements_created_idx ON public.stock_movements(created_at DESC);

-- الفواتير: أحدث أولاً، وبائع معيّن
CREATE INDEX IF NOT EXISTS sales_created_idx ON public.sales(created_at DESC);
CREATE INDEX IF NOT EXISTS sales_seller_idx  ON public.sales(seller_id);

-- دفتر الحسابات: تقارير الفترة (أحدث تاريخ أولاً)
CREATE INDEX IF NOT EXISTS ledger_date_idx ON public.ledger_entries(entry_date DESC);

-- الحضور: أحدث سجلات أولاً
CREATE INDEX IF NOT EXISTS attendance_created_idx ON public.attendance(created_at DESC);

-- ============================================================================
-- التحقق:
--   EXPLAIN ANALYZE SELECT * FROM sale_items WHERE sale_id = '...';
--   → يجب أن يظهر Index Scan using sale_items_sale_id_idx
-- ============================================================================
