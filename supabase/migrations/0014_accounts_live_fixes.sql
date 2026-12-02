-- ===========================================================================
-- 0014 — تصحيحات شجرة الحسابات بعد التشغيل الفعلي
-- ===========================================================================
-- ما يلي هو الفرق (delta) بين ملف 0013 التصميمي والحالة المطبَّقة فعلاً على
-- قاعدة البيانات الحيّة. كل ما هنا طُبِّق على المشروع gveolvfdzxasfsjqxuub.
--
-- ملخص التغييرات:
--   1) توسيع قيود CHECK: حالات الفاتورة المرتجعة + مصير «إعادة تشغيل».
--   2) الرصيد الافتتاحي (مخزون + مديونية عملاء مقابل رأس المال) حتى لا تظهر
--      أرصدة المخزون سالبة بسبب المبيعات القديمة.
--   3) دوال الملخص/الشجرة أصبحت «تراكمية» لحسابات الميزانية (1xxx/2xxx/3xxx)
--      و«داخل الفترة» لحسابات الأرباح والخسائر (4xxx/5xxx).
--   4) إصلاح خطأ 42702 (عمود id ملتبس) داخل rpc_register_return.
--   5) إضافة rpc_employees_statements (كشف حساب لكل الموظفين دفعة واحدة).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1) القيود
-- ---------------------------------------------------------------------------
ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_status_check;
ALTER TABLE public.sales ADD CONSTRAINT sales_status_check
  CHECK (status IN ('completed', 'suspended', 'voided', 'returned', 'partially_returned'));

ALTER TABLE public.returns DROP CONSTRAINT IF EXISTS returns_disposition_check;
ALTER TABLE public.returns ADD CONSTRAINT returns_disposition_check
  CHECK (disposition IN ('stock', 'waste', 'reuse'));

-- ---------------------------------------------------------------------------
-- 2) الرصيد الافتتاحي
--    المخزون = قيمة المخزون الحالية + تكلفة البضاعة المباعة سابقاً
--    مديونية العملاء = مجموع ما حُصِّل سابقاً بلا فاتورة آجلة في الدفتر
--    الطرف الآخر: رأس المال (3100)
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_inv numeric; v_rec numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE source_type = 'opening') THEN
    RETURN;
  END IF;

  SELECT (SELECT round(sum(p.stock * COALESCE(NULLIF(p.avg_cost, 0), p.price_cost, 0))::numeric, 2)
            FROM public.products p
           WHERE COALESCE(p.archived, false) = false)
       + (SELECT COALESCE(sum(l.debit), 0) FROM public.ledger_entries l WHERE l.account_code = '5100')
    INTO v_inv;

  SELECT COALESCE(sum(l.credit), 0) INTO v_rec
    FROM public.ledger_entries l WHERE l.account_code = '1140';

  PERFORM public.loma_ledger_post(
    'opening', '00000000-0000-0000-0000-000000000013'::uuid, DATE '2026-10-01',
    jsonb_build_array(
      jsonb_build_object('code', '1120', 'debit', v_inv, 'description', 'رصيد افتتاحي — مخزون المنتجات'),
      jsonb_build_object('code', '1140', 'debit', v_rec, 'description', 'رصيد افتتاحي — مديونية عملاء سابقة'),
      jsonb_build_object('code', '3100', 'credit', v_inv + v_rec, 'description', 'رصيد افتتاحي — رأس المال')
    ), 'الرصيد الافتتاحي للنظام');
END $$;

