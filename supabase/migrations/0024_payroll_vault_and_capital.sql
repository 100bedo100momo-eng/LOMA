-- ============================================================================
-- 0024 — حركة خزنة للرواتب + ضخّ رأس مال لتغطية عجز الصندوق
-- ============================================================================
-- خلفية: الدفتر كان يخصم الرواتب من 1130 (الصندوق) بينما لا يوجد trigger
-- خزنة على payroll_payments، فتنخفض الخزنة والدفتر بمقدار الرواتب بينما
-- الدرج الحقيقي لم يُمسّ من داخل النظام. بعد دفع 35,060.08 من خارج النظام
-- صار 1130 سالباً (−31,192.02).
--
-- الإصلاح:
--   ١) trg_payroll_vault: كل راتب «مدفوع» يُخرج نقداً من الخزنة، مع حماية
--      من التكرار عند UPDATE بلا تغيير في المبلغ/الحالة.
--   ٢) تسجيل الرواتب التاريخية الثلاثة (500 + 1,350 + 33,210.08).
--   ٣) ضخّ رأس مال من المالك 35,060.08 (مدين 1130 / دائن 3100) — قرار
--      المستخدم: رأس مال لا قرض.
--
-- النتيجة: الخزنة 3,868.06 = الدفتر 1130 3,868.06، والميزان 0.00.
-- ============================================================================

BEGIN;

-- 1) trigger خزنة للرواتب
CREATE OR REPLACE FUNCTION public.trg_vault_from_payroll()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_paid numeric;
BEGIN
  IF NEW.status <> 'paid' THEN RETURN NEW; END IF;

  -- على UPDATE: لا نكرر إن لم تتغيّر الحالة/المبلغ
  IF TG_OP = 'UPDATE' AND OLD.status = 'paid' AND OLD.paid_amount = NEW.paid_amount THEN
    RETURN NEW;
  END IF;

  v_paid := round(COALESCE(NEW.paid_amount, 0), 2);
  IF v_paid <= 0 THEN RETURN NEW; END IF;

  PERFORM public.loma_vault_add(
    'adjustment', 'out', v_paid, 'cash', 'shortfall',
    NULL, NULL, NULL, NEW.created_by,
    'صرف راتب — دفعة ' || left(NEW.id::text, 8)
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_payroll_vault ON public.payroll_payments;
CREATE TRIGGER trg_payroll_vault
  AFTER INSERT OR UPDATE OF status, paid_amount ON public.payroll_payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_payroll();

-- 2) تسجيل الرواتب التاريخية (idempotent)
INSERT INTO public.vault_entries (occurred_at, day, type, direction, amount, method, kind, actor_id, note)
SELECT COALESCE(pp.paid_at, pp.created_at),
       public.loma_day_of(COALESCE(pp.paid_at, pp.created_at)),
       'adjustment', 'out', pp.paid_amount, 'cash', 'shortfall', pp.created_by,
       'صرف راتب — دفعة ' || left(pp.id::text, 8)
FROM public.payroll_payments pp
WHERE pp.status = 'paid'
  AND COALESCE(pp.paid_amount, 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.vault_entries ve
     WHERE ve.type = 'adjustment' AND ve.direction = 'out'
       AND ve.note LIKE '%دفعة ' || left(pp.id::text, 8) || '%'
  );

-- إزالة التسوية اليدوية القديمة (500) لتفادي الازدواج
DELETE FROM public.vault_entries
WHERE type = 'adjustment' AND direction = 'out' AND amount = 500
  AND note LIKE '%تسوية صرف راتب%';

-- 3) ضخّ رأس مال من المالك (idempotent)
DO $$
DECLARE
  v_amount numeric := 35060.08;
  v_owner  uuid := '1111ed40-a9ff-4090-8f52-753fef4aa886';
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.ledger_entries
     WHERE source_type = 'capital_injection' AND description LIKE '%ضخ رأس مال%'
  ) THEN
    RETURN;
  END IF;

  PERFORM public.loma_ledger_post(
    'capital_injection',
    gen_random_uuid(),
    public.loma_today(),
    jsonb_build_array(
      jsonb_build_object('code', '1130', 'debit', v_amount, 'credit', 0,
                         'description', 'ضخ رأس مال من المالك لتغطية الرواتب المدفوعة نقداً'),
      jsonb_build_object('code', '3100', 'debit', 0, 'credit', v_amount,
                         'description', 'زيادة رأس المال — إيداع المالك')
    ),
    'ضخ رأس مال من المالك لرواتب مدفوعة خارج النظام'
  );

  INSERT INTO public.vault_entries
    (occurred_at, day, type, direction, amount, method, kind, actor_id, note)
  VALUES
    (now(), public.loma_day_of(now()), 'adjustment', 'in', v_amount, 'cash', 'surplus', v_owner,
     'ضخ رأس مال من المالك لتغطية الرواتب');
END $$;

COMMIT;
