-- ============================================================================
-- 0010 — الخزنة + تقرير اليومية + تقرير الوردية (جدول استرجاعي) + عجز/فائض التسليم
--
-- ١) الخزنة (vault_entries): حركة نقدية وحيدة المصدر لكل ما يدخل/يخرج من الدرج:
--    وردية مفتوحة = نقدية افتتاح (داخل)، مبيعات كاش = داخل، مرتجع كاش = خارج،
--    مصروف = خارج، تحصيل كاش = داخل.
--    رصيد الخزنة = مجموع الحركات (يُحسب داخل دالة، ولا تُكتب الحركات من الواجهة).
--
-- ٢) تسليم الوردية = كل النقدية المعدودة تخرج من عهدة الوردية (shift_handover/out)،
--    وفرق العد يُسجَّل تعديلاً منفصلاً: عجز (adjustment/in) أو فائض (adjustment/out).
--    بهذا يبقى رصيد الخزنة صحيحاً مهما كان الفرق، ويظهر العجز/الفائض على الوردية.
--
-- ٣) تقرير اليومية (daily_reports) وتقرير الوردية (shift_reports):
--    لقطة (snapshot) كاملة في jsonb وقت الحفظ + أرقام أساسية في أعمدة.
--    قراءة المالك فقط (RLS + RPC)، ولا كتابة مباشرة من الواجهة.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) جولة يومية بالتوقيت المصري
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_day_of(p_at timestamptz)
RETURNS date
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (COALESCE(p_at, now()) AT TIME ZONE 'Africa/Cairo')::date;
$$;

