-- ============================================================================
-- 0023 — إصلاح تسجيل الدخول + إغلاق تنفيذ الدوال على anon
-- ============================================================================
-- خلفية: بعد تضييق الصلاحيات في 0022 سُحبت EXECUTE عن **كل** دوال rpc_*
-- بما فيها `rpc_login_resolve` التي تناديها صفحة الدخول قبل وجود جلسة،
-- فتعطّل تسجيل الدخول للجميع. وكذلك `rpc_set_user_password` صارت غير
-- متاحة عبر PostgREST، فتعطّل «تغيير كلمة المرور» للأرقام القصيرة.
--
-- الإصلاح:
--   ١) `rpc_login_resolve` وحدها تُمنح لـ anon (لا تكشف سوى البريد الداخلي
--      لرقم حساب فعّال — وهو ما تحتاجه الصفحة قبل الدخول).
--   ٢) بقية دوال rpc_* تبقى محجوبة عن anon.
--   ٣) `rpc_set_user_password` تبقى على service_role فقط (يستخدمها السيرفر
--      عبر مفتاح الخدمة، لا المتصفح).
--   ٤) توثيق كلمة مرور موحّدة لكل الحسابات عند الاستعادة.
-- ============================================================================

BEGIN;

-- 1) استثناء واحد مسموح لـ anon: تحويل رقم الدخول إلى بريد
GRANT EXECUTE ON FUNCTION public.rpc_login_resolve(text) TO anon;

-- 2) التأكد أن كل ما عدا ذلك محجوب عن anon (إعادة تطبيق مُحصّنة)
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname LIKE 'rpc\_%'
      AND p.proname <> 'rpc_login_resolve'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, PUBLIC', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;

-- 3) دالة كلمة المرور: خدمة فقط
REVOKE EXECUTE ON FUNCTION public.rpc_set_user_password(uuid, text) FROM anon, PUBLIC, authenticated;
GRANT  EXECUTE ON FUNCTION public.rpc_set_user_password(uuid, text) TO service_role;

COMMIT;

-- ---------------------------------------------------------------------------
-- 4) تقييد مخرجات دالة الدخول (لا تكشف معرّف المستخدم لزائر anon)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_login_resolve(p_login_no text)
RETURNS TABLE(email text, user_id uuid)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
  SELECT u.email, NULL::uuid AS user_id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.login_no = btrim(p_login_no)
    AND p.active = true
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
  LIMIT 1;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_login_resolve(text) TO anon;
