-- ============================================================================
-- استعادة كلمات المرور — يُشغَّل يدوياً من SQL Editor عند الحاجة
-- ============================================================================
-- يعيد كل الحسابات إلى كلمة مرور موحّدة معروفة (1234 بادئياً) مع ضمان:
--   • تأكيد البريد (email_confirmed_at)
--   • رفع أي حظر (banned_until = NULL)
--   • إلغاء أي حذف ناعم (deleted_at = NULL)
--   • إبقاء الحساب فعّالاً في profiles
--
-- بعد التشغيل: بدّل الأرقام من صفحة «تغيير كلمة المرور» بعد أول دخول.
-- غيّر القيمة في المتغيّر أدناه إن أردت رقماً آخر.
-- ============================================================================

DO $$
DECLARE
  v_password text := '1234';
  r record;
BEGIN
  FOR r IN
    SELECT u.id, p.login_no, p.role
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE p.active = true
  LOOP
    UPDATE auth.users
       SET encrypted_password = crypt(v_password, gen_salt('bf', 10)),
           email_confirmed_at = COALESCE(email_confirmed_at, now()),
           confirmation_sent_at = NULL,
           banned_until = NULL,
           deleted_at = NULL,
           updated_at = now()
     WHERE id = r.id;

    UPDATE public.profiles SET active = true WHERE id = r.id;

    RAISE NOTICE 'استُعيد: % (%)', r.login_no, r.role;
  END LOOP;
END $$;

-- تحقّق: كل حساب يجب أن يظهر PASS
SELECT p.login_no, p.role, p.active,
       (u.encrypted_password = crypt('1234', u.encrypted_password)) AS password_ok,
       (u.email_confirmed_at IS NOT NULL) AS confirmed,
       (u.banned_until IS NULL OR u.banned_until < now()) AS not_banned,
       (u.deleted_at IS NULL) AS not_deleted
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
ORDER BY p.login_no;