GRANT EXECUTE ON FUNCTION public.loma_day_of(timestamptz) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) الخزنة
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vault_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  day           date NOT NULL DEFAULT public.loma_day_of(now()),
  -- shift_open | sale | return | expense | collection | shift_handover | adjustment
  type          text NOT NULL CHECK (type IN (
                  'shift_open', 'sale', 'return', 'expense', 'collection', 'shift_handover', 'adjustment')),
  direction     text NOT NULL CHECK (direction IN ('in', 'out')),
  amount        numeric(12,2) NOT NULL CHECK (amount >= 0),
  method        text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'wallet', 'instapay', 'card', 'credit')),
  -- shortfall = عجز عند التسليم (نقص)، surplus = فائض (زيادة)
  kind          text CHECK (kind IN ('shortfall', 'surplus')),
  shift_id      uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  sale_id       uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  expense_id    uuid REFERENCES public.expenses(id) ON DELETE SET NULL,
  actor_id      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vault_entries
  ADD COLUMN IF NOT EXISTS variance numeric(12,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.vault_entries.variance IS
  'فرق العد عند التسليم: سالب = عجز، موجب = فائض (لا يؤثر على رصيد الخزنة)';

CREATE INDEX IF NOT EXISTS vault_entries_day_idx    ON public.vault_entries (day DESC, occurred_at DESC);
CREATE INDEX IF NOT EXISTS vault_entries_shift_idx  ON public.vault_entries (shift_id);

ALTER TABLE public.vault_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vault_owner_read" ON public.vault_entries;
CREATE POLICY "vault_owner_read" ON public.vault_entries
  FOR SELECT USING (public.loma_user_role() = 'owner');

GRANT SELECT ON public.vault_entries TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) تقرير اليومية — جدول استرجاعي للمالك
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_reports (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day               date NOT NULL UNIQUE,
  label             text NOT NULL,
  sales_total       numeric(12,2) NOT NULL DEFAULT 0,
  returns_total     numeric(12,2) NOT NULL DEFAULT 0,
  expenses_total    numeric(12,2) NOT NULL DEFAULT 0,
  collections_total numeric(12,2) NOT NULL DEFAULT 0,
  shortfall_total   numeric(12,2) NOT NULL DEFAULT 0,
  surplus_total     numeric(12,2) NOT NULL DEFAULT 0,
  profit            numeric(12,2) NOT NULL DEFAULT 0,
  opening_cash      numeric(12,2) NOT NULL DEFAULT 0,
  closing_expected  numeric(12,2) NOT NULL DEFAULT 0,
  closing_actual    numeric(12,2) NOT NULL DEFAULT 0,
  vault_balance     numeric(12,2) NOT NULL DEFAULT 0,
  snapshot          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status            text NOT NULL DEFAULT 'closed' CHECK (status IN ('draft', 'closed', 'locked')),
  note              text,
  created_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS daily_reports_day_idx ON public.daily_reports (day DESC);

ALTER TABLE public.daily_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_reports_owner_read" ON public.daily_reports;
CREATE POLICY "daily_reports_owner_read" ON public.daily_reports
  FOR SELECT USING (public.loma_user_role() = 'owner');

GRANT SELECT ON public.daily_reports TO authenticated;

DROP TRIGGER IF EXISTS trg_daily_reports_updated ON public.daily_reports;
CREATE TRIGGER trg_daily_reports_updated BEFORE UPDATE ON public.daily_reports
  FOR EACH ROW EXECUTE FUNCTION public.loma_set_updated_at();

-- ---------------------------------------------------------------------------
-- 4) تقرير الوردية — جدول استرجاعي للمالك
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shift_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id        uuid NOT NULL REFERENCES public.shifts(id) ON DELETE CASCADE,
  day             date NOT NULL,
  period          text CHECK (period IS NULL OR period IN ('morning', 'evening')),
  label           text NOT NULL,
  seller_id       uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  seller_name     text,
  opened_at       timestamptz,
  closed_at       timestamptz,
  opening_cash    numeric(12,2) NOT NULL DEFAULT 0,
  cash_sales      numeric(12,2) NOT NULL DEFAULT 0,
  non_cash_sales  numeric(12,2) NOT NULL DEFAULT 0,
  returns_total   numeric(12,2) NOT NULL DEFAULT 0,
  expenses_total  numeric(12,2) NOT NULL DEFAULT 0,
  collections_total numeric(12,2) NOT NULL DEFAULT 0,
  expected_cash   numeric(12,2) NOT NULL DEFAULT 0,
  closing_cash    numeric(12,2) NOT NULL DEFAULT 0,
  shortfall       numeric(12,2) NOT NULL DEFAULT 0,
  surplus         numeric(12,2) NOT NULL DEFAULT 0,
  invoice_count   integer NOT NULL DEFAULT 0,
  snapshot        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'closed' CHECK (status IN ('draft', 'closed', 'locked')),
  note            text,
  created_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shift_reports_day_idx   ON public.shift_reports (day DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS shift_reports_shift_idx ON public.shift_reports (shift_id);

ALTER TABLE public.shift_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shift_reports_owner_read" ON public.shift_reports;
CREATE POLICY "shift_reports_owner_read" ON public.shift_reports
  FOR SELECT USING (public.loma_user_role() = 'owner');

GRANT SELECT ON public.shift_reports TO authenticated;

DROP TRIGGER IF EXISTS trg_shift_reports_updated ON public.shift_reports;
CREATE TRIGGER trg_shift_reports_updated BEFORE UPDATE ON public.shift_reports
  FOR EACH ROW EXECUTE FUNCTION public.loma_set_updated_at();

-- ---------------------------------------------------------------------------
-- 5) حركة خزنة موثوقة (داخلية فقط)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_vault_add(
  p_type text,
  p_direction text,
  p_amount numeric,
  p_method text DEFAULT 'cash',
  p_kind text DEFAULT NULL,
  p_shift_id uuid DEFAULT NULL,
  p_sale_id uuid DEFAULT NULL,
  p_expense_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_amount numeric := loma_round_money(COALESCE(p_amount, 0));
  v_at timestamptz := COALESCE(p_occurred_at, now());
BEGIN
  IF v_amount < 0 THEN
    RAISE EXCEPTION 'مبلغ حركة الخزنة لا يمكن أن يكون سالباً' USING ERRCODE = '22023';
  END IF;
  IF v_amount = 0 THEN
    RETURN NULL;  -- لا نسجّل حركة صفرية
  END IF;
  IF p_direction NOT IN ('in', 'out') THEN
    RAISE EXCEPTION 'اتجاه حركة غير معروف' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.vault_entries (
    occurred_at, day, type, direction, amount, method, kind,
    shift_id, sale_id, expense_id, actor_id, note
  ) VALUES (
    v_at, public.loma_day_of(v_at), p_type, p_direction, v_amount, COALESCE(p_method, 'cash'), p_kind,
    p_shift_id, p_sale_id, p_expense_id, p_actor_id, p_note
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_vault_add(text, text, numeric, text, text, uuid, uuid, uuid, uuid, text, timestamptz) TO service_role;

-- رصيد الخزنة (نقدي): الداخل ناقص الخارج
CREATE OR REPLACE FUNCTION public.loma_vault_cash_balance(p_until timestamptz DEFAULT NULL)
RETURNS numeric
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT loma_round_money(COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0))
  FROM public.vault_entries
  WHERE method = 'cash'
    AND (p_until IS NULL OR occurred_at <= p_until);
$$;

GRANT EXECUTE ON FUNCTION public.loma_vault_cash_balance(timestamptz) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) الترحيل مرة واحدة: حركات الخزنة من البيانات القائمة
--    (idempotent: يُنفَّذ فقط إذا كانت الخزنة فارغة)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF (SELECT count(*) FROM public.vault_entries) = 0 THEN

    INSERT INTO public.vault_entries (occurred_at, day, type, direction, amount, method, shift_id, actor_id, note)
    SELECT s.opened_at, public.loma_day_of(s.opened_at), 'shift_open', 'in', s.opening_cash, 'cash',
           s.id, s.seller_id, 'نقدية افتتاح الوردية'
    FROM public.shifts s
    WHERE s.opening_cash > 0;

    INSERT INTO public.vault_entries (occurred_at, day, type, direction, amount, method, shift_id, sale_id, actor_id, note)
    SELECT x.created_at, public.loma_day_of(x.created_at), x.type, x.direction, x.amount, 'cash',
           x.shift_id, x.id, x.seller_id, x.note
    FROM (
      SELECT s.id, s.created_at, s.shift_id, s.seller_id,
             CASE WHEN s.type = 'return' THEN 'return' ELSE 'sale' END AS type,
             CASE WHEN s.type = 'return' THEN 'out' ELSE 'in' END AS direction,
             ABS(s.total) AS amount,
             'فاتورة ' || s.invoice_no AS note
      FROM public.sales s
      WHERE s.deleted_at IS NULL
        AND s.status = 'completed'
        AND s.payment_method = 'cash'
    ) x
    WHERE x.amount > 0;

    INSERT INTO public.vault_entries (occurred_at, day, type, direction, amount, method, shift_id, expense_id, actor_id, note)
    SELECT e.created_at, public.loma_day_of(e.created_at), 'expense', 'out', e.amount, 'cash',
           e.shift_id, e.id, e.seller_id, e.category || COALESCE(' — ' || e.note, '')
    FROM public.expenses e
    WHERE e.deleted_at IS NULL AND e.amount > 0;

    INSERT INTO public.vault_entries (occurred_at, day, type, direction, amount, method, actor_id, note)
    SELECT c.created_at, public.loma_day_of(c.created_at), 'collection', 'in', c.amount, 'cash',
           c.created_by, 'تحصيل ' || COALESCE(c.customer_name, '') || ' ' || c.collection_no
    FROM public.collections c
    WHERE c.method = 'cash' AND c.amount > 0;

  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7) حساب حركة الوردية — مصدر واحد للحقيقة (التسليم والتقارير)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_shift_summary(p_shift_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shift public.shifts%ROWTYPE;
  v_sales numeric := 0;
  v_returns numeric := 0;
  v_cash_sales numeric := 0;
  v_expenses numeric := 0;
  v_collections numeric := 0;
  v_expected numeric := 0;
  v_count integer := 0;
  v_handed numeric := 0;
  v_variance numeric := 0;
BEGIN
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الوردية غير موجودة' USING ERRCODE = '22023';
  END IF;

  -- المرتجعات مخزّنة بمجموع سالب (-v_total)
  SELECT
    COALESCE(SUM(CASE WHEN s.type = 'sale' THEN s.total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN s.type = 'return' THEN -s.total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN s.type = 'sale' AND s.payment_method = 'cash' THEN s.total ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE s.type = 'sale')
  INTO v_sales, v_returns, v_cash_sales, v_count
  FROM public.sales s
  WHERE s.shift_id = p_shift_id AND s.deleted_at IS NULL AND s.status = 'completed';

  SELECT COALESCE(SUM(e.amount), 0) INTO v_expenses
  FROM public.expenses e
  WHERE e.shift_id = p_shift_id AND e.deleted_at IS NULL;

  SELECT COALESCE(SUM(c.amount), 0) INTO v_collections
  FROM public.collections c
  WHERE c.method = 'cash' AND c.created_by IS NOT NULL
    AND c.created_at >= v_shift.opened_at
    AND (v_shift.closed_at IS NULL OR c.created_at <= v_shift.closed_at);

  SELECT COALESCE(SUM(v.amount) FILTER (WHERE v.type = 'shift_handover'), 0)
  INTO v_handed
  FROM public.vault_entries v
  WHERE v.shift_id = p_shift_id;

  v_expected := loma_round_money(COALESCE(v_shift.opening_cash, 0)
                 + v_cash_sales - v_returns - v_expenses + v_collections);
  v_variance := loma_round_money(COALESCE(v_shift.difference, 0));

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'period', public.loma_shift_period_of(v_shift.period, v_shift.opened_at),
    'label', public.loma_shift_label(v_shift.seller_id, v_shift.opened_at, v_shift.period),
    'seller_id', v_shift.seller_id,
    'seller_name', public.loma_display_name(v_shift.seller_id),
    'opened_at', v_shift.opened_at,
    'closed_at', v_shift.closed_at,
    'opening_cash', loma_round_money(COALESCE(v_shift.opening_cash, 0)),
    'sales_total', loma_round_money(v_sales),
    'cash_sales', loma_round_money(v_cash_sales),
    'non_cash_sales', loma_round_money(GREATEST(v_sales - v_cash_sales - v_returns, 0)),
    'returns_total', loma_round_money(v_returns),
    'expenses_total', loma_round_money(v_expenses),
    'collections_total', loma_round_money(v_collections),
    'expected_cash', v_expected,
    'closing_cash', CASE WHEN v_shift.closing_cash IS NOT NULL THEN loma_round_money(v_shift.closing_cash) END,
    'handover_total', loma_round_money(v_handed),
    'variance', v_variance,
    'shortfall', loma_round_money(GREATEST(-v_variance, 0)),
    'surplus', loma_round_money(GREATEST(v_variance, 0)),
    'invoice_count', v_count,
    'status', v_shift.status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_shift_summary(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) رصيد الخزنة (المالك)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_vault_balance()
RETURNS TABLE (cash_balance numeric, entries_count bigint, last_entry_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT public.loma_vault_cash_balance(NULL),
           (SELECT count(*) FROM public.vault_entries),
           (SELECT max(occurred_at) FROM public.vault_entries);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_vault_balance() TO authenticated, service_role;

-- ملخص وردية آمن (المالك أو صاحب الوردية)
CREATE OR REPLACE FUNCTION public.rpc_shift_summary(p_shift_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_owner uuid;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  SELECT seller_id INTO v_owner FROM public.shifts WHERE id = p_shift_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'الوردية غير موجودة' USING ERRCODE = '22023';
  END IF;
  IF v_role <> 'owner' AND v_owner <> auth.uid() THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN public.loma_shift_summary(p_shift_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_shift_summary(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9) تسليم الوردية (إغلاق) — النقدية المعدودة إجبارية وتطابق الخزنة
--    المتوقع = افتتاح + مبيعات كاش - مرتجع كاش - مصروفات + تحصيلات كاش
--    الفرق = المعدود - المتوقع:
--      سالب → عجز، موجب → فائض، صفر → مطابق؛ وأي فرق يلزمه سبب مكتوب.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_close_shift(uuid, uuid, numeric, text);

CREATE FUNCTION public.rpc_close_shift(
  p_shift_id uuid,
  p_seller_id uuid,
  p_closing_cash numeric,
  p_note text DEFAULT NULL
) RETURNS TABLE (
  expected_cash numeric,
  difference numeric,
  shift_id uuid,
  shortfall numeric,
  surplus numeric,
  handover_total numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_shift public.shifts%ROWTYPE;
  v_expected numeric;
  v_counted numeric;
  v_diff numeric;
  v_shortfall numeric := 0;
  v_surplus numeric := 0;
  v_vault_before numeric;
  v_vault_after numeric;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_label text;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_seller_id;
  IF v_role NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_shift FROM public.shifts
  WHERE id = p_shift_id AND status = 'open'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'لا توجد وردية مفتوحة بهذا الرقم' USING ERRCODE = '22023';
  END IF;

  -- من يقفل: صاحب الوردية أو المالك (التسليم بالنيابة)
  IF v_shift.seller_id <> p_seller_id AND v_role <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح لتقفيل وردية كاشير آخر' USING ERRCODE = '42501';
  END IF;

  IF p_closing_cash IS NULL OR p_closing_cash < 0 THEN
    RAISE EXCEPTION 'ادخل النقدية المعدودة في الدرج' USING ERRCODE = '22023';
  END IF;

  v_counted := loma_round_money(p_closing_cash);
  SELECT (public.loma_shift_summary(p_shift_id) ->> 'expected_cash')::numeric INTO v_expected;
  v_diff := loma_round_money(v_counted - v_expected);

  IF v_diff <> 0 AND v_note IS NULL THEN
    RAISE EXCEPTION 'يوجد فرق % بين المعدود والمتوقع — اكتب سبب العجز/الفائض أولاً',
      loma_round_money(ABS(v_diff)) USING ERRCODE = '22023';
  END IF;

  v_label := public.loma_shift_label(v_shift.seller_id, v_shift.opened_at, v_shift.period);
  v_vault_before := public.loma_vault_cash_balance(NULL);

  -- تسليم الدرج: كل النقدية المعدودة تخرج من عهدة الوردية إلى الخزنة
  PERFORM public.loma_vault_add(
    'shift_handover', 'out', v_counted, 'cash', NULL, p_shift_id, NULL, NULL, p_seller_id,
    'تسليم نقدية الوردية — ' || v_label || CASE WHEN v_diff <> 0 THEN ' — ' || v_note ELSE '' END
  );

  -- تعديل فرق العد: العجز/الفائض لا يغيّر رصيد الخزنة (v_diff = counted - expected)
  IF v_diff > 0 THEN
    v_surplus := v_diff;
    PERFORM public.loma_vault_add('adjustment', 'out', v_surplus, 'cash', 'surplus',
      p_shift_id, NULL, NULL, p_seller_id, 'فائض تسليم الوردية — ' || v_note);
  ELSIF v_diff < 0 THEN
    v_shortfall := ABS(v_diff);
    PERFORM public.loma_vault_add('adjustment', 'in', v_shortfall, 'cash', 'shortfall',
      p_shift_id, NULL, NULL, p_seller_id, 'عجز تسليم الوردية — ' || v_note);
  END IF;

  UPDATE public.shifts
  SET status = 'closed',
      closed_at = now(),
      closing_cash = v_counted,
      expected_cash = v_expected,
      difference = v_diff,
      notes = COALESCE(v_note, notes)
  WHERE id = p_shift_id;

  v_vault_after := public.loma_vault_cash_balance(NULL);

  PERFORM public.rpc_audit(
    p_seller_id,
    public.loma_display_name(p_seller_id),
    'shift_close',
    'shifts',
    p_shift_id,
    jsonb_build_object(
      'label', v_label,
      'expected_cash', v_expected,
      'closing_cash', v_counted,
      'difference', v_diff,
      'shortfall', v_shortfall,
      'surplus', v_surplus,
      'vault_before', v_vault_before,
      'vault_after', v_vault_after,
      'note', v_note
    )
  );

  RETURN QUERY SELECT v_expected, v_diff, p_shift_id, v_shortfall, v_surplus, v_counted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_close_shift(uuid, uuid, numeric, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10) حركة الخزنة تلقائياً مع أي بيع/مرتجع/مصروف/تحصيل جديد
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_vault_from_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.status <> 'completed' OR NEW.payment_method <> 'cash' THEN
    RETURN NEW;
  END IF;
  PERFORM public.loma_vault_add(
    CASE WHEN NEW.type = 'return' THEN 'return' ELSE 'sale' END,
    CASE WHEN NEW.type = 'return' THEN 'out' ELSE 'in' END,
    ABS(NEW.total), 'cash', NULL,
    NEW.shift_id, NEW.id, NULL, NEW.seller_id, 'فاتورة ' || NEW.invoice_no
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_vault ON public.sales;
CREATE TRIGGER trg_sales_vault AFTER INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_sale();

CREATE OR REPLACE FUNCTION public.trg_vault_from_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public.loma_vault_add(
    'expense', 'out', NEW.amount, 'cash', NULL,
    NEW.shift_id, NULL, NEW.id, NEW.seller_id,
    NEW.category || COALESCE(' — ' || NEW.note, '')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_expenses_vault ON public.expenses;
CREATE TRIGGER trg_expenses_vault AFTER INSERT ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_expense();

CREATE OR REPLACE FUNCTION public.trg_vault_from_collection()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.method <> 'cash' THEN
    RETURN NEW;
  END IF;
  PERFORM public.loma_vault_add(
    'collection', 'in', NEW.amount, 'cash', NULL,
    NULL, NULL, NULL, NEW.created_by,
    'تحصيل ' || COALESCE(NEW.customer_name, '') || ' ' || NEW.collection_no
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_collections_vault ON public.collections;
CREATE TRIGGER trg_collections_vault AFTER INSERT ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.trg_vault_from_collection();

-- ---------------------------------------------------------------------------
-- 11) فتح الوردية يسجّل نقدية الافتتاح في الخزنة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_seller_id uuid,
  p_opening_cash numeric DEFAULT 0,
  p_period text DEFAULT NULL
) RETURNS TABLE (shift_id uuid, opened_at timestamptz, period text, label text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
  v_actor_role text;
  v_shift_id uuid;
  v_opened_at timestamptz;
  v_period text;
BEGIN
  IF p_period IS NOT NULL AND p_period NOT IN ('morning', 'evening') THEN
    RAISE EXCEPTION 'فترة وردية غير معروفة' USING ERRCODE = '22023';
  END IF;

  SELECT p.role INTO v_actor_role FROM public.profiles p WHERE p.id = auth.uid();
  IF p_seller_id IS DISTINCT FROM auth.uid() AND COALESCE(v_actor_role, '') <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_seller_id;
  IF COALESCE(v_role, '') NOT IN ('owner', 'seller') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.shifts s
             WHERE s.seller_id = p_seller_id AND s.status = 'open') THEN
    RAISE EXCEPTION 'لديك وردية مفتوحة بالفعل' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.shifts (seller_id, opening_cash, status, period)
  VALUES (p_seller_id, loma_round_money(COALESCE(p_opening_cash, 0)), 'open', p_period)
  RETURNING shifts.id, shifts.opened_at INTO v_shift_id, v_opened_at;

  v_period := public.loma_shift_period_of(p_period, v_opened_at);

  PERFORM public.loma_vault_add(
    'shift_open', 'in', loma_round_money(COALESCE(p_opening_cash, 0)), 'cash', NULL,
    v_shift_id, NULL, NULL, p_seller_id, 'نقدية افتتاح الوردية', v_opened_at
  );

  RETURN QUERY SELECT
    v_shift_id,
    v_opened_at,
    v_period,
    public.loma_shift_label(p_seller_id, v_opened_at, v_period);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_open_shift(uuid, numeric, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12) فحص الدرج لليوم (يجمع فروق كل ورديات اليوم)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_drawer_check(p_day date)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'variance_total', loma_round_money(COALESCE(SUM(COALESCE(s.difference, 0)), 0)),
    'shortfall_total', loma_round_money(COALESCE(SUM(CASE WHEN s.difference < 0 THEN -s.difference ELSE 0 END), 0)),
    'surplus_total', loma_round_money(COALESCE(SUM(CASE WHEN s.difference > 0 THEN s.difference ELSE 0 END), 0)),
    'open_shifts', COUNT(*) FILTER (WHERE s.status = 'open'),
    'closed_shifts', COUNT(*) FILTER (WHERE s.status = 'closed'),
    'shifts_total', COUNT(*),
    'counted_total', loma_round_money(COALESCE(SUM(COALESCE(s.closing_cash, 0)), 0)),
    'expected_total', loma_round_money(COALESCE(SUM(COALESCE(s.expected_cash, 0)), 0))
  )
  FROM public.shifts s
  WHERE public.loma_day_of(s.opened_at) = p_day;
$$;

GRANT EXECUTE ON FUNCTION public.loma_drawer_check(date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13) كتابة لقطة تقرير الوردية (داخلية — بلا فحص دور، للاستدعاء من الدوال والـ trigger)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_write_shift_report(p_shift_id uuid, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sum jsonb;
  v_shift public.shifts%ROWTYPE;
  v_report_id uuid;
  v_vault numeric;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الوردية غير موجودة' USING ERRCODE = '22023';
  END IF;

  v_sum := public.loma_shift_summary(p_shift_id);
  v_vault := public.loma_vault_cash_balance(NULL);

  INSERT INTO public.shift_reports (
    shift_id, day, period, label, seller_id, seller_name, opened_at, closed_at,
    opening_cash, cash_sales, non_cash_sales, returns_total, expenses_total, collections_total,
    expected_cash, closing_cash, shortfall, surplus, invoice_count,
    snapshot, status, note, created_by
  ) VALUES (
    p_shift_id, public.loma_day_of(v_shift.opened_at), v_sum->>'period', v_sum->>'label',
    v_shift.seller_id, v_sum->>'seller_name', v_shift.opened_at, v_shift.closed_at,
    loma_round_money(COALESCE(v_shift.opening_cash, 0)),
    (v_sum->>'cash_sales')::numeric, (v_sum->>'non_cash_sales')::numeric,
    (v_sum->>'returns_total')::numeric, (v_sum->>'expenses_total')::numeric,
    (v_sum->>'collections_total')::numeric, (v_sum->>'expected_cash')::numeric,
    loma_round_money(COALESCE(v_shift.closing_cash, 0)),
    (v_sum->>'shortfall')::numeric, (v_sum->>'surplus')::numeric, (v_sum->>'invoice_count')::int,
    v_sum || jsonb_build_object('vault_balance', v_vault, 'saved_at', now()),
    'closed', COALESCE(v_note, v_shift.notes), auth.uid()
  ) RETURNING id INTO v_report_id;

  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_write_shift_report(uuid, text) TO service_role;

-- واجهة المالك لحفظ تقرير الوردية
CREATE OR REPLACE FUNCTION public.rpc_save_shift_report(p_shift_id uuid, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN public.loma_write_shift_report(p_shift_id, p_note);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_shift_report(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 14) كتابة لقطة تقرير اليومية (داخلية)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_write_daily_report(p_day date DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_day date := COALESCE(p_day, public.loma_day_of(now()));
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_sales numeric := 0;
  v_cash_sales numeric := 0;
  v_returns numeric := 0;
  v_expenses numeric := 0;
  v_collections numeric := 0;
  v_cost numeric := 0;
  v_profit numeric := 0;
  v_check jsonb;
  v_variance numeric := 0;
  v_shortfall numeric := 0;
  v_surplus numeric := 0;
  v_open_shifts int := 0;
  v_matched boolean := false;
  v_invoice_count integer := 0;
  v_opening numeric := 0;
  v_expected numeric := 0;
  v_actual numeric := 0;
  v_vault numeric;
  v_shifts jsonb;
  v_top jsonb;
  v_exp_cats jsonb;
  v_methods jsonb;
  v_report_id uuid;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN s.type = 'sale' THEN s.total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN s.type = 'sale' AND s.payment_method = 'cash' THEN s.total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN s.type = 'return' THEN -s.total ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE s.type = 'sale')
  INTO v_sales, v_cash_sales, v_returns, v_invoice_count
  FROM public.sales s
  WHERE s.deleted_at IS NULL AND s.status = 'completed'
    AND public.loma_day_of(s.created_at) = v_day;

  SELECT COALESCE(SUM(si.quantity * si.unit_cost), 0) INTO v_cost
  FROM public.sales s
  JOIN public.sale_items si ON si.sale_id = s.id
  WHERE s.type = 'sale' AND s.deleted_at IS NULL AND s.status = 'completed'
    AND public.loma_day_of(s.created_at) = v_day;

  SELECT COALESCE(SUM(e.amount), 0) INTO v_expenses
  FROM public.expenses e
  WHERE e.deleted_at IS NULL AND public.loma_day_of(e.created_at) = v_day;

  SELECT COALESCE(SUM(c.amount), 0) INTO v_collections
  FROM public.collections c
  WHERE c.method = 'cash' AND public.loma_day_of(c.created_at) = v_day;

  v_check := public.loma_drawer_check(v_day);
  v_variance := (v_check->>'variance_total')::numeric;
  v_shortfall := (v_check->>'shortfall_total')::numeric;
  v_surplus := (v_check->>'surplus_total')::numeric;
  v_open_shifts := (v_check->>'open_shifts')::int;
  v_matched := v_variance = 0 AND v_open_shifts = 0 AND (v_check->>'shifts_total')::int > 0;

  SELECT
    COALESCE(SUM(loma_round_money(COALESCE(s.opening_cash, 0))), 0),
    COALESCE(SUM(loma_round_money(COALESCE(s.expected_cash, 0))), 0),
    COALESCE(SUM(loma_round_money(COALESCE(s.closing_cash, 0))), 0)
  INTO v_opening, v_expected, v_actual
  FROM public.shifts s
  WHERE public.loma_day_of(s.opened_at) = v_day;

  v_profit := loma_round_money(v_sales - v_returns - v_cost - v_expenses);
  v_vault := public.loma_vault_cash_balance(NULL);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'shift_id', s.id,
           'label', public.loma_shift_label(s.seller_id, s.opened_at, s.period),
           'seller_name', public.loma_display_name(s.seller_id),
           'period', public.loma_shift_period_of(s.period, s.opened_at),
           'opened_at', s.opened_at,
           'closed_at', s.closed_at,
           'status', s.status,
           'opening_cash', s.opening_cash,
           'closing_cash', s.closing_cash,
           'expected_cash', s.expected_cash,
           'difference', s.difference,
           'notes', s.notes
         ) ORDER BY s.opened_at), '[]'::jsonb)
  INTO v_shifts
  FROM public.shifts s
  WHERE public.loma_day_of(s.opened_at) = v_day;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'amount')::numeric DESC), '[]'::jsonb)
  INTO v_top
  FROM (
    SELECT jsonb_build_object(
             'product_name', si.product_name,
             'quantity', loma_round_weight(SUM(si.quantity)),
             'amount', loma_round_money(SUM(si.amount))
           ) AS x
    FROM public.sales s
    JOIN public.sale_items si ON si.sale_id = s.id
    WHERE s.type = 'sale' AND s.deleted_at IS NULL AND s.status = 'completed'
      AND public.loma_day_of(s.created_at) = v_day
    GROUP BY si.product_name
    ORDER BY SUM(si.amount) DESC
    LIMIT 10
  ) t;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'amount')::numeric DESC), '[]'::jsonb)
  INTO v_exp_cats
  FROM (
    SELECT jsonb_build_object('category', e.category, 'amount', loma_round_money(SUM(e.amount))) AS x
    FROM public.expenses e
    WHERE e.deleted_at IS NULL AND public.loma_day_of(e.created_at) = v_day
    GROUP BY e.category
  ) t;

  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb)
  INTO v_methods
  FROM (
    SELECT jsonb_build_object('method', s.payment_method, 'amount', loma_round_money(SUM(s.total))) AS x
    FROM public.sales s
    WHERE s.type = 'sale' AND s.deleted_at IS NULL AND s.status = 'completed'
      AND public.loma_day_of(s.created_at) = v_day
    GROUP BY s.payment_method
  ) t;

  INSERT INTO public.daily_reports (
    day, label, sales_total, returns_total, expenses_total, collections_total,
    shortfall_total, surplus_total, profit, opening_cash, closing_expected, closing_actual,
    vault_balance, snapshot, status, note, created_by
  ) VALUES (
    v_day,
    'يومية ' || to_char(v_day, 'YYYY-MM-DD'),
    v_sales, v_returns, v_expenses, v_collections,
    v_shortfall, v_surplus, v_profit, v_opening, v_expected, v_actual,
    v_vault,
    jsonb_build_object(
      'day', v_day,
      'sales_total', v_sales,
      'cash_sales', v_cash_sales,
      'returns_total', v_returns,
      'expenses_total', v_expenses,
      'collections_total', v_collections,
      'cost_total', loma_round_money(v_cost),
      'profit', v_profit,
      'shortfall_total', v_shortfall,
      'surplus_total', v_surplus,
      'variance_total', v_variance,
      'drawer_matched', v_matched,
      'open_shifts', v_open_shifts,
      'invoice_count', v_invoice_count,
      'opening_cash', v_opening,
      'closing_expected', v_expected,
      'closing_actual', v_actual,
      'vault_balance', v_vault,
      'drawer', v_check,
      'shifts', v_shifts,
      'top_items', v_top,
      'expense_categories', v_exp_cats,
      'payment_methods', v_methods,
      'saved_at', now()
    ),
    'closed',
    v_note,
    COALESCE(auth.uid(), (SELECT id FROM public.profiles WHERE role = 'owner' LIMIT 1))
  )
  ON CONFLICT (day) DO UPDATE SET
    label = EXCLUDED.label,
    sales_total = EXCLUDED.sales_total,
    returns_total = EXCLUDED.returns_total,
    expenses_total = EXCLUDED.expenses_total,
    collections_total = EXCLUDED.collections_total,
    shortfall_total = EXCLUDED.shortfall_total,
    surplus_total = EXCLUDED.surplus_total,
    profit = EXCLUDED.profit,
    opening_cash = EXCLUDED.opening_cash,
    closing_expected = EXCLUDED.closing_expected,
    closing_actual = EXCLUDED.closing_actual,
    vault_balance = EXCLUDED.vault_balance,
    snapshot = EXCLUDED.snapshot,
    status = 'closed',
    note = COALESCE(EXCLUDED.note, public.daily_reports.note),
    updated_at = now()
  RETURNING id INTO v_report_id;

  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_write_daily_report(date, text) TO service_role;

