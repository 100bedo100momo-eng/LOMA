-- ============================================================================
-- 0018 — توحيد كل توقيتات قاعدة البيانات على توقيت القاهرة
--
-- المشكلة: جلسات قاعدة البيانات تعمل بـ UTC، ولذلك:
--   ١) CURRENT_DATE يرجع تاريخ UTC → حضور الموظف بين منتصف الليل و٢ فجراً
--      يُسجَّل على اليوم السابق، وأي "اليوم" في التقارير يتأخر.
--   ٢) created_at::date في القيود المحاسبية يحوّل بـ UTC → فاتورة الساعة
--      ١١ مساءً القاهرة تُقيَّد على اليوم التالي.
--   ٣) date_trunc('month', CURRENT_DATE) يبدأ الشهر بحدود UTC.
--
-- الحل:
--   أ) تعيين المنطقة الزمنية لأدوار التطبيق، فتصبح كل جلسات PostgREST
--      بتوقيت القاهرة — وهذا يصلح CURRENT_DATE و date_trunc و ::date
--      في كل الدوال دفعةً واحدةً دون إعادة كتابتها.
--   ب) loma_today() بديل صريح للدوال الجديدة.
--   ج) تصحيح تواريخ القيود المحاسبية القائمة، وإعادة كتابة الدوال السبعة
--      التي كانت تحوّل created_at::date صراحةً.
-- ============================================================================

-- ١) اليوم بتوقيت القاهرة
CREATE OR REPLACE FUNCTION public.loma_today()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Africa/Cairo')::date;
$$;

GRANT EXECUTE ON FUNCTION public.loma_today() TO anon, authenticated, service_role;

-- ٢) المنطقة الزمنية الافتراضية
--    على مستوى القاعدة (يُطبَّق على كل اتصال جديد، ومنه اتصالات PostgREST)،
--    وعلى مستوى الأدوار أيضاً كطبقة ثانية.
ALTER DATABASE postgres SET timezone = 'Africa/Cairo';
ALTER ROLE authenticator SET timezone = 'Africa/Cairo';
ALTER ROLE authenticated SET timezone = 'Africa/Cairo';
ALTER ROLE anon SET timezone = 'Africa/Cairo';

-- ٣) تصحيح تواريخ القيود القائمة (UTC -> القاهرة)
UPDATE public.ledger_entries le
   SET entry_date = (le.created_at AT TIME ZONE 'Africa/Cairo')::date
 WHERE le.entry_date <> (le.created_at AT TIME ZONE 'Africa/Cairo')::date;

-- ٤) الدوال التي كانت تحوّل created_at::date صراحةً

