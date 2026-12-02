-- 0013 — شجرة الحسابات + دفتر اليومية + حسابات الموظفين (سلف/خصم/مكافأة) + ترحيل تلقائي
-- يبني فوق 0001..0012

BEGIN;

-- ===========================================================================
-- 1) شجرة الحسابات
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.accounts (
  code        text PRIMARY KEY,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'revenue', 'expense', 'contra')),
  nature      text NOT NULL CHECK (nature IN ('debit', 'credit')),
  parent_code text REFERENCES public.accounts(code) ON DELETE SET NULL,
  is_system   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.accounts (code, name, kind, nature, parent_code, sort_order) VALUES
  ('1000', 'الأصول', 'asset', 'debit', NULL, 10),
  ('1100', 'المخزون', 'asset', 'debit', '1000', 11),
  ('1110', 'مخزون المواد الخام', 'asset', 'debit', '1100', 12),
  ('1120', 'مخزون المنتجات الجاهزة', 'asset', 'debit', '1100', 13),
  ('1130', 'الصندوق (النقدية)', 'asset', 'debit', '1000', 14),
  ('1140', 'مديونية العملاء', 'asset', 'debit', '1000', 15),
  ('1150', 'سلف الموظفين', 'asset', 'debit', '1000', 16),
  ('2000', 'الالتزامات', 'liability', 'credit', NULL, 20),
  ('2100', 'الموردون', 'liability', 'credit', '2000', 21),
  ('2110', 'رواتب مستحقة للموظفين', 'liability', 'credit', '2000', 22),
  ('3000', 'حقوق الملكية', 'equity', 'credit', NULL, 30),
  ('3100', 'رأس المال', 'equity', 'credit', '3000', 31),
  ('3200', 'أرباح محتجزة', 'equity', 'credit', '3000', 32),
  ('4000', 'الإيرادات', 'revenue', 'credit', NULL, 40),
  ('4100', 'إيرادات المبيعات', 'revenue', 'credit', '4000', 41),
  ('4110', 'خصومات الموظفين', 'revenue', 'credit', '4000', 42),
  ('4120', 'إيرادات أخرى', 'revenue', 'credit', '4000', 43),
  ('4200', 'مردودات المبيعات', 'contra', 'debit', '4000', 44),
  ('5000', 'التكاليف والمصروفات', 'expense', 'debit', NULL, 50),
  ('5100', 'تكلفة البضاعة المباعة', 'expense', 'debit', '5000', 51),
  ('5200', 'الهالك والتالف', 'expense', 'debit', '5000', 52),
  ('5300', 'الرواتب والأجور', 'expense', 'debit', '5000', 53),
  ('5310', 'مكافآت الموظفين', 'expense', 'debit', '5000', 54),
  ('5400', 'مصروفات تشغيلية', 'expense', 'debit', '5000', 55)
ON CONFLICT (code) DO UPDATE
  SET name = EXCLUDED.name, kind = EXCLUDED.kind, nature = EXCLUDED.nature,
      parent_code = EXCLUDED.parent_code, sort_order = EXCLUDED.sort_order;

-- ===========================================================================
-- 2) دفتر اليومية
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.ledger_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_date  date NOT NULL DEFAULT CURRENT_DATE,
  account_code text NOT NULL REFERENCES public.accounts(code),
  debit       numeric(14,2) NOT NULL DEFAULT 0,
  credit      numeric(14,2) NOT NULL DEFAULT 0,
  source_type text NOT NULL,
  source_id   uuid,
  description text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_amount_ck CHECK (debit >= 0 AND credit >= 0 AND (debit > 0 OR credit > 0))
);

CREATE INDEX IF NOT EXISTS ledger_source_idx ON public.ledger_entries (source_type, source_id);
CREATE INDEX IF NOT EXISTS ledger_account_idx ON public.ledger_entries (account_code, entry_date);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_seed_once
  ON public.ledger_entries (source_type, account_code)
  WHERE source_type = 'opening';

ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ledger_owner_read ON public.ledger_entries;
CREATE POLICY ledger_owner_read ON public.ledger_entries
  FOR SELECT USING (public.loma_user_role() = 'owner');

