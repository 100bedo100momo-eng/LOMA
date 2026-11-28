-- ============================================================================
-- لوما — إصلاح حسابات Auth التجريبية (مدخل العدد 1001/1002/1003)
--
-- المشكلة: كانت حسابات المستخدمين تُزرع مباشرة عبر SQL بكلمة مرور bcrypt
-- دون الأعمدة البنيوية التي يتطلبها GoTrue (instance_id، created_at،
-- raw_app_meta_data، وأعمدة التوكنات). نتيجة ذلك أن GoTrue لم يكن يراها
-- ويُرجع "User not found" / "Database error loading user"، فكان الدخول يفشل
-- رغم صحة الهامش.
--
-- الإصلاح: تعيين هذه الأعمدة لتطابق نمط حسابات GoTrue الطبيعية، وضمان أن
-- كلمة المرور هي 4 أرقام (1234) بهامش bcrypt صالح يقبلها GoTrue.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) دالة مساعدة: تعيين كلمة مرور لأي مستخدم بـ hash bcrypt صالح
--    (تُستخدم من سكربت seed لحسابات 4 أرقام، لأن GoTrue يشترط 6 أحرف في
--    createUser/updateUserById، بينما sign-in لا يشترط ذلك)
--    ملاحظة: crypt/gen_salt موجودة في شيم extensions.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_set_user_password(p_uid uuid, p_password text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
  UPDATE auth.users
  SET encrypted_password = crypt(p_password, gen_salt('bf'::text)),
      updated_at = now()
  WHERE id = p_uid;
$$;

REVOKE ALL ON FUNCTION public.rpc_set_user_password(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_set_user_password(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2) إصلاح الحسابات التجريبية الثلاثة (بنية متوافقة + كلمة مرور 1234)
-- ---------------------------------------------------------------------------
UPDATE auth.users
SET aud = 'authenticated',
    role = 'authenticated',
    instance_id = '00000000-0000-0000-0000-000000000000',
    created_at = COALESCE(created_at, now()),
    updated_at = now(),
    raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb,
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || '{"email_verified":true}'::jsonb,
    confirmation_token = '',
    recovery_token = '',
    email_change_token_new = '',
    email_change_token_current = '',
    reauthentication_token = '',
    email_change = '',
    phone_change = '',
    encrypted_password = crypt('1234', gen_salt('bf'::text))
WHERE email IN ('owner@loma.local', 'seller@loma.local', 'storekeeper@loma.local');
