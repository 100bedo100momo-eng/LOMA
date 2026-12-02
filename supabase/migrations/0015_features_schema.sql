-- 0015 — طبقة البيانات لسبع ميزات (حضور متعدد · ساعات شهرية · صرف بالساعة · تركيبات · تصنيفات مصاريف · تسريح)
-- آمنة للتشغيل أكثر من مرة (IF NOT EXISTS / ON CONFLICT DO NOTHING) ولا تمسح أي بيانات.

/* ============================================================
 * 1) الموظفون: حالة التسريح ونظام الساعات
 * ==========================================================*/
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS terminated_at date;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_reason text;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS hours_mode text NOT NULL DEFAULT 'daily';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS monthly_hours numeric NOT NULL DEFAULT 208;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_status_check') THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_status_check CHECK (status IN ('active', 'terminated'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_hours_mode_check') THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_hours_mode_check CHECK (hours_mode IN ('daily', 'monthly'));
  END IF;
END $$;

/* ============================================================
 * 2) جلسات الحضور — أكثر من دخول/خروج في اليوم
 * ==========================================================*/
CREATE TABLE IF NOT EXISTS public.attendance_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  work_date date NOT NULL DEFAULT CURRENT_DATE,
  check_in timestamptz NOT NULL DEFAULT now(),
  check_out timestamptz,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_sessions_range_check CHECK (check_out IS NULL OR check_out > check_in)
);

CREATE INDEX IF NOT EXISTS attendance_sessions_emp_day_idx
  ON public.attendance_sessions (employee_id, work_date);

ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attendance_sessions_owner_all ON public.attendance_sessions;
CREATE POLICY attendance_sessions_owner_all ON public.attendance_sessions
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS attendance_sessions_self_read ON public.attendance_sessions;
CREATE POLICY attendance_sessions_self_read ON public.attendance_sessions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.employees e
       WHERE e.id = attendance_sessions.employee_id AND e.profile_id = auth.uid()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_sessions TO authenticated;

/* ترحيل سجلات الحضور القديمة (صف واحد/يوم) إلى جلسات — لا يُكرر */
INSERT INTO public.attendance_sessions (employee_id, work_date, check_in, check_out, note, created_by, created_at)
SELECT a.employee_id, a.work_date, a.check_in, a.check_out, a.note, a.created_by, a.created_at
  FROM public.attendance a
 WHERE a.check_in IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.attendance_sessions s
      WHERE s.employee_id = a.employee_id AND s.work_date = a.work_date
   );

/* ============================================================
 * 3) صرف مستحقات الساعات
 * ==========================================================*/
CREATE TABLE IF NOT EXISTS public.hourly_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  period_from date NOT NULL,
  period_to date NOT NULL,
  hours numeric NOT NULL,
  hourly_rate numeric NOT NULL,
  amount numeric NOT NULL,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hourly_payouts_unique UNIQUE (employee_id, period_from, period_to),
  CONSTRAINT hourly_payouts_amount_check CHECK (amount >= 0)
);

ALTER TABLE public.hourly_payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hourly_payouts_owner_all ON public.hourly_payouts;
CREATE POLICY hourly_payouts_owner_all ON public.hourly_payouts
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

DROP POLICY IF EXISTS hourly_payouts_self_read ON public.hourly_payouts;
CREATE POLICY hourly_payouts_self_read ON public.hourly_payouts
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.employees e
       WHERE e.id = hourly_payouts.employee_id AND e.profile_id = auth.uid()
    )
  );

GRANT SELECT ON public.hourly_payouts TO authenticated;

/* ============================================================
 * 4) تركيبات المنتجات (BOM)
 * ==========================================================*/
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_composite boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.product_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity numeric NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_components_unique UNIQUE (parent_id, component_id),
  CONSTRAINT product_components_not_self CHECK (parent_id <> component_id)
);

ALTER TABLE public.product_components ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_components_read ON public.product_components;
CREATE POLICY product_components_read ON public.product_components
  FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS product_components_owner_write ON public.product_components;
CREATE POLICY product_components_owner_write ON public.product_components
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

GRANT SELECT ON public.product_components TO authenticated;

-- منع تعديل رصيد المنتج المجمّع مباشرة (رصيده محسوب من المكوّنات)
CREATE OR REPLACE FUNCTION public.loma_block_composite_stock()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.is_composite AND NEW.stock IS DISTINCT FROM OLD.stock THEN
    RAISE EXCEPTION 'المنتج «%» مجمّع: رصيده بيتحسب من المكونات — اعمل الجرد/التعديل على المكونات', NEW.name;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_block_composite_stock ON public.products;
CREATE TRIGGER trg_block_composite_stock BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.loma_block_composite_stock();

/* ============================================================
 * 5) تصنيفات المصاريف المرتبطة بشجرة الحسابات
 * ==========================================================*/
INSERT INTO public.accounts (code, name, kind, nature, parent_code, sort_order)
VALUES
  ('1200', 'أصول ثابتة', 'asset', 'debit', '1000', 120),
  ('5410', 'مصاريف ثابتة', 'expense', 'debit', '5000', 541),
  ('5420', 'مصاريف متغيرة', 'expense', 'debit', '5000', 542),
  ('5430', 'مصاريف موارد (موردين)', 'expense', 'debit', '5000', 543),
  ('5440', 'مصاريف منتجات', 'expense', 'debit', '5000', 544),
  ('5450', 'مصاريف خامات', 'expense', 'debit', '5000', 545)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  account_code text NOT NULL REFERENCES public.accounts(code),
  kind text,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS category_id uuid
  REFERENCES public.expense_categories(id) ON DELETE SET NULL;

INSERT INTO public.expense_categories (name, account_code, kind, sort_order)
VALUES
  ('أصول', '1200', 'asset', 1),
  ('مصاريف ثابتة', '5410', 'fixed', 2),
  ('مصاريف متغيرة', '5420', 'variable', 3),
  ('مصاريف موارد (موردين)', '5430', 'suppliers', 4),
  ('مصاريف منتجات', '5440', 'products', 5),
  ('مصاريف خامات', '5450', 'raw', 6),
  ('مصاريف تشغيلية أخرى', '5400', 'other', 7)
ON CONFLICT (name) DO NOTHING;

ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS expense_categories_read ON public.expense_categories;
CREATE POLICY expense_categories_read ON public.expense_categories
  FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS expense_categories_owner_write ON public.expense_categories;
CREATE POLICY expense_categories_owner_write ON public.expense_categories
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');

GRANT SELECT ON public.expense_categories TO authenticated;