-- loma_post_sale
CREATE OR REPLACE FUNCTION public.loma_post_sale(p_sale_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_sale public.sales; v_cogs numeric := 0; v_net numeric := 0;
BEGIN
  SELECT * INTO v_sale FROM public.sales s WHERE s.id = p_sale_id;
  IF v_sale.id IS NULL THEN RETURN; END IF;
  IF v_sale.deleted_at IS NOT NULL OR v_sale.status = 'voided' THEN
    PERFORM public.loma_ledger_clear('sale', p_sale_id); RETURN;
  END IF;
  v_net := round(COALESCE(v_sale.total,0),2);
  SELECT COALESCE(SUM(round(COALESCE(si.unit_cost, p.avg_cost, 0) * si.quantity, 2)),0)
    INTO v_cogs FROM public.sale_items si LEFT JOIN public.products p ON p.id = si.product_id
   WHERE si.sale_id = p_sale_id;
  PERFORM public.loma_ledger_post('sale', p_sale_id, (v_sale.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code', CASE WHEN v_sale.is_credit THEN '1140' ELSE '1130' END, 'debit', v_net, 'credit', 0, 'description', 'فاتورة بيع #' || v_sale.invoice_no),
    jsonb_build_object('code', '4100', 'debit', 0, 'credit', v_net, 'description', 'إيراد فاتورة #' || v_sale.invoice_no),
    jsonb_build_object('code', '5100', 'debit', v_cogs, 'credit', 0, 'description', 'تكلفة فاتورة #' || v_sale.invoice_no),
    jsonb_build_object('code', '1120', 'debit', 0, 'credit', v_cogs, 'description', 'صرف مخزون فاتورة #' || v_sale.invoice_no)
  ), 'فاتورة بيع #' || v_sale.invoice_no);
END; $function$;

-- loma_post_return
CREATE OR REPLACE FUNCTION public.loma_post_return(p_return_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_ret public.returns; v_total numeric := 0; v_cost numeric := 0;
BEGIN
  SELECT * INTO v_ret FROM public.returns r WHERE r.id = p_return_id;
  IF v_ret.id IS NULL THEN RETURN; END IF;
  IF v_ret.deleted_at IS NOT NULL THEN PERFORM public.loma_ledger_clear('return', p_return_id); RETURN; END IF;
  SELECT COALESCE(SUM(ri.amount),0) INTO v_total FROM public.return_items ri WHERE ri.return_id = p_return_id;
  SELECT COALESCE(SUM(round(COALESCE(p.avg_cost,0) * ri.quantity, 2)),0) INTO v_cost
    FROM public.return_items ri LEFT JOIN public.products p ON p.id = ri.product_id WHERE ri.return_id = p_return_id;
  PERFORM public.loma_ledger_post('return', p_return_id, (v_ret.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code', '4200', 'debit', v_total, 'credit', 0, 'description', 'مرتجع #' || v_ret.return_no),
    jsonb_build_object('code', CASE WHEN v_ret.refund_method = 'credit' THEN '1140' ELSE '1130' END, 'debit', 0, 'credit', v_total, 'description', 'استرداد مرتجع #' || v_ret.return_no),
    CASE WHEN v_ret.disposition IN ('stock','reuse')
      THEN jsonb_build_object('code', '1120', 'debit', v_cost, 'credit', 0, 'description', 'إعادة مرتجع للمخزون #' || v_ret.return_no)
      ELSE jsonb_build_object('code', '5200', 'debit', v_cost, 'credit', 0, 'description', 'هالك مرتجع #' || v_ret.return_no) END,
    jsonb_build_object('code', '5100', 'debit', 0, 'credit', v_cost, 'description', 'عكس تكلفة مرتجع #' || v_ret.return_no)
  ), 'مرتجع #' || v_ret.return_no);
END; $function$;

-- loma_post_purchase
CREATE OR REPLACE FUNCTION public.loma_post_purchase(p_purchase_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_pur public.purchases; v_total numeric; v_paid numeric;
BEGIN
  SELECT * INTO v_pur FROM public.purchases p WHERE p.id = p_purchase_id;
  IF v_pur.id IS NULL THEN RETURN; END IF;
  IF v_pur.deleted_at IS NOT NULL OR COALESCE(v_pur.status,'draft') NOT IN ('received','completed','paid','partial') THEN
    PERFORM public.loma_ledger_clear('purchase', p_purchase_id); RETURN;
  END IF;
  v_total := round(COALESCE(v_pur.total,0),2);
  v_paid := round(COALESCE(v_pur.paid_amount,0),2);
  PERFORM public.loma_ledger_post('purchase', p_purchase_id, (v_pur.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code','1110','debit',v_total,'credit',0,'description','توريد #' || v_pur.invoice_no),
    jsonb_build_object('code','1130','debit',0,'credit',v_paid,'description','سداد توريد #' || v_pur.invoice_no),
    jsonb_build_object('code','2100','debit',0,'credit',round(v_total - v_paid,2),'description','متبقي توريد #' || v_pur.invoice_no)
  ), 'توريد #' || v_pur.invoice_no);
END; $function$;

-- loma_post_expense
CREATE OR REPLACE FUNCTION public.loma_post_expense(p_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_exp public.expenses; v_code text;
BEGIN
  SELECT * INTO v_exp FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_exp.id IS NULL THEN RETURN; END IF;
  IF v_exp.deleted_at IS NOT NULL THEN PERFORM public.loma_ledger_clear('expense', p_expense_id); RETURN; END IF;
  SELECT COALESCE((SELECT ec.account_code FROM public.expense_categories ec WHERE ec.id = v_exp.category_id),
                  (SELECT ec.account_code FROM public.expense_categories ec WHERE ec.name = v_exp.category),
                  '5400') INTO v_code;
  PERFORM public.loma_ledger_post('expense', p_expense_id, (v_exp.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code', v_code, 'debit', round(v_exp.amount,2), 'credit', 0,
                       'description', 'مصروف: ' || COALESCE(v_exp.category,'متنوع')),
    jsonb_build_object('code','1130','debit',0,'credit',round(v_exp.amount,2),
                       'description','دفع مصروف: ' || COALESCE(v_exp.category,'متنوع'))
  ), 'مصروف: ' || COALESCE(v_exp.category,'متنوع'));
END; $function$;

-- loma_post_collection
CREATE OR REPLACE FUNCTION public.loma_post_collection(p_collection_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_col public.collections;
BEGIN
  SELECT * INTO v_col FROM public.collections c WHERE c.id = p_collection_id;
  IF v_col.id IS NULL THEN RETURN; END IF;
  PERFORM public.loma_ledger_post('collection', p_collection_id, (v_col.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code','1130','debit',round(v_col.amount,2),'credit',0,'description','تحصيل من ' || COALESCE(v_col.customer_name,'عميل')),
    jsonb_build_object('code','1140','debit',0,'credit',round(v_col.amount,2),'description','تسوية مديونية ' || COALESCE(v_col.customer_name,'عميل'))
  ), 'تحصيل ' || COALESCE(v_col.collection_no,''));
END; $function$;

-- loma_post_payroll
CREATE OR REPLACE FUNCTION public.loma_post_payroll(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_pp public.payroll_payments; v_base numeric; v_lines jsonb; v_unpaid numeric;
BEGIN
  SELECT * INTO v_pp FROM public.payroll_payments pp WHERE pp.id = p_id;
  IF v_pp.id IS NULL THEN RETURN; END IF;
  v_base := round(COALESCE(v_pp.gross,0) - COALESCE(v_pp.absence_deduction,0), 2);
  v_unpaid := CASE WHEN v_pp.status = 'paid' THEN round(v_pp.net - v_pp.paid_amount, 2) ELSE round(v_pp.net, 2) END;
  v_lines := jsonb_build_array(
    jsonb_build_object('code','5300','debit',v_base,'credit',0,'description','مرتب مستحق'),
    jsonb_build_object('code','5310','debit',v_pp.bonuses,'credit',0,'description','مكافآت ضمن المرتب'),
    jsonb_build_object('code','1150','debit',0,'credit',v_pp.advances,'description','خصم سلف من المرتب'),
    jsonb_build_object('code','4110','debit',0,'credit',v_pp.deductions,'description','خصومات من المرتب'),
    CASE WHEN v_pp.status = 'paid'
      THEN jsonb_build_object('code','1130','debit',0,'credit',v_pp.paid_amount,'description','صرف نقدي للمرتب')
      ELSE jsonb_build_object('code','2110','debit',0,'credit',v_pp.net,'description','مرتب غير مدفوع')
    END
  );
  IF v_pp.status = 'paid' AND v_unpaid > 0 THEN
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('code','2110','debit',0,'credit',v_unpaid,'description','باقي غير مدفوع'));
  END IF;
  PERFORM public.loma_ledger_post('payroll', v_pp.id, COALESCE((v_pp.paid_at AT TIME ZONE 'Africa/Cairo')::date, (v_pp.created_at AT TIME ZONE 'Africa/Cairo')::date), v_lines, 'مرتب');
END; $function$;

-- loma_post_hourly_payout
CREATE OR REPLACE FUNCTION public.loma_post_hourly_payout(p_payout_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_p public.hourly_payouts;
BEGIN
  SELECT * INTO v_p FROM public.hourly_payouts x WHERE x.id = p_payout_id;
  IF v_p.id IS NULL THEN RETURN; END IF;
  PERFORM public.loma_ledger_post('hourly_payout', v_p.id, (v_p.created_at AT TIME ZONE 'Africa/Cairo')::date, jsonb_build_array(
    jsonb_build_object('code','5300','debit',round(v_p.amount,2),'credit',0,'description','أجر ساعات فعلية'),
    jsonb_build_object('code','1130','debit',0,'credit',round(v_p.amount,2),'description','صرف أجر بالساعة')
  ), 'أجر بالساعة');
END; $function$;


GRANT EXECUTE ON FUNCTION public.loma_post_sale(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_return(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_purchase(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_expense(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_collection(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_payroll(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.loma_post_hourly_payout(uuid) TO service_role;
