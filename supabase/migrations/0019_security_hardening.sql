-- ============================================================================
-- 0019 — تقوية أمان قاعدة البيانات
--
-- كانت هناك ثغرة: جدول accounts (شجرة الحسابات المحاسبية) كان بدون RLS
-- وبدون أي سياسة، ومع صلاحيات anon الممنوحة افتراضياً في Supabase كان
-- أي زائر غير مسجّل يستطيع قراءة وتعديل وحذف شجرة الحسابات كاملة
-- (أرصدة، أكواد محاسبية، تسوية القيود).
--
-- الإصلاح:
--   ١) تشغيل RLS على accounts.
--   ٢) القراءة لكل مستخدم مسجّل (الواجهة تعرض أسماء الحسابات).
--   ٣) الكتابة للمالك فقط عبر دالة loma_user_role() الموجودة.
--   ٤) سدّ جدول نسخة احتياطية قديم كان مفتوحاً بالكامل.
-- ============================================================================

-- ١) جدول الحسابات المحاسبية
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accounts_read ON public.accounts;
CREATE POLICY accounts_read ON public.accounts
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS accounts_owner_write ON public.accounts;
CREATE POLICY accounts_owner_write ON public.accounts
  FOR ALL TO authenticated
  USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

-- ٢) جدول النسخة الاحتياطية القديم — لا وصول إطلاقاً
ALTER TABLE public.products_backup_catalog_2026_11 ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_no_access ON public.products_backup_catalog_2026_11;
CREATE POLICY backup_no_access ON public.products_backup_catalog_2026_11
  FOR ALL TO authenticated USING (false);

-- ٣) تنظيف صلاحيات الكتابة (طبقة ثانية فوق RLS)
--    ملاحظة: SELECT تبقى ممنوحة لـ anon على مستوى الجدول لأن Supabase
--    يمنحها صراحةً ولا يمكن سحبها بسهولة، لكن RLS تمنع فعلياً رؤية أي صف
--    (تم التحقق عملياً: SET ROLE anon → count(*) = 0).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.accounts FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.accounts FROM PUBLIC;
GRANT SELECT ON public.accounts TO authenticated;

-- ============================================================================
-- التحقق بعد التطبيق:
--   SELECT count(*) FROM accounts;           -- كـ anon  → 0
--   UPDATE accounts SET name='x' WHERE code='1130';  -- كـ seller → 0 صفوف
-- ============================================================================