-- ===========================================================================
-- 3) محرّك الترحيل
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.loma_ledger_clear(p_source_type text, p_source_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  DELETE FROM public.ledger_entries
   WHERE source_type = p_source_type AND source_id = p_source_id;
$$;

/**
 * يكتب قيداً مزدوجاً متوازناً.
 * p_lines = [{ code, debit, credit, description }]
 */
CREATE OR REPLACE FUNCTION public.loma_ledger_post(
  p_source_type text,
  p_source_id   uuid,
  p_entry_date  date,
  p_lines       jsonb,
  p_description text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_line jsonb;
  v_debit numeric := 0;
  v_credit numeric := 0;
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RETURN;
  END IF;

  PERFORM public.loma_ledger_clear(p_source_type, p_source_id);

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    IF COALESCE((v_line->>'debit')::numeric, 0) = 0
       AND COALESCE((v_line->>'credit')::numeric, 0) = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.ledger_entries
      (entry_date, account_code, debit, credit, source_type, source_id, description, created_by)
    VALUES
      (COALESCE(p_entry_date, CURRENT_DATE),
       v_line->>'code',
       round(COALESCE((v_line->>'debit')::numeric, 0), 2),
       round(COALESCE((v_line->>'credit')::numeric, 0), 2),
       p_source_type, p_source_id,
       COALESCE(v_line->>'description', p_description),
       auth.uid());

    v_debit  := v_debit  + round(COALESCE((v_line->>'debit')::numeric, 0), 2);
    v_credit := v_credit + round(COALESCE((v_line->>'credit')::numeric, 0), 2);
  END LOOP;

  IF round(v_debit, 2) <> round(v_credit, 2) THEN
    RAISE EXCEPTION 'قيد غير متوازن (مدين % / دائن %) لـ% %', v_debit, v_credit, p_source_type, p_source_id;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3.1 ترحيل فاتورة بيع
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_sale(p_sale_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_sale public.sales;
  v_cogs numeric := 0;
  v_net  numeric := 0;
BEGIN
  SELECT * INTO v_sale FROM public.sales s WHERE s.id = p_sale_id;
  IF v_sale.id IS NULL THEN RETURN; END IF;

  IF v_sale.deleted_at IS NOT NULL OR v_sale.status = 'voided' THEN
    PERFORM public.loma_ledger_clear('sale', p_sale_id);
    RETURN;
  END IF;

  v_net := round(COALESCE(v_sale.total, 0), 2);

  SELECT COALESCE(SUM(round(COALESCE(si.unit_cost, p.avg_cost, 0) * si.quantity, 2)), 0)
    INTO v_cogs
    FROM public.sale_items si
    LEFT JOIN public.products p ON p.id = si.product_id
   WHERE si.sale_id = p_sale_id;

  PERFORM public.loma_ledger_post('sale', p_sale_id, v_sale.created_at::date, jsonb_build_array(
    jsonb_build_object('code', CASE WHEN v_sale.is_credit THEN '1140' ELSE '1130' END,
                       'debit', v_net, 'credit', 0,
                       'description', 'فاتورة بيع #' || v_sale.invoice_no),
    jsonb_build_object('code', '4100', 'debit', 0, 'credit', v_net,
                       'description', 'إيراد فاتورة #' || v_sale.invoice_no),
    jsonb_build_object('code', '5100', 'debit', v_cogs, 'credit', 0,
                       'description', 'تكلفة فاتورة #' || v_sale.invoice_no),
    jsonb_build_object('code', '1120', 'debit', 0, 'credit', v_cogs,
                       'description', 'صرف مخزون فاتورة #' || v_sale.invoice_no)
  ), 'فاتورة بيع #' || v_sale.invoice_no);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3.2 ترحيل مرتجع
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_return(p_return_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_ret public.returns;
  v_total numeric := 0;
  v_cost  numeric := 0;
BEGIN
  SELECT * INTO v_ret FROM public.returns r WHERE r.id = p_return_id;
  IF v_ret.id IS NULL THEN RETURN; END IF;

  IF v_ret.deleted_at IS NOT NULL THEN
    PERFORM public.loma_ledger_clear('return', p_return_id);
    RETURN;
  END IF;

  SELECT COALESCE(SUM(ri.amount), 0) INTO v_total
    FROM public.return_items ri WHERE ri.return_id = p_return_id;

  SELECT COALESCE(SUM(round(COALESCE(p.avg_cost, 0) * ri.quantity, 2)), 0) INTO v_cost
    FROM public.return_items ri LEFT JOIN public.products p ON p.id = ri.product_id
   WHERE ri.return_id = p_return_id;

  PERFORM public.loma_ledger_post('return', p_return_id, v_ret.created_at::date, jsonb_build_array(
    jsonb_build_object('code', '4200', 'debit', v_total, 'credit', 0,
                       'description', 'مرتجع #' || v_ret.return_no),
    jsonb_build_object('code', CASE WHEN v_ret.refund_method = 'cash' THEN '1130' WHEN v_ret.refund_method = 'credit' THEN '1140' ELSE '1130' END,
                       'debit', 0, 'credit', v_total,
                       'description', 'استرداد مرتجع #' || v_ret.return_no),
    CASE WHEN v_ret.disposition IN ('stock', 'reuse')
      THEN jsonb_build_object('code', '1120', 'debit', v_cost, 'credit', 0,
                              'description', 'إعادة مرتجع للمخزون #' || v_ret.return_no)
      ELSE jsonb_build_object('code', '5200', 'debit', v_cost, 'credit', 0,
                              'description', 'هالك مرتجع #' || v_ret.return_no)
    END,
    jsonb_build_object('code', '5100', 'debit', 0, 'credit', v_cost,
                       'description', 'عكس تكلفة مرتجع #' || v_ret.return_no)
  ), 'مرتجع #' || v_ret.return_no);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3.3 ترحيل مشتريات / مصروفات / تحصيلات
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_purchase(p_purchase_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_pur public.purchases;
  v_total numeric;
  v_paid numeric;
BEGIN
  SELECT * INTO v_pur FROM public.purchases p WHERE p.id = p_purchase_id;
  IF v_pur.id IS NULL THEN RETURN; END IF;
  IF v_pur.deleted_at IS NOT NULL THEN
    PERFORM public.loma_ledger_clear('purchase', p_purchase_id);
    RETURN;
  END IF;
  IF COALESCE(v_pur.status, 'draft') NOT IN ('received', 'completed', 'paid', 'partial') THEN
    PERFORM public.loma_ledger_clear('purchase', p_purchase_id);
    RETURN;
  END IF;

  v_total := round(COALESCE(v_pur.total, 0), 2);
  v_paid  := round(COALESCE(v_pur.paid_amount, 0), 2);

  PERFORM public.loma_ledger_post('purchase', p_purchase_id, v_pur.created_at::date, jsonb_build_array(
    jsonb_build_object('code', '1110', 'debit', v_total, 'credit', 0,
                       'description', 'توريد #' || v_pur.invoice_no),
    jsonb_build_object('code', '1130', 'debit', 0, 'credit', v_paid,
                       'description', 'سداد توريد #' || v_pur.invoice_no),
    jsonb_build_object('code', '2100', 'debit', 0, 'credit', round(v_total - v_paid, 2),
                       'description', 'متبقي توريد #' || v_pur.invoice_no)
  ), 'توريد #' || v_pur.invoice_no);
END;
$$;

CREATE OR REPLACE FUNCTION public.loma_post_expense(p_expense_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_exp public.expenses;
BEGIN
  SELECT * INTO v_exp FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_exp.id IS NULL THEN RETURN; END IF;
  IF v_exp.deleted_at IS NOT NULL THEN
    PERFORM public.loma_ledger_clear('expense', p_expense_id);
    RETURN;
  END IF;

  PERFORM public.loma_ledger_post('expense', p_expense_id, v_exp.created_at::date, jsonb_build_array(
    jsonb_build_object('code', '5400', 'debit', round(v_exp.amount, 2), 'credit', 0,
                       'description', 'مصروف: ' || COALESCE(v_exp.category, 'متنوع')),
    jsonb_build_object('code', '1130', 'debit', 0, 'credit', round(v_exp.amount, 2),
                       'description', 'دفع مصروف: ' || COALESCE(v_exp.category, 'متنوع'))
  ), 'مصروف: ' || COALESCE(v_exp.category, 'متنوع'));
END;
$$;

CREATE OR REPLACE FUNCTION public.loma_post_collection(p_collection_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_col public.collections;
BEGIN
  SELECT * INTO v_col FROM public.collections c WHERE c.id = p_collection_id;
  IF v_col.id IS NULL THEN RETURN; END IF;

  PERFORM public.loma_ledger_post('collection', p_collection_id, v_col.created_at::date, jsonb_build_array(
    jsonb_build_object('code', '1130', 'debit', round(v_col.amount, 2), 'credit', 0,
                       'description', 'تحصيل من ' || COALESCE(v_col.customer_name, 'عميل')),
    jsonb_build_object('code', '1140', 'debit', 0, 'credit', round(v_col.amount, 2),
                       'description', 'تسوية مديونية ' || COALESCE(v_col.customer_name, 'عميل'))
  ), 'تحصيل ' || COALESCE(v_col.collection_no, ''));
END;
$$;

-- ---------------------------------------------------------------------------
-- 3.4 حسابات الموظفين: سلفة / خصم / مكافأة
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_adjustments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('advance', 'deduction', 'bonus')),
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  reason       text,
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  settled_amount numeric(14,2) NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'cancelled')),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS emp_adj_employee_idx ON public.employee_adjustments (employee_id, effective_date DESC);
ALTER TABLE public.employee_adjustments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS emp_adj_owner_all ON public.employee_adjustments;
CREATE POLICY emp_adj_owner_all ON public.employee_adjustments
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');
DROP POLICY IF EXISTS emp_adj_self_read ON public.employee_adjustments;
CREATE POLICY emp_adj_self_read ON public.employee_adjustments
  FOR SELECT USING (employee_id IN (SELECT e.id FROM public.employees e WHERE e.profile_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.loma_post_adjustment(p_adjustment_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_adj public.employee_adjustments;
BEGIN
  SELECT * INTO v_adj FROM public.employee_adjustments a WHERE a.id = p_adjustment_id;
  IF v_adj.id IS NULL OR v_adj.status = 'cancelled' THEN
    PERFORM public.loma_ledger_clear('employee_adjustment', p_adjustment_id);
    RETURN;
  END IF;

  IF v_adj.kind = 'advance' THEN
    PERFORM public.loma_ledger_post('employee_adjustment', p_adjustment_id, v_adj.effective_date, jsonb_build_array(
      jsonb_build_object('code', '1150', 'debit', v_adj.amount, 'credit', 0, 'description', 'سلفة موظف'),
      jsonb_build_object('code', '1130', 'debit', 0, 'credit', v_adj.amount, 'description', 'صرف سلفة نقداً')
    ), 'سلفة: ' || COALESCE(v_adj.reason, ''));
  ELSIF v_adj.kind = 'bonus' THEN
    PERFORM public.loma_ledger_post('employee_adjustment', p_adjustment_id, v_adj.effective_date, jsonb_build_array(
      jsonb_build_object('code', '5310', 'debit', v_adj.amount, 'credit', 0, 'description', 'مكافأة موظف'),
      jsonb_build_object('code', '2110', 'debit', 0, 'credit', v_adj.amount, 'description', 'مكافأة مستحقة')
    ), 'مكافأة: ' || COALESCE(v_adj.reason, ''));
  ELSE
    PERFORM public.loma_ledger_post('employee_adjustment', p_adjustment_id, v_adj.effective_date, jsonb_build_array(
      jsonb_build_object('code', '2110', 'debit', v_adj.amount, 'credit', 0, 'description', 'خصم على الموظف'),
      jsonb_build_object('code', '4110', 'debit', 0, 'credit', v_adj.amount, 'description', 'خصم من الراتب')
    ), 'خصم: ' || COALESCE(v_adj.reason, ''));
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3.5 الرواتب: استحقاق + صرف (يسدّد السلف تلقائياً)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  period_from   date NOT NULL,
  period_to     date NOT NULL,
  gross         numeric(14,2) NOT NULL DEFAULT 0,
  absence_deduction numeric(14,2) NOT NULL DEFAULT 0,
  bonuses       numeric(14,2) NOT NULL DEFAULT 0,
  deductions    numeric(14,2) NOT NULL DEFAULT 0,
  advances      numeric(14,2) NOT NULL DEFAULT 0,
  net           numeric(14,2) NOT NULL DEFAULT 0,
  paid_amount   numeric(14,2) NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid')),
  paid_at       timestamptz,
  note          text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payroll_emp_idx ON public.payroll_payments (employee_id, period_to DESC);
ALTER TABLE public.payroll_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payroll_owner_all ON public.payroll_payments;
CREATE POLICY payroll_owner_all ON public.payroll_payments
  FOR ALL USING (public.loma_user_role() = 'owner')
  WITH CHECK (public.loma_user_role() = 'owner');
DROP POLICY IF EXISTS payroll_self_read ON public.payroll_payments;
CREATE POLICY payroll_self_read ON public.payroll_payments
  FOR SELECT USING (employee_id IN (SELECT e.id FROM public.employees e WHERE e.profile_id = auth.uid()));

COMMIT;