-- ---------------------------------------------------------------------------
-- 3) ملخص الحسابات (تراكمي للميزانية + الفترة للأرباح والخسائر)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_accounts_summary(p_from date, p_to date)
RETURNS TABLE(from_date date, to_date date, sales_revenue numeric, sales_returns numeric, net_revenue numeric, cogs numeric, waste numeric, salaries numeric, bonuses numeric, other_income numeric, operating_expenses numeric, gross_profit numeric, total_expenses numeric, net_profit numeric, cash_balance numeric, receivables numeric, payables numeric, inventory_value numeric, employee_advances numeric, salaries_due numeric, entries_count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_role text := public.loma_user_role();
        v_from date := COALESCE(p_from, date_trunc('month', CURRENT_DATE)::date);
        v_to date := COALESCE(p_to, CURRENT_DATE);
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'ملخص الحسابات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH pl AS (
    SELECT l.account_code AS code, SUM(l.debit) AS d, SUM(l.credit) AS c
      FROM public.ledger_entries l
     WHERE l.entry_date BETWEEN v_from AND v_to
     GROUP BY l.account_code
  ), cum AS (
    SELECT l.account_code AS code, SUM(l.debit) AS d, SUM(l.credit) AS c
      FROM public.ledger_entries l
     WHERE l.entry_date <= v_to
       AND left(l.account_code, 1) IN ('1', '2', '3')
     GROUP BY l.account_code
  ), pl_amt AS (
    SELECT a.code, a.nature,
           CASE WHEN a.nature = 'debit' THEN COALESCE(pl.d, 0) - COALESCE(pl.c, 0)
                ELSE COALESCE(pl.c, 0) - COALESCE(pl.d, 0) END AS amount
      FROM public.accounts a LEFT JOIN pl ON pl.code = a.code
  ), cum_amt AS (
    SELECT a.code, a.nature,
           CASE WHEN a.nature = 'debit' THEN COALESCE(cum.d, 0) - COALESCE(cum.c, 0)
                ELSE COALESCE(cum.c, 0) - COALESCE(cum.d, 0) END AS amount
      FROM public.accounts a LEFT JOIN cum ON cum.code = a.code
  ), k AS (
    SELECT
      COALESCE((SELECT amount FROM pl_amt WHERE code = '4100'), 0) AS rev,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '4200'), 0) AS ret,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '4110'), 0)
        + COALESCE((SELECT amount FROM pl_amt WHERE code = '4120'), 0) AS other,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '5100'), 0) AS cogs,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '5200'), 0) AS waste,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '5300'), 0) AS sal,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '5310'), 0) AS bon,
      COALESCE((SELECT amount FROM pl_amt WHERE code = '5400'), 0) AS opex
  )
  SELECT v_from, v_to,
    k.rev, k.ret, k.rev - k.ret,
    k.cogs, k.waste, k.sal, k.bon, k.other, k.opex,
    (k.rev - k.ret) - k.cogs,
    k.cogs + k.waste + k.sal + k.bon + k.opex,
    (k.rev - k.ret + k.other) - (k.cogs + k.waste + k.sal + k.bon + k.opex),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '1130'), 0),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '1140'), 0),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '2100'), 0),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '1110'), 0)
      + COALESCE((SELECT amount FROM cum_amt WHERE code = '1120'), 0),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '1150'), 0),
    COALESCE((SELECT amount FROM cum_amt WHERE code = '2110'), 0),
    (SELECT count(*) FROM public.ledger_entries l WHERE l.entry_date BETWEEN v_from AND v_to)
  FROM k;
END; $$;

GRANT EXECUTE ON FUNCTION public.rpc_accounts_summary(date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4) شجرة الحسابات بالأرصدة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_accounts_overview(p_from date, p_to date)
RETURNS TABLE(code text, name text, kind text, nature text, parent_code text, sort_order integer, debit numeric, credit numeric, balance numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_role text := public.loma_user_role();
        v_from date := COALESCE(p_from, date_trunc('month', CURRENT_DATE)::date);
        v_to date := COALESCE(p_to, CURRENT_DATE);
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'شجرة الحسابات للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH pl AS (
    SELECT l.account_code AS code, SUM(l.debit) AS d, SUM(l.credit) AS c
      FROM public.ledger_entries l
     WHERE l.entry_date BETWEEN v_from AND v_to
     GROUP BY l.account_code
  ), cum AS (
    SELECT l.account_code AS code, SUM(l.debit) AS d, SUM(l.credit) AS c
      FROM public.ledger_entries l
     WHERE l.entry_date <= v_to AND left(l.account_code, 1) IN ('1', '2', '3')
     GROUP BY l.account_code
  ), sums AS (
    SELECT a.code, a.name, a.kind, a.nature, a.parent_code, a.sort_order,
           CASE WHEN left(a.code, 1) IN ('1', '2', '3') THEN COALESCE(cum.d, 0) ELSE COALESCE(pl.d, 0) END AS d,
           CASE WHEN left(a.code, 1) IN ('1', '2', '3') THEN COALESCE(cum.c, 0) ELSE COALESCE(pl.c, 0) END AS c
      FROM public.accounts a
      LEFT JOIN pl ON pl.code = a.code
      LEFT JOIN cum ON cum.code = a.code
  )
  SELECT s.code, s.name, s.kind, s.nature, s.parent_code, s.sort_order, s.d, s.c,
         CASE WHEN s.nature = 'debit' THEN s.d - s.c ELSE s.c - s.d END
    FROM sums s ORDER BY s.code;
END; $$;

