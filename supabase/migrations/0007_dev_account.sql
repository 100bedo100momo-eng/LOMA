-- ============================================================================
-- لوما — دعم الحسابات المخفية (حساب صيانة/دعم غير مرئي)
--
-- الهدف: أي ملف شخصي عليه hidden = true يكون **غير مرئي لأي مستخدم**،
--          حتى لو كان دوره owner، ويبقى مرئياً لصاحبه فقط:
--   • لا يظهر في /users ولا في قائمة الحضور/الأونلاين في /settings
--   • لا تظهر أي سجلات تدقيق باسمه في /audit أو لوحة النشاط
--   • لا يظهر في أي قائمة مستخدمين أو خرائط أسماء العاملين
--   • الحساب المخفي نفسه يرى كل شيء (لأنه حساب دعم كامل الصلاحيات)
--
-- ملاحظة أمنية: بيانات الدخول الخاصة بأي حساب مخفي **لا تُحفظ في المستودع**؛
-- تُنشأ الحسابات المخفية مباشرة في قاعدة البيانات (auth.users + profiles).
--
-- الإخفاء مطبّق في قاعدة البيانات (RLS) وليس في الواجهة فقط، فحتى لو نادى
-- أي مستخدم الـ API مباشرة لن يرى الحساب.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) عمود الإخفاء
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 2) دالة مساعدة (SECURITY DEFINER) لمعرفة إن كان المستخدم مخفياً
--    (المناداة من داخل سياسة RLS على profiles نفسها تُرشَّح بالسياسة،
--     لذلك نستخدم دالة definer تتجاوز RLS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_is_hidden_user(p_uid uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((SELECT hidden FROM public.profiles WHERE id = p_uid), false);
$$;

REVOKE ALL ON FUNCTION public.loma_is_hidden_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loma_is_hidden_user(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) دالة: هل المستخدم الحالي حساب مخفي؟
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_am_hidden()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((SELECT hidden FROM public.profiles WHERE id = auth.uid()), false);
$$;

REVOKE ALL ON FUNCTION public.loma_am_hidden() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loma_am_hidden() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3-ب) سياسات الملفات الشخصية
--   مهم: أي سياسة FOR ALL (SELECT ضمنها) تتحد بـ OR مع سياسة القراءة،
--   فكانت profiles_owner_write تُظهر الحساب المخفي. لذلك فُصلت لسياسات
--   INSERT/UPDATE/DELETE فقط، والقراءة تعتمد على profiles_self_read وحدها.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_owner_write" ON public.profiles;

DROP POLICY IF EXISTS "profiles_owner_insert" ON public.profiles;
CREATE POLICY "profiles_owner_insert" ON public.profiles
  FOR INSERT WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "profiles_owner_update" ON public.profiles;
CREATE POLICY "profiles_owner_update" ON public.profiles
  FOR UPDATE USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "profiles_owner_delete" ON public.profiles;
CREATE POLICY "profiles_owner_delete" ON public.profiles
  FOR DELETE USING (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS "profiles_self_read" ON public.profiles;
CREATE POLICY "profiles_self_read" ON public.profiles
  FOR SELECT USING (
    auth.uid() = id
    OR (
      public.loma_user_role() = 'owner'
      AND (hidden = false OR public.loma_am_hidden())
    )
  );

-- ---------------------------------------------------------------------------
-- 4) سجل التدقيق: لا تظهر عمليات الحساب المخفي لأحد
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "audit_owner_read" ON public.audit_logs;
CREATE POLICY "audit_owner_read" ON public.audit_logs
  FOR SELECT USING (
    public.loma_user_role() = 'owner'
    AND NOT public.loma_is_hidden_user(actor_id)
  );
