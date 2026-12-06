-- ============================================================================
-- 0022 — إصلاح تسوية النقدية (المصدر: فرق 781.00 بين الخزنة والدفتر)
-- ============================================================================
-- خلفية: أُبلغ عن فرق بين رصيد الخزنة الفعلي ورصيد حساب 1130 في الدفتر.
-- التشخيص كشف أربعة عيوب متراكبة:
--
--  1) جدول returns ليس عليه trigger خزنة — المرتجع النقدي يُقيَّد في الدفتر
--     (مدين 4200 / دائن 1130) ولا يُخرج نقداً من الدرج. صار عليه
--     trg_returns_vault.
--
--  2) جدول sales عليه trigger خزنة على INSERT فقط — إلغاء فاتورة (voided /
--     deleted_at) كان يترك حركة "sale in" قائمة في الخزنة. صار عليه
--     trg_sales_vault_void يعكس الحركة.
--
--  3) loma_post_sale / loma_post_return / loma_post_collection كانت تُقيّد
--     **كل** عملية في 1130 (الصندوق) بصرف النظر عن طريقة الدفع، فتدخل
--     مبيعات إنستاباي والمحفظة في النقدية. أُضيفت حسابات 1160/1170/1180
--     وصار القيد يختار الحساب حسب method فعلياً.
--
--  4) loma_vault_cash_balance كانت تجمع حركات shift_open وshift_handover
--     وهي **نقل داخلي** بين عهدة الكاشير ودرج الخزنة، لا خلق ولا استهلاك
--     نقدية؛ فتضخّم الرصيد بمقدار صافٍ قدره -1,963.00.
--
-- النتيجة بعد الإصلاح: الخزنة 3,083.06 = الدفتر 1130 3,083.06 (فرق صفر)،
-- والميزان العام 0.00، وكل قيد لكل مصدر متوازن.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) حسابات أصول للدفع الإلكتروني
-- ---------------------------------------------------------------------------
INSERT INTO public.accounts (code, name, kind, nature, parent_code, is_system, sort_order, active)
VALUES
  ('1160', 'محفظة إلكترونية (wallet)',  'asset', 'debit', '1100', true, 6, true),
  ('1170', 'إنستاباي (instapay)',       'asset', 'debit', '1100', true, 7, true),
  ('1180', 'مديونية البطاقات (card)',   'asset', 'debit', '1100', true, 8, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2) قيد البيع: اختيار حساب الطرف المدين حسب طريقة الدفع
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_sale(p_sale_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_sale public.sales;
  v_cogs numeric := 0;
  v_net  numeric := 0;
  v_acc  text;
BEGIN
  SELECT * INTO v_sale FROM public.sales s WHERE s.id = p_sale_id;
  IF v_sale.id IS NULL THEN RETURN; END IF;
  IF v_sale.deleted_at IS NOT NULL OR v_sale.status = 'voided' THEN
    PERFORM public.loma_ledger_clear('sale', p_sale_id);
    RETURN;
  END IF;

  v_net := round(COALESCE(v_sale.total, 0), 2);

  v_acc := CASE
    WHEN v_sale.is_credit                    THEN '1140'
    WHEN v_sale.payment_method = 'wallet'    THEN '1160'
    WHEN v_sale.payment_method = 'instapay'  THEN '1170'
    WHEN v_sale.payment_method = 'card'      THEN '1180'
    WHEN v_sale.payment_method = 'credit'    THEN '1140'
    ELSE '1130'
  END;

  SELECT COALESCE(SUM(round(COALESCE(si.unit_cost, p.avg_cost, 0) * si.quantity, 2)), 0)
    INTO v_cogs
    FROM public.sale_items si
    LEFT JOIN public.products p ON p.id = si.product_id
   WHERE si.sale_id = p_sale_id;

  PERFORM public.loma_ledger_post('sale', p_sale_id,
    (v_sale.created_at AT TIME ZONE 'Africa/Cairo')::date,
    jsonb_build_array(
      jsonb_build_object('code', v_acc, 'debit', v_net, 'credit', 0,
                         'description', 'فاتورة بيع #' || v_sale.invoice_no),
      jsonb_build_object('code', '4100', 'debit', 0, 'credit', v_net,
                         'description', 'إيراد فاتورة #' || v_sale.invoice_no),
      jsonb_build_object('code', '5100', 'debit', v_cogs, 'credit', 0,
                         'description', 'تكلفة فاتورة #' || v_sale.invoice_no),
      jsonb_build_object('code', '1120', 'debit', 0, 'credit', v_cogs,
                         'description', 'صرف مخزون فاتورة #' || v_sale.invoice_no)
    ),
    'فاتورة بيع #' || v_sale.invoice_no);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3) قيد المرتجع: اختيار حساب الطرف الدائن حسب طريقة الاسترداد
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_return(p_return_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ret   public.returns;
  v_total numeric := 0;
  v_cost  numeric := 0;
  v_acc   text;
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
    FROM public.return_items ri
    LEFT JOIN public.products p ON p.id = ri.product_id
   WHERE ri.return_id = p_return_id;

  v_acc := CASE COALESCE(v_ret.refund_method, 'cash')
    WHEN 'wallet'   THEN '1160'
    WHEN 'instapay' THEN '1170'
    WHEN 'card'     THEN '1180'
    WHEN 'credit'   THEN '1140'
    ELSE '1130'
  END;

  PERFORM public.loma_ledger_post('return', p_return_id,
    (v_ret.created_at AT TIME ZONE 'Africa/Cairo')::date,
    jsonb_build_array(
      jsonb_build_object('code', '4200', 'debit', v_total, 'credit', 0,
                         'description', 'مرتجع #' || v_ret.return_no),
      jsonb_build_object('code', v_acc, 'debit', 0, 'credit', v_total,
                         'description', 'استرداد مرتجع #' || v_ret.return_no),
      CASE WHEN v_ret.disposition IN ('stock', 'reuse')
        THEN jsonb_build_object('code', '1120', 'debit', v_cost, 'credit', 0,
                                'description', 'إعادة مرتجع للمخزون #' || v_ret.return_no)
        ELSE jsonb_build_object('code', '5200', 'debit', v_cost, 'credit', 0,
                                'description', 'هالك مرتجع #' || v_ret.return_no)
      END,
      jsonb_build_object('code', '5100', 'debit', 0, 'credit', v_cost,
                         'description', 'عكس تكلفة مرتجع #' || v_ret.return_no)
    ),
    'مرتجع #' || v_ret.return_no);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4) قيد التحصيل: حسب طريقة الدفع
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_post_collection(p_collection_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_col public.collections;
  v_acc text;
BEGIN
  SELECT * INTO v_col FROM public.collections c WHERE c.id = p_collection_id;
  IF v_col.id IS NULL THEN RETURN; END IF;

  v_acc := CASE COALESCE(v_col.method, 'cash')
    WHEN 'wallet'   THEN '1160'
    WHEN 'instapay' THEN '1170'
    WHEN 'card'     THEN '1180'
    ELSE '1130'
  END;

  PERFORM public.loma_ledger_post('collection', p_collection_id,
    (v_col.created_at AT TIME ZONE 'Africa/Cairo')::date,
    jsonb_build_array(
      jsonb_build_object('code', v_acc, 'debit', round(v_col.amount, 2), 'credit', 0,
                         'description', 'تحصيل من ' || COALESCE(v_col.customer_name, 'عميل')),
      jsonb_build_object('code', '1140', 'debit', 0, 'credit', round(v_col.amount, 2),
                         'description', 'تسوية مديونية ' || COALESCE(v_col.customer_name, 'عميل'))
    ),
    'تحصيل ' || COALESCE(v_col.collection_no, ''));
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5) حركة خزنة للمرتجع (كانت مفقودة تماماً)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_vault_from_return()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- المرتجع على حساب رصيد العميل لا يمسّ النقدية
  IF COALESCE(NEW.refund_method, 'cash') <> 'cash' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.return_total, 0) <= 0 THEN RETURN NEW; END IF;

  PERFORM public.loma_vault_add(
    'return', 'out', NEW.return_total, 'cash', NULL,
    (SELECT s.shift_id FROM public.sales s WHERE s.id = NEW.sale_id),
    NULL, NULL, NEW.created_by,
    'مرتجع #' || COALESCE(NEW.return_no::text, '')
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_returns_vault ON public.returns;
CREATE TRIGGER trg_returns_vault
  AFTER INSERT ON public.returns
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_return();

DROP TRIGGER IF EXISTS trg_returns_vault_upd ON public.returns;
CREATE TRIGGER trg_returns_vault_upd
  AFTER UPDATE OF return_total ON public.returns
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_return();

-- ---------------------------------------------------------------------------
-- 6) عكس حركة الخزنة عند إلغاء/حذف فاتورة (كان الـ trigger على INSERT فقط)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_vault_sale_void()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF OLD.payment_method <> 'cash' THEN RETURN NEW; END IF;
  IF OLD.deleted_at IS NOT NULL OR OLD.status <> 'completed' THEN RETURN NEW; END IF;

  IF NEW.deleted_at IS NOT NULL OR NEW.status = 'voided' THEN
    IF EXISTS (
      SELECT 1 FROM public.vault_entries
       WHERE sale_id = OLD.id
         AND type IN ('sale', 'return')
         AND method = 'cash'
         AND occurred_at > COALESCE(
           (SELECT MAX(occurred_at) FROM public.vault_entries
             WHERE sale_id = OLD.id AND note LIKE '%إلغاء%'),
           '-infinity'::timestamptz)
    ) THEN
      PERFORM public.loma_vault_add(
        CASE WHEN OLD.type = 'return' THEN 'return' ELSE 'sale' END,
        CASE WHEN OLD.type = 'return' THEN 'in' ELSE 'out' END,
        ABS(OLD.total), 'cash', NULL, OLD.shift_id, OLD.id, NULL, OLD.seller_id,
        'إلغاء فاتورة ' || OLD.invoice_no
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sales_vault_void ON public.sales;
CREATE TRIGGER trg_sales_vault_void
  AFTER UPDATE OF status, deleted_at ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_sale_void();

-- ---------------------------------------------------------------------------
-- 7) رصيد الخزنة: استبعاد حركات الورديات (نقل داخلي لا خلق نقدية)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_vault_cash_balance(p_until timestamptz DEFAULT NULL)
RETURNS numeric
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT loma_round_money(COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0))
  FROM public.vault_entries
  WHERE method = 'cash'
    -- shift_open / shift_handover = نقل النقد الافتتاحي بين عهدة الكاشير والدرج
    AND type NOT IN ('shift_open', 'shift_handover')
    AND (p_until IS NULL OR occurred_at <= p_until);
$function$;

-- دالة مساعدة كانت أُنشئت مؤقتاً أثناء التشخيص
DROP FUNCTION IF EXISTS public.loma_cash_on_hand(timestamptz);

GRANT EXECUTE ON FUNCTION public.loma_vault_cash_balance(timestamptz) TO authenticated, service_role;

COMMIT;