GRANT EXECUTE ON FUNCTION public.rpc_accounts_overview(date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5) كشف حساب كل الموظفين دفعة واحدة (لتبويب «حسابات الموظفين»)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_employees_statements()
RETURNS TABLE(
  employee_id uuid, full_name text, job_title text, salary_type text, salary_amount numeric,
  bonuses_total numeric, deductions_total numeric,
  advances_total numeric, advances_settled numeric, advances_open numeric,
  payroll_accrued numeric, payroll_paid numeric, payroll_remaining numeric, payroll_status text,
  net_due numeric, last_paid_at timestamptz, open_adjustments bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE v_role text := public.loma_user_role();
BEGIN
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'حسابات الموظفين للمالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT e.id, e.full_name, e.job_title, e.salary_type, e.salary_amount,
    COALESCE((SELECT SUM(a.amount) FROM public.employee_adjustments a
               WHERE a.employee_id = e.id AND a.kind = 'bonus' AND a.status <> 'cancelled'), 0),
    COALESCE((SELECT SUM(a.amount) FROM public.employee_adjustments a
               WHERE a.employee_id = e.id AND a.kind = 'deduction' AND a.status <> 'cancelled'), 0),
    COALESCE((SELECT SUM(a.amount) FROM public.employee_adjustments a
               WHERE a.employee_id = e.id AND a.kind = 'advance' AND a.status <> 'cancelled'), 0),
    COALESCE((SELECT SUM(a.settled_amount) FROM public.employee_adjustments a
               WHERE a.employee_id = e.id AND a.kind = 'advance'), 0),
    COALESCE((SELECT SUM(a.amount - a.settled_amount) FROM public.employee_adjustments a
               WHERE a.employee_id = e.id AND a.kind = 'advance' AND a.status <> 'cancelled'), 0),
    COALESCE((SELECT SUM(pp.net) FROM public.payroll_payments pp WHERE pp.employee_id = e.id), 0),
    COALESCE((SELECT SUM(pp.paid_amount) FROM public.payroll_payments pp
               WHERE pp.employee_id = e.id AND pp.status = 'paid'), 0),
    COALESCE((SELECT SUM(pp.net - pp.paid_amount) FROM public.payroll_payments pp
               WHERE pp.employee_id = e.id AND pp.status = 'unpaid'), 0),
    CASE
      WHEN COALESCE((SELECT SUM(pp.net) FROM public.payroll_payments pp WHERE pp.employee_id = e.id), 0) = 0 THEN 'none'
      WHEN COALESCE((SELECT SUM(pp.net - pp.paid_amount) FROM public.payroll_payments pp
                      WHERE pp.employee_id = e.id AND pp.status = 'unpaid'), 0) = 0 THEN 'paid'
      WHEN COALESCE((SELECT SUM(pp.paid_amount) FROM public.payroll_payments pp
                      WHERE pp.employee_id = e.id), 0) = 0 THEN 'unpaid'
      ELSE 'partial' END,
    COALESCE((SELECT SUM(pp.net - pp.paid_amount) FROM public.payroll_payments pp
               WHERE pp.employee_id = e.id AND pp.status = 'unpaid'), 0)
      - COALESCE((SELECT SUM(a.amount - a.settled_amount) FROM public.employee_adjustments a
                   WHERE a.employee_id = e.id AND a.kind = 'advance' AND a.status <> 'cancelled'), 0),
    (SELECT MAX(pp.paid_at) FROM public.payroll_payments pp WHERE pp.employee_id = e.id),
    (SELECT count(*) FROM public.employee_adjustments a WHERE a.employee_id = e.id AND a.status = 'open')
   FROM public.employees e ORDER BY e.full_name;
END; $$;

GRANT EXECUTE ON FUNCTION public.rpc_employees_statements() TO authenticated;

-- ---------------------------------------------------------------------------
-- 6) إصلاح rpc_register_return: العمود id كان ملتبساً مع عمود الإخراج id
--    (النسخة الكاملة موجودة في 0013؛ هذا التعريف يستبدلها بالنسخة المصححة)
--    الإصلاح: تأهيل العمود باسم الجدول داخل UPDATE sale_items.
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_register_return'
   LIMIT 1;

  IF v_src IS NULL THEN
    RETURN;
  END IF;

  v_src := replace(v_src, 'UPDATE public.sale_items SET returned_qty',
                          'UPDATE public.sale_items si SET returned_qty');
  v_src := replace(v_src, 'COALESCE(returned_qty,0) + v_qty WHERE id = v_si.id',
                          'COALESCE(si.returned_qty,0) + v_qty WHERE si.id = v_si.id');

  EXECUTE 'CREATE OR REPLACE FUNCTION public.rpc_register_return(p_sale_id uuid, p_customer_name text, p_customer_phone text, p_reason text, p_disposition text, p_refund_method text, p_note text, p_items jsonb) RETURNS TABLE(id uuid, return_no bigint, return_total numeric) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$'
    || v_src || '$fn$';
END $$;

-- ---------------------------------------------------------------------------
-- 7) منع احتساب مرتب نفس الفترة مرتين لنفس الموظف
--    (رسالة عربية واضحة بدل خطأ قيد فريد)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_payroll_no_dup()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payroll_payments p
              WHERE p.employee_id = NEW.employee_id
                AND p.period_from = NEW.period_from
                AND p.period_to = NEW.period_to
                AND p.id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'تم احتساب مرتب هذه الفترة لهذا الموظف بالفعل — غيّر الفترة أو استخدم سجل الرواتب للصرف';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_payroll_no_dup ON public.payroll_payments;
CREATE TRIGGER trg_payroll_no_dup BEFORE INSERT ON public.payroll_payments
FOR EACH ROW EXECUTE FUNCTION public.loma_payroll_no_dup();
