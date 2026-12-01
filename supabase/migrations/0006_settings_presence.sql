-- ============================================================================
-- 0006 — إعدادات المالك (الصلاحيات والخصائص) + الحضور والنشاط
--   * app_settings        : جدول إعدادات (key/value jsonb) — قراءة للجميع، كتابة للمالك
--   * profiles.last_seen_at / last_seen_path : نبضة حضور من التطبيق
--   * rpc_touch_presence  : تحديث حضور المستخدم الحالي
--   * rpc_save_settings   : حفظ إعدادات المالك مع تدقيق
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) جدول الإعدادات
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_settings_read" ON public.app_settings;
CREATE POLICY "app_settings_read" ON public.app_settings
  FOR SELECT USING (public.loma_user_role() IS NOT NULL);

DROP POLICY IF EXISTS "app_settings_owner_write" ON public.app_settings;
CREATE POLICY "app_settings_owner_write" ON public.app_settings
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

GRANT SELECT ON public.app_settings TO authenticated;
GRANT ALL ON public.app_settings TO service_role;

-- ---------------------------------------------------------------------------
-- 2) الحضور (آخر ظهور + آخر صفحة)
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen_at   timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen_path text;

CREATE OR REPLACE FUNCTION public.rpc_touch_presence(p_path text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.profiles
  SET last_seen_at = now(),
      last_seen_path = left(COALESCE(p_path, ''), 120)
  WHERE id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_touch_presence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_touch_presence(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) حفظ إعدادات المالك (مالك فقط + تدقيق)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_settings(
  p_permissions jsonb,
  p_features    jsonb,
  p_actor_id    uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_actor_id;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح: إعدادات الصلاحيات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS DISTINCT FROM p_actor_id THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.app_settings (key, value, updated_by, updated_at)
  VALUES ('permissions', COALESCE(p_permissions, '{}'::jsonb), p_actor_id, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = p_actor_id, updated_at = now();

  IF p_features IS NOT NULL THEN
    INSERT INTO public.app_settings (key, value, updated_by, updated_at)
    VALUES ('features', p_features, p_actor_id, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = p_actor_id, updated_at = now();
  END IF;

  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, details)
  VALUES (
    p_actor_id,
    (SELECT COALESCE(full_name, p_actor_id::text) FROM public.profiles WHERE id = p_actor_id),
    'settings_update', 'app_settings', NULL,
    jsonb_build_object('permissions', p_permissions, 'features', p_features)
  );

  RETURN jsonb_build_object('ok', true, 'saved_at', now());
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_save_settings(jsonb, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_save_settings(jsonb, jsonb, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4) القيم الافتراضية (نفس سلوك النظام الحالي)
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES (
  'permissions',
  '{
    "seller": {
      "cashier": true,
      "orders": true,
      "deliveries": true,
      "invoices": false,
      "invoice_new": true,
      "inventory": false,
      "products": false,
      "purchases": false,
      "suppliers": false,
      "expenses": true,
      "shifts": true,
      "reports": false,
      "customers": false,
      "password": true
    },
    "storekeeper": {
      "cashier": false,
      "orders": false,
      "deliveries": false,
      "invoices": false,
      "invoice_new": false,
      "inventory": true,
      "products": false,
      "purchases": false,
      "suppliers": false,
      "expenses": false,
      "shifts": false,
      "reports": false,
      "customers": false,
      "password": true
    }
  }'::jsonb
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_settings (key, value)
VALUES ('features', '{"quick_actions": true, "invoice_print": true, "presence": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;