-- واجهة المالك لحفظ تقرير اليومية
CREATE OR REPLACE FUNCTION public.rpc_save_daily_report(p_day date DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN public.loma_write_daily_report(p_day, p_note);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_daily_report(date, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 15) حفظ تلقائي للقطات عند إغلاق الوردية (واليومية عند إغلاق آخر وردية في اليوم)
--     أي فشل في اللقطة لا يُفشِل إغلاق الوردية.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loma_auto_save_reports(p_shift_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shift public.shifts%ROWTYPE;
  v_day date;
  v_remaining int;
BEGIN
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_day := public.loma_day_of(v_shift.opened_at);

  BEGIN
    PERFORM public.loma_write_shift_report(p_shift_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  SELECT count(*) INTO v_remaining
  FROM public.shifts s
  WHERE s.status = 'open' AND public.loma_day_of(s.opened_at) = v_day;

  IF v_remaining = 0 THEN
    BEGIN
      PERFORM public.loma_write_daily_report(v_day, 'حفظ تلقائي — إغلاق آخر وردية في اليوم');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.loma_auto_save_reports(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.trg_auto_report_on_shift_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'closed' AND OLD.status = 'open' THEN
    PERFORM public.loma_auto_save_reports(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shifts_auto_reports ON public.shifts;
CREATE TRIGGER trg_shifts_auto_reports AFTER UPDATE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_report_on_shift_close();

-- ---------------------------------------------------------------------------
-- 16) واجهات الاسترجاع (المالك فقط)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_list_daily_reports(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_limit int DEFAULT 60
)
RETURNS TABLE (
  id uuid, day date, label text, sales_total numeric, returns_total numeric,
  expenses_total numeric, collections_total numeric, shortfall_total numeric, surplus_total numeric,
  profit numeric, opening_cash numeric, closing_expected numeric, closing_actual numeric,
  vault_balance numeric, status text, note text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT r.id, r.day, r.label, r.sales_total, r.returns_total, r.expenses_total, r.collections_total,
           r.shortfall_total, r.surplus_total, r.profit, r.opening_cash, r.closing_expected,
           r.closing_actual, r.vault_balance, r.status, r.note, r.created_at, r.updated_at
    FROM public.daily_reports r
    WHERE (p_from IS NULL OR r.day >= p_from) AND (p_to IS NULL OR r.day <= p_to)
    ORDER BY r.day DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 60), 366));
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_list_daily_reports(date, date, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_get_daily_report(p_id uuid DEFAULT NULL, p_day date DEFAULT NULL)
RETURNS TABLE (
  id uuid, day date, label text, snapshot jsonb, status text, note text,
  created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT r.id, r.day, r.label, r.snapshot, r.status, r.note, r.created_at, r.updated_at
    FROM public.daily_reports r
    WHERE (p_id IS NOT NULL AND r.id = p_id)
       OR (p_id IS NULL AND p_day IS NOT NULL AND r.day = p_day)
    LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_daily_report(uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_list_shift_reports(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_seller_id uuid DEFAULT NULL,
  p_limit int DEFAULT 100
)
RETURNS TABLE (
  id uuid, shift_id uuid, day date, period text, label text, seller_name text,
  opened_at timestamptz, closed_at timestamptz, opening_cash numeric, cash_sales numeric,
  non_cash_sales numeric, returns_total numeric, expenses_total numeric, collections_total numeric,
  expected_cash numeric, closing_cash numeric, shortfall numeric, surplus numeric,
  invoice_count integer, status text, note text, created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT r.id, r.shift_id, r.day, r.period, r.label, r.seller_name, r.opened_at, r.closed_at,
           r.opening_cash, r.cash_sales, r.non_cash_sales, r.returns_total, r.expenses_total,
           r.collections_total, r.expected_cash, r.closing_cash, r.shortfall, r.surplus,
           r.invoice_count, r.status, r.note, r.created_at
    FROM public.shift_reports r
    WHERE (p_from IS NULL OR r.day >= p_from)
      AND (p_to IS NULL OR r.day <= p_to)
      AND (p_seller_id IS NULL OR r.seller_id = p_seller_id)
    ORDER BY r.day DESC, r.created_at DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500));
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_list_shift_reports(date, date, uuid, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_get_shift_report(p_id uuid)
RETURNS TABLE (
  id uuid, shift_id uuid, day date, label text, seller_name text, snapshot jsonb,
  status text, note text, created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT r.id, r.shift_id, r.day, r.label, r.seller_name, r.snapshot, r.status, r.note, r.created_at
    FROM public.shift_reports r
    WHERE r.id = p_id
    LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_shift_report(uuid) TO authenticated, service_role;

-- حذف لقطة (المالك فقط)
CREATE OR REPLACE FUNCTION public.rpc_delete_report(p_kind text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.loma_user_role() <> 'owner' THEN
    RAISE EXCEPTION 'غير مصرّح — المالك فقط' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'daily' THEN
    DELETE FROM public.daily_reports WHERE id = p_id;
  ELSIF p_kind = 'shift' THEN
    DELETE FROM public.shift_reports WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'نوع تقرير غير معروف' USING ERRCODE = '22023';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_report(text, uuid) TO authenticated, service_role;
