'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase/client';
import {
  createSaleAction,
  createExpenseAction,
  openShiftAction,
  closeShiftAction,
} from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Receipt } from '@/components/Receipt';
import { Modal, Notice, ProductImage, SubmitButton } from '@/components/ui';
import { formatMoney, formatWeight, roundMoney, roundWeight, weightFromAmount } from '@/lib/format';
import { shiftLabel, shiftPeriod, shiftPeriodOf, shiftPeriodFromHour, type ShiftPeriod } from '@/lib/shifts';
import type { PosProduct, PriceType, Sale, SaleItem, ShiftSummary } from '@/lib/types';
import { hasWholesalePrice, priceTypeLabel, wholesalePriceFor } from '@/lib/pricing';

type QtyMode = 'kg' | 'g' | 'price' | 'piece';

interface CartLine {
  key: string;
  product: PosProduct;
  quantity: number;
  amountMode: boolean;
  amount?: number;
  mode: QtyMode;
  label: string;
  /** نوع السعر المختار لهذا السطر — قطاعي افتراضياً */
  priceType: PriceType;
  /** سعر الوحدة الفعلي وقت الإضافة (لقطة) */
  unitPrice: number;
}

interface ShiftInfo {
  id: string;
  opening_cash: number;
  opened_at?: string | null;
  seller_id?: string | null;
  seller_name?: string | null;
  status?: 'open' | 'closed';
  /** اسم الوردية الكامل كما تبنيه قاعدة البيانات */
  label?: string | null;
  /** الفترة المحفوظة على الوردية: صباحية / مسائية */
  period?: ShiftPeriod | null;
}

const PAYMENT_METHODS = [
  { id: 'cash', label: 'كاش' },
  { id: 'wallet', label: 'محفظة' },
  { id: 'instapay', label: 'إنستاباي' },
  { id: 'card', label: 'فيزا' },
] as const;

type PaymentMethod = (typeof PAYMENT_METHODS)[number]['id'];

const MODE_LABEL: Record<QtyMode, string> = {
  kg: 'كيلو',
  g: 'جرام',
  price: 'بالسعر',
  piece: 'قطعة',
};

/** الافتراضي للاختيار السريع حسب وحدة الصنف (يُستبدل بتخصيص المالك إن وجد) */
const DEFAULT_PICKS: Record<'kg' | 'piece', { qty: number; label: string }[]> = {
  kg: [
    { qty: 0.5, label: 'نص كيلو' },
    { qty: 1, label: 'كيلو' },
    { qty: 2, label: '٢ كيلو' },
    { qty: 5, label: '٥ كيلو' },
  ],
  piece: [
    { qty: 1, label: '١ قطعة' },
    { qty: 2, label: '٢ قطعة' },
    { qty: 3, label: '٣ قطع' },
    { qty: 6, label: '٦ قطع' },
  ],
};

/** أرقام عربية مختصرة للعرض */
const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
function arabicNum(value: number): string {
  const text = String(value);
  return text.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]).replace('.', '٫');
}

/** تسمية الكمية حسب وحدة الصنف */
function quantityLabel(unit: string, quantity: number): string {
  return unit === 'piece' ? `${quantity} قطعة` : formatWeight(quantity);
}

/** اختيارات الصنف السريعة: تخصيص المالك أولاً، وإلا الافتراضي حسب الوحدة */
function quickPicksFor(product: PosProduct): { qty: number; label: string }[] {
  const custom = (product.quick_picks ?? []).filter((q) => Number(q) > 0);
  if (custom.length > 0) {
    return custom.slice(0, 6).map((qty, i) => {
      const n = Number(qty);
      const label = product.quick_labels?.[i]?.trim();
      return {
        qty: n,
        label:
          label && label.length > 0
            ? label
            : product.unit === 'kg'
              ? `${arabicNum(n)} كيلو`
              : `${arabicNum(n)} قطعة`,
      };
    });
  }
  return DEFAULT_PICKS[product.unit === 'piece' ? 'piece' : 'kg'];
}

/**
 * الكاشير خطوة بخطوة:
 *  ١) كل المنتجات → اختيار صنف
 *  ٢) الكمية (كيلو / جرام / بالسعر / قطعة)
 *  ٣) صنف آخر أو إنهاء الطلب → إصدار الفاتورة والتحويل للطباعة
 */
export default function CashierPage() {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [step, setStep] = useState<'pick' | 'qty' | 'checkout'>('pick');
  const [picked, setPicked] = useState<PosProduct | null>(null);
  const [mode, setMode] = useState<QtyMode>('kg');
  /** نوع السعر لسطر الصنف المفتوح — القطاعي هو الافتراضي */
  const [priceType, setPriceType] = useState<PriceType>('retail');
  const [qtyValue, setQtyValue] = useState('');
  const [discountType, setDiscountType] = useState<'none' | 'percent' | 'amount'>('none');
  const [discountValue, setDiscountValue] = useState('');
  const [payments, setPayments] = useState<Record<PaymentMethod, string>>({
    cash: '',
    wallet: '',
    instapay: '',
    card: '',
  });
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('cash');
  const [paidAmount, setPaidAmount] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [isCredit, setIsCredit] = useState(false);
  const [shift, setShift] = useState<ShiftInfo | null>(null);
  /** وردية مفتوحة في المحل لكنها لكاشير آخر */
  const [otherOpenShift, setOtherOpenShift] = useState<ShiftInfo | null>(null);
  const [sellerName, setSellerName] = useState('البائع');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [processing, setProcessing] = useState(false);
  const [lastSale, setLastSale] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [shiftMode, setShiftMode] = useState<'open' | 'close'>('open');
  const [openingCash, setOpeningCash] = useState('');
  const [closingCash, setClosingCash] = useState('');
  /** سبب العجز/الفائض — إجباري عند وجود فرق بين المعدود والمتوقع */
  const [closingNote, setClosingNote] = useState('');
  /** ملخص الوردية الحيّة (المتوقع من الخزنة) لعرضه في شاشة التسليم */
  const [handover, setHandover] = useState<ShiftSummary | null>(null);
  const [handoverBusy, setHandoverBusy] = useState(false);
  /** الفترة المختارة لاسم الوردية (صباحية / مسائية) — الافتراضي حسب وقت الفتح */
  const [shiftPeriodChoice, setShiftPeriodChoice] = useState<ShiftPeriod>(() => shiftPeriod(new Date()).key);
  const [shiftBusy, setShiftBusy] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  /** تصنيف المصروف — يحدد حساب القيد في شجرة الحسابات (0015) */
  const [expenseCategories, setExpenseCategories] = useState<string[]>(['مصاريف تشغيلية أخرى']);
  const [expenseCategory, setExpenseCategory] = useState('مصاريف تشغيلية أخرى');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseNote, setExpenseNote] = useState('');

  // ===== تحميل البيانات =====
  const loadProducts = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('rpc_pos_products');
    if (err) {
      setError('فشل تحميل الأصناف');
      return;
    }
    setProducts((data ?? []) as PosProduct[]);
  }, []);

  /**
   * تحميل الوردية المفتوحة.
   * ١) ورديتي أنا أولاً (rpc_my_open_shift) — حتى يستطيع كل كاشير فتح ورديته.
   * ٢) وإلا أي وردية مفتوحة في المحل (rpc_current_shift) لعرض أنها جارية.
   * ٣) وإلا قراءة مباشرة من الجدول كبديل — حتى لا يتوقف الزر إذا تغيّرت السياسات.
   */
  const loadShift = useCallback(async () => {
    const apply = (mineRow: ShiftInfo | null, otherRow: ShiftInfo | null) => {
      setShift(mineRow);
      setOtherOpenShift(otherRow);
      return mineRow ?? otherRow;
    };

    const mine = await supabase.rpc('rpc_my_open_shift');
    if (!mine.error) {
      const mineRow = (mine.data as ShiftInfo[] | null)?.[0] ?? null;
      if (mineRow) return apply(mineRow, null);

      // لا وردية لي → هل هناك وردية مفتوحة لكاشير آخر؟
      const anyOpen = await supabase.rpc('rpc_current_shift');
      const otherRow = anyOpen.error ? null : ((anyOpen.data as ShiftInfo[] | null)?.[0] ?? null);
      return apply(null, otherRow);
    }

    // بديل: قراءة مباشرة من الجدول (كل الورديات المفتوحة)
    const { data } = await supabase
      .from('shifts')
      .select('id, opening_cash, opened_at, seller_id, status')
      .eq('status', 'open')
      .order('opened_at', { ascending: false });
    const rows = (data as ShiftInfo[] | null) ?? [];
    const me = await supabase.auth.getSession();
    const myId = me.data.session?.user.id ?? null;
    const mineRow = rows.find((r) => r.seller_id && r.seller_id === myId) ?? null;
    return apply(mineRow, mineRow ? null : (rows[0] ?? null));
  }, []);

  useEffect(() => {
    loadProducts();
    loadShift();
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) return;
      const { data } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', session.user.id)
        .single();
      if (data?.full_name) setSellerName(data.full_name as string);
    })();
  }, [loadProducts, loadShift]);

  /** تصنيفات المصروفات من قاعدة البيانات — لاختيار الحساب الصحيح للقيد (0015) */
  useEffect(() => {
    supabase.rpc('rpc_expense_categories').then(({ data }) => {
      const names = ((data ?? []) as { name: string; active: boolean }[])
        .filter((c) => c.active)
        .map((c) => c.name);
      if (names.length) {
        setExpenseCategories(names);
        setExpenseCategory((prev) => (names.includes(prev) ? prev : names[names.length - 1]));
      }
    });
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q)
    );
  }, [products, search]);

  // ===== الخطوة ٢: الكمية =====
  const pickProduct = (product: PosProduct) => {
    setPicked(product);
    setMode(product.unit === 'piece' ? 'piece' : 'kg');
    setPriceType('retail');
    setQtyValue(product.unit === 'piece' ? '1' : '1');
    setError('');
    setStep('qty');
  };

  /**
   * إضافة صنف للفاتورة فوراً بكمية جاهزة (نقرة واحدة من الاختيار السريع).
   * الكمية بوحدة الصنف: كجم للوزني أو عدد القطع — بنفس قواعد «إضافة» العادية.
   */
  const quickAdd = (product: PosProduct, qty: number) => {
    if (Number(product.stock) <= 0) {
      setError(`«${product.name}» نفدت كميته`);
      return;
    }
    const price = Number(product.price_sell) || 0;
    const quantity = roundWeight(Math.max(qty, 0));
    if (quantity <= 0) return;
    if (quantity > Number(product.stock)) {
      setError(
        `المطلوب أكبر من المخزون المتاح من «${product.name}» (${product.unit === 'kg' ? formatWeight(product.stock) : `${product.stock} قطعة`})`
      );
      return;
    }
    const mode: QtyMode = product.unit === 'piece' ? 'piece' : 'kg';
    const label = product.unit === 'piece' ? `${quantity} قطعة` : formatWeight(quantity);

    setCart((prev) => {
      const same = prev.find(
        (l) =>
          l.product.id === product.id &&
          !l.amountMode &&
          l.priceType === 'retail' &&
          l.unitPrice === price
      );
      if (same) {
        return prev.map((l) =>
          l.key === same.key
            ? {
                ...l,
                quantity: roundWeight(l.quantity + quantity),
                label: quantityLabel(product.unit, roundWeight(l.quantity + quantity)),
              }
            : l
        );
      }
      return [
        ...prev,
        {
          key: `${product.id}-qty-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          product,
          quantity,
          amountMode: false,
          mode,
          label,
          priceType: 'retail',
          unitPrice: price,
        },
      ];
    });

    setError('');
    setSuccess(`+ «${product.name}» — ${label} (${formatMoney(roundMoney(quantity * price))})`);
    setTimeout(() => setSuccess(''), 2500);
  };

  const qtyNumber = Number(qtyValue) || 0;

  const computed = useMemo(() => {
    if (!picked) return { quantity: 0, amount: 0, label: '', warning: '', unitPrice: 0 };
    const wholesale = wholesalePriceFor(picked, picked.unit);
    const unitPrice =
      priceType === 'wholesale' ? wholesale ?? 0 : Number(picked.price_sell) || 0;
    const priceWarning =
      priceType === 'wholesale' && wholesale == null
        ? 'سعر الجملة غير متاح لهذا الصنف/الوحدة — اختَر «قطاعي» أو اطلب من الإدارة ضبط سعر الجملة'
        : '';
    if (priceWarning) {
      return { quantity: 0, amount: 0, label: '', warning: priceWarning, unitPrice: 0 };
    }

    if (mode === 'price') {
      const amount = roundMoney(qtyNumber);
      const quantity = unitPrice > 0 ? weightFromAmount(amount, unitPrice) : 0;
      return {
        quantity,
        amount,
        unitPrice,
        label: `${formatMoney(amount)} (${formatWeight(quantity)})`,
        warning:
          picked.unit === 'kg' && quantity > Number(picked.stock)
            ? `المطلوب أكبر من المخزون (${formatWeight(picked.stock)})`
            : '',
      };
    }

    if (mode === 'piece') {
      const quantity = roundWeight(Math.max(qtyNumber, 0));
      return {
        quantity,
        amount: roundMoney(quantity * unitPrice),
        unitPrice,
        label: `${quantity} قطعة`,
        warning: quantity > Number(picked.stock) ? `المطلوب أكبر من المخزون (${picked.stock})` : '',
      };
    }

    // كيلو أو جرام
    const quantity = mode === 'g' ? roundWeight(qtyNumber / 1000) : roundWeight(qtyNumber);
    return {
      quantity,
      amount: roundMoney(quantity * unitPrice),
      unitPrice,
      label: `${formatWeight(quantity)}`,
      warning: quantity > Number(picked.stock) ? `المطلوب أكبر من المخزون (${formatWeight(picked.stock)})` : '',
    };
  }, [picked, mode, qtyNumber, priceType]);

  const commitPicked = (next: 'pick' | 'checkout') => {
    if (!picked) return;
    if (priceType === 'wholesale' && wholesalePriceFor(picked, picked.unit) == null) {
      setError('سعر الجملة غير متاح لهذا الصنف/الوحدة — اختَر «قطاعي» أو اطلب من الإدارة ضبط سعر الجملة');
      return;
    }
    if (computed.quantity <= 0 || computed.amount <= 0) {
      setError('اكتب كمية أو مبلغ صحيح');
      return;
    }
    if (computed.warning) {
      setError(computed.warning);
      return;
    }

    const amountMode = mode === 'price';
    const line: CartLine = {
      key: `${picked.id}-${amountMode ? 'amt' : 'qty'}-${Date.now()}`,
      product: picked,
      quantity: computed.quantity,
      amountMode,
      amount: amountMode ? computed.amount : undefined,
      mode,
      label: computed.label,
      priceType,
      unitPrice: computed.unitPrice,
    };

    setCart((prev) => {
      const same = prev.find(
        (l) =>
          l.product.id === picked.id &&
          l.amountMode === amountMode &&
          l.priceType === priceType &&
          l.unitPrice === line.unitPrice
      );
      if (same) {
        return prev.map((l) =>
          l.key === same.key
            ? {
                ...l,
                quantity: roundWeight(l.quantity + line.quantity),
                amount: amountMode ? roundMoney((l.amount ?? 0) + (line.amount ?? 0)) : undefined,
                label: amountMode
                  ? formatMoney(roundMoney((l.amount ?? 0) + (line.amount ?? 0)))
                  : quantityLabel(picked.unit, roundWeight(l.quantity + line.quantity)),
              }
            : l
        );
      }
      return [...prev, line];
    });

    setPicked(null);
    setQtyValue('');
    setError('');
    setStep(next);
  };

  /** أحدث نسخة من الصنف من قائمة الكاشير (قد تتغير الأسعار/الوحدة أثناء فتح الشاشة) */
  const freshProduct = (product: PosProduct): PosProduct =>
    products.find((p) => p.id === product.id) ?? product;

  const editLine = (line: CartLine) => {
    setCart((prev) => prev.filter((l) => l.key !== line.key));
    const fresh = freshProduct(line.product);
    setPicked(fresh);
    setError('');
    // تغيير وحدة البيع يلغي معنى الكمية القديمة — نطلب اختيار الكمية والسعر من جديد
    if (fresh.unit !== line.product.unit) {
      setMode(fresh.unit === 'piece' ? 'piece' : 'kg');
      setPriceType('retail');
      setQtyValue(fresh.unit === 'piece' ? '1' : '1');
      setError(
        `وحدة «${fresh.name}» اتغيرت — اختَر الكمية ونوع السعر من جديد قبل تأكيد البيع`
      );
      setStep('qty');
      return;
    }
    setMode(line.amountMode ? 'price' : line.mode);
    setPriceType(line.priceType);
    if (line.priceType === 'wholesale' && wholesalePriceFor(fresh, fresh.unit) == null) {
      setError(
        'سعر الجملة بقى غير متاح لهذا الصنف/الوحدة — اختَر «قطاعي» أو راجع الإدارة قبل تأكيد البيع'
      );
    }
    setQtyValue(
      line.amountMode
        ? String(line.amount ?? '')
        : String(line.mode === 'g' ? roundWeight(line.quantity * 1000) : line.quantity)
    );
    setStep('qty');
  };

  const removeLine = (key: string) => setCart((prev) => prev.filter((l) => l.key !== key));

  const resetOrder = () => {
    setCart([]);
    setPicked(null);
    setPriceType('retail');
    setQtyValue('');
    setStep('pick');
    setDiscountType('none');
    setDiscountValue('');
    setPayments({ cash: '', wallet: '', instapay: '', card: '' });
    setPaidAmount('');
    setCustomerName('');
    setCustomerPhone('');
    setIsCredit(false);
    setError('');
  };

  // ===== الحساب =====
  const itemAmount = (l: CartLine) =>
    l.amountMode ? (l.amount ?? 0) : roundMoney(l.quantity * l.unitPrice);

  const subtotal = useMemo(
    () => roundMoney(cart.reduce((sum, l) => sum + itemAmount(l), 0)),
    [cart]
  );

  const discount = useMemo(() => {
    if (discountType === 'none' || !discountValue) return 0;
    const v = parseFloat(discountValue);
    if (isNaN(v)) return 0;
    if (discountType === 'percent') return roundMoney((Math.min(v, 100) * subtotal) / 100);
    return roundMoney(Math.min(v, subtotal));
  }, [discountType, discountValue, subtotal]);

  const total = roundMoney(Math.max(subtotal - discount, 0));

  const totalPaidInput = useMemo(() => {
    const input = parseFloat(paidAmount);
    if (!isNaN(input)) return roundMoney(input);
    return roundMoney(
      (parseFloat(payments.cash) || 0) +
        (parseFloat(payments.wallet) || 0) +
        (parseFloat(payments.instapay) || 0) +
        (parseFloat(payments.card) || 0)
    );
  }, [paidAmount, payments]);

  // ===== إصدار الفاتورة + الطباعة =====
  const issueOrder = async () => {
    setError('');
    setSuccess('');

    if (cart.length === 0) {
      setError('الطلب فارغ — اختر منتجاً أولاً');
      return;
    }

    // لا نبدّل السعر تلقائياً: أي سطر جملة أصبح غير متاح/متغير يُوقف البيع حتى يختار الكاشير
    for (const line of cart) {
      const fresh = freshProduct(line.product);
      if (fresh.unit !== line.product.unit) {
        setError(
          `وحدة «${fresh.name}» اتغيرت — احذف السطر وأضفه من جديد قبل تأكيد البيع`
        );
        return;
      }
      if (line.priceType === 'wholesale') {
        const currentWholesale = wholesalePriceFor(fresh, fresh.unit);
        if (currentWholesale == null) {
          setError(
            `سعر الجملة غير متاح لـ«${fresh.name}» — افتح السطر واختَر السعر من جديد`
          );
          return;
        }
        if (roundMoney(currentWholesale) !== roundMoney(line.unitPrice)) {
          setError(
            `سعر الجملة لـ«${fresh.name}» اتغير — افتح السطر واختَر السعر من جديد قبل التأكيد`
          );
          return;
        }
      }
    }

    setProcessing(true);
    try {
      const items = cart.map((l) => ({
        product_id: l.product.id,
        quantity: l.quantity,
        unit_price: l.unitPrice,
        amount: l.amountMode ? (l.amount ?? 0) : undefined,
        amount_mode: l.amountMode,
        price_type: l.priceType,
        unit: l.product.unit,
      }));

      const idempotencyKey = `sale-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const paymentList = [
        { method: 'cash', amount: parseFloat(payments.cash) || 0 },
        { method: 'wallet', amount: parseFloat(payments.wallet) || 0 },
        { method: 'instapay', amount: parseFloat(payments.instapay) || 0 },
        { method: 'card', amount: parseFloat(payments.card) || 0 },
      ].filter((p) => p.amount > 0);

      const result = await createSaleAction({
        idempotency_key: idempotencyKey,
        seller_id: await currentUserId(),
        shift_id: shift?.id ?? null,
        customer_id: null,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        is_credit: isCredit,
        items,
        discount,
        paid_amount: isCredit ? total : totalPaidInput || total,
        payments: paymentList.length > 0 ? paymentList : [{ method: selectedMethod, amount: total }],
        payment_method: isCredit ? 'credit' : selectedMethod,
        note: null,
      });

      if (result) {
        const { data: saleData } = await supabase
          .from('sales')
          .select('*')
          .eq('id', result.sale_id)
          .single();
        const { data: itemData } = await supabase
          .from('sale_items')
          .select('*')
          .eq('sale_id', result.sale_id);

        setLastSale({ sale: saleData as Sale, items: itemData as SaleItem[] });
        setSuccess(`تم إصدار الفاتورة رقم ${result.invoice_no} — ${formatMoney(result.total)}`);
        resetOrder();
        loadProducts();
        loadShift();
        // تحويل تلقائي إلى الطباعة
        setTimeout(() => window.print(), 500);
      }
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ، حاول مرة أخرى');
    } finally {
      setProcessing(false);
    }
  };

  // ===== الوردية والمصروف =====
  /** يفتح نافذة فتح الوردية ويجهّز الفترة الافتراضية (حسب وقت الضغط) */
  const startOpenShift = () => {
    setError('');
    setShiftPeriodChoice(shiftPeriod(new Date()).key);
    setShiftMode('open');
    setShowShiftModal(true);
  };

  /** يقفل نافذة فتح الوردية (زر «تقفيل»/«متابعة» في النافذة) */
  const startCloseShift = () => {
    setError('');
    setShiftMode('close');
    setClosingCash('');
    setClosingNote('');
    setShowShiftModal(true);
    loadHandover();
  };

  /** يجيب المتوقع والمبيعات الكاش من الخزنة لعرض المتوقع قبل التسليم */
  const loadHandover = async () => {
    if (!shift) return;
    setHandoverBusy(true);
    try {
      const { data, error: rpcError } = await supabase.rpc('rpc_shift_summary', {
        p_shift_id: shift.id,
      });
      if (rpcError) throw rpcError;
      setHandover((data as unknown as ShiftSummary) ?? null);
    } catch {
      setHandover(null);
    } finally {
      setHandoverBusy(false);
    }
  };

  const openShift = async () => {
    setError('');
    setShiftBusy(true);
    try {
      const result = await openShiftAction({
        seller_id: await currentUserId(),
        opening_cash: parseFloat(openingCash) || 0,
        period: shiftPeriodChoice,
      });
      const opened = await loadShift();
      setShowShiftModal(false);
      setOpeningCash('');
      const savedLabel = (result as { shift_label?: string } | undefined)?.shift_label;
      const name = opened?.label || savedLabel || shiftLabel(new Date(), sellerName);
      setSuccess(`تم فتح الوردية — ${name}`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل فتح الوردية');
    } finally {
      setShiftBusy(false);
    }
  };

  const doCloseShift = async () => {
    if (!shift) {
      setError('لا توجد وردية مفتوحة لتقفيلها');
      setShowShiftModal(false);
      return;
    }
    const counted = parseFloat(closingCash);
    if (!Number.isFinite(counted) || counted < 0) {
      setError('ادخل النقدية المعدودة في الدرج — لا يمكن التسليم بدون عدّ النقود');
      return;
    }
    // الفرق ظاهر أمام الكاشير — لا نرسل إلا مع كتابة السبب
    if (Math.abs(handoverDiff) >= 0.01 && !closingNote.trim()) {
      setError('فيه فرق بين المعدود والمتوقع — اكتب سبب العجز/الفائض');
      return;
    }

    setError('');
    setShiftBusy(true);
    try {
      const result = await closeShiftAction({
        shift_id: shift.id,
        seller_id: await currentUserId(),
        closing_cash: counted,
        note: closingNote.trim() || null,
      });
      const closedName = currentShiftName;
      const shortfall = Number(result?.shortfall ?? 0);
      const surplus = Number(result?.surplus ?? 0);
      setShowShiftModal(false);
      setClosingCash('');
      setClosingNote('');
      setHandover(null);
      setShift(null);

      const verdict =
        shortfall > 0
          ? `عجز ${formatMoney(shortfall)}`
          : surplus > 0
            ? `فائض ${formatMoney(surplus)}`
            : 'مطابق للخزنة ✓';
      setSuccess(
        `تم تسليم الوردية — ${closedName} — المعدود ${formatMoney(
          counted
        )}، المتوقع ${formatMoney(result?.expected_cash ?? 0)} — ${verdict}`
      );
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل تقفيل الوردية');
    } finally {
      setShiftBusy(false);
    }
  };

  const submitExpense = async () => {
    setError('');
    try {
      await createExpenseAction({
        amount: parseFloat(expenseAmount),
        category: expenseCategory,
        note: expenseNote,
        seller_id: await currentUserId(),
        shift_id: shift?.id ?? null,
      });
      setShowExpenseModal(false);
      setExpenseAmount('');
      setExpenseNote('');
      setSuccess('تم تسجيل المصروف');
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل تسجيل المصروف');
    }
  };

  const stepIndex = step === 'pick' ? 1 : step === 'qty' ? 2 : 3;

  /** ===== حساب التسليم المباشر (عجز / فائض / مطابق) ===== */
  const handoverExpected = Number(handover?.expected_cash ?? 0);
  const countedNum = parseFloat(closingCash);
  const hasCount = Number.isFinite(countedNum) && closingCash.trim() !== '';
  const handoverDiff = hasCount ? roundMoney(countedNum - handoverExpected) : 0;
  const handoverState: 'none' | 'matched' | 'shortfall' | 'surplus' = !hasCount
    ? 'none'
    : Math.abs(handoverDiff) < 0.01
      ? 'matched'
      : handoverDiff < 0
        ? 'shortfall'
        : 'surplus';

  /**
   * اسم من فتح الوردية: من الـ RPC إن رجع seller_name،
   * وإلا إذا كانت الوردية للمستخدم الحالي فاسمه المعروض في الشاشة.
   */
  const myPeriod = shiftPeriodOf(shift?.period, shift?.opened_at);
  const currentShiftName =
    shift?.label ||
    `وردية ${shift?.seller_name || sellerName} — ${myPeriod.label}`;
  const otherShiftName =
    otherOpenShift?.label ||
    `وردية ${otherOpenShift?.seller_name || 'كاشير آخر'} — ${shiftPeriodOf(
      otherOpenShift?.period,
      otherOpenShift?.opened_at
    ).label}`;

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-0">
      {/* شريط الوضع */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الكاشير</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            اختار المنتج → اكتب الكمية (كيلو / جرام / بالسعر) → إنهاء الطلب → طباعة
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shift ? (
            <>
              <span className="badge-green" title={currentShiftName}>
                وردية مفتوحة — {myPeriod.label}
              </span>
              <button type="button" onClick={startCloseShift} className="btn-secondary !py-1.5 text-xs">
                تقفيل الوردية
              </button>
            </>
          ) : otherOpenShift ? (
            <span className="badge-yellow" title={otherShiftName}>
              وردية جارية — {otherOpenShift.seller_name || 'كاشير آخر'}
            </span>
          ) : (
            <button
              type="button"
              onClick={startOpenShift}
              className="btn-primary !py-1.5 text-xs"
              aria-haspopup="dialog"
            >
              فتح وردية
            </button>
          )}
          <button type="button" onClick={() => setShowExpenseModal(true)} className="btn-secondary !py-1.5 text-xs">
            مصروف
          </button>
        </div>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {/* مؤشر الخطوات */}
      <div className="flex items-center gap-2 text-xs font-semibold">
        {[
          { n: 1, label: 'المنتج' },
          { n: 2, label: 'الكمية' },
          { n: 3, label: 'إنهاء الطلب والطباعة' },
        ].map((s) => (
          <div
            key={s.n}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 ${
              stepIndex === s.n
                ? 'bg-olive-600 text-white'
                : stepIndex > s.n
                  ? 'bg-olive-100 text-olive-700 dark:bg-olive-900/50 dark:text-olive-200'
                  : 'bg-olive-50 text-olive-400 dark:bg-olive-900/20'
            }`}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20 text-[11px]">{s.n}</span>
            {s.label}
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        {/* ===== منطقة العمل ===== */}
        <div className="flex flex-col gap-3">
          {step === 'pick' && (
            <>
              {/* شريط البحث — يفضل ظاهر أثناء تمرير الأصناف */}
              <div className="sticky top-[60px] z-10 -mx-1 flex items-center gap-2 rounded-xl bg-white/95 px-1 py-1 backdrop-blur dark:bg-olive-950/90 lg:top-2">
                <input
                  className="input"
                  placeholder="بحث بالاسم أو الباركود…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="بحث في الأصناف"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="btn-secondary shrink-0 !px-3 !py-2 text-xs"
                  >
                    مسح
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs text-olive-500 dark:text-olive-400">
                <span className="badge-green !bg-olive-100 !text-olive-700 dark:!bg-olive-900/40 dark:!text-olive-200">
                  كل المنتجات ({filtered.length})
                </span>
                <span>دوس على الصنف عشان تكتب الكمية</span>
              </div>

              {/* شبكة الأصناف — بطاقات موحّدة: الاسم / سعر البيع / المخزون */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {filtered.map((p) => {
                  const outOfStock = Number(p.stock) <= 0;
                  const unitLabel = p.unit === 'kg' ? 'كجم' : 'قطعة';
                  return (
                    <div
                      key={p.id}
                      className="group/card relative card flex flex-col overflow-hidden p-0 text-right transition hover:-translate-y-0.5 hover:border-olive-300 hover:shadow-md focus-within:ring-2 focus-within:ring-olive-500 dark:hover:border-olive-700"
                    >
                    <button
                      type="button"
                      onClick={() => pickProduct(p)}
                      aria-label={`${p.name} — ${formatMoney(p.price_sell)} / ${unitLabel}`}
                      className="flex flex-1 flex-col text-right focus:outline-none"
                    >
                      <div className="relative">
                        <ProductImage
                          src={p.image_url}
                          name={p.name}
                          className="aspect-square w-full bg-olive-50 object-cover"
                        />
                        <span className="absolute right-2 top-2 rounded-lg bg-white/90 px-1.5 py-0.5 text-[10px] font-bold text-olive-700 shadow-sm backdrop-blur dark:bg-olive-950/80 dark:text-olive-200">
                          {p.unit === 'kg' ? 'كيلو' : 'قطعة'}
                        </span>
                        {outOfStock && (
                          <span className="absolute inset-x-2 bottom-2 rounded-lg bg-red-600/90 px-2 py-1 text-[10px] font-bold text-white">
                            نفدت الكمية
                          </span>
                        )}
                      </div>
                      <div className="flex flex-1 flex-col gap-1 p-2.5">
                        <span className="line-clamp-2 min-h-[2rem] text-xs font-bold leading-tight text-olive-800 dark:text-olive-50">
                          {p.name}
                        </span>
                        <div className="mt-auto">
                          <p className="text-[10px] text-olive-400">سعر البيع</p>
                          <p className="text-sm font-extrabold leading-tight text-olive-600 dark:text-olive-300">
                            {formatMoney(p.price_sell)}
                            <span className="text-[10px] font-normal text-olive-400"> /{unitLabel}</span>
                          </p>
                        </div>
                        <p className="border-t border-olive-100 pt-1 text-[10px] text-olive-400 dark:border-olive-900/60">
                          المخزون: {p.unit === 'kg' ? formatWeight(p.stock) : `${p.stock} قطعة`}
                        </p>
                      </div>
                    </button>

                    {/*
                      الاختيار السريع: يظهر بمجرد مرور الماوس على البطاقة (أو التركيز
                      بالكيبورد، أو اللمس على الموبايل) — نقرة واحدة تضيف الصنف للفاتورة.
                    */}
                    {!outOfStock && (
                      <div
                        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 translate-y-2 rounded-b-2xl border-t border-olive-200 bg-white/95 p-1.5 opacity-0 shadow-[0_-6px_16px_rgba(0,0,0,0.08)] backdrop-blur transition-all duration-150 group-hover/card:pointer-events-auto group-hover/card:translate-y-0 group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:translate-y-0 group-focus-within/card:opacity-100 dark:border-olive-800 dark:bg-olive-950/95"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <p className="mb-1 px-1 text-[9px] font-bold text-olive-400">اختيار سريع — ضغطة واحدة</p>
                        <div className="grid grid-cols-2 gap-1">
                          {quickPicksFor(p).map((q) => (
                            <button
                              key={`${p.id}-${q.qty}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                quickAdd(p, q.qty);
                              }}
                              title={`${q.label} — ${formatMoney(roundMoney(q.qty * Number(p.price_sell)))}`}
                              className="rounded-lg bg-olive-100 px-1.5 py-1 text-[11px] font-bold text-olive-700 transition hover:bg-olive-600 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-olive-500 dark:bg-olive-900/60 dark:text-olive-100 dark:hover:bg-olive-500"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            pickProduct(p);
                          }}
                          className="mt-1 w-full rounded-lg py-1 text-[10px] font-semibold text-olive-500 hover:text-olive-700 dark:text-olive-400"
                        >
                          كمية مخصّصة…
                        </button>
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
              {filtered.length === 0 && (
                <p className="py-8 text-center text-sm text-olive-400">لا توجد أصناف مطابقة للبحث</p>
              )}
            </>
          )}

          {step === 'qty' && picked && (
            <div className="card flex flex-col gap-4 p-4">
              <div className="flex items-center gap-3">
                <ProductImage
                  src={picked.image_url}
                  name={picked.name}
                  className="h-16 w-16 shrink-0 rounded-xl bg-olive-50 object-cover"
                />
                <div className="min-w-0">
                  <h2 className="text-lg font-extrabold text-olive-800 dark:text-olive-50">{picked.name}</h2>
                  <p className="text-sm text-olive-500 dark:text-olive-300">
                    قطاعي: {formatMoney(picked.price_sell)} / {picked.unit === 'kg' ? 'كجم' : 'قطعة'} · المتاح:{' '}
                    {picked.unit === 'kg' ? formatWeight(picked.stock) : `${picked.stock} قطعة`}
                  </p>
                  {hasWholesalePrice(picked) && (
                    <p className="text-sm font-semibold text-olive-600 dark:text-olive-300">
                      جملة: {formatMoney(wholesalePriceFor(picked, picked.unit) ?? 0)} /{' '}
                      {picked.unit === 'kg' ? 'كجم' : 'قطعة'}
                    </p>
                  )}
                </div>
              </div>

              {/* نوع السعر — القطاعي افتراضي، والجملة تظهر فقط لو لها سعر للوحدة */}
              <div className="rounded-xl border border-olive-200 p-2.5 dark:border-olive-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="label mb-0">نوع السعر</p>
                  <span className="text-[11px] text-olive-400">
                    الوحدة: {picked.unit === 'kg' ? 'كجم' : 'قطعة'}
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPriceType('retail')}
                    className={`rounded-xl px-3 py-2 text-sm font-bold transition ${
                      priceType === 'retail'
                        ? 'bg-olive-600 text-white shadow-sm'
                        : 'bg-olive-100 text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200'
                    }`}
                  >
                    قطاعي
                    <span className="block text-[11px] font-semibold opacity-80">
                      {formatMoney(picked.price_sell)} / {picked.unit === 'kg' ? 'كجم' : 'قطعة'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceType('wholesale')}
                    disabled={!hasWholesalePrice(picked)}
                    title={
                      hasWholesalePrice(picked)
                        ? 'سعر الجملة المعتمد لهذا الصنف'
                        : 'لا يوجد سعر جملة معتمد لهذا الصنف/الوحدة'
                    }
                    className={`rounded-xl px-3 py-2 text-sm font-bold transition ${
                      priceType === 'wholesale'
                        ? 'bg-olive-600 text-white shadow-sm'
                        : hasWholesalePrice(picked)
                          ? 'bg-olive-100 text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200'
                          : 'cursor-not-allowed bg-olive-100/50 text-olive-400 dark:bg-olive-900/20 dark:text-olive-500'
                    }`}
                  >
                    جملة
                    <span className="block text-[11px] font-semibold opacity-80">
                      {hasWholesalePrice(picked)
                        ? `${formatMoney(wholesalePriceFor(picked, picked.unit) ?? 0)} / ${picked.unit === 'kg' ? 'كجم' : 'قطعة'}`
                        : 'غير متاح'}
                    </span>
                  </button>
                </div>
                {!hasWholesalePrice(picked) && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-olive-400">
                    سعر الجملة غير متاح لهذا الصنف/الوحدة — لازم الإدارة تضبطه من شاشة المنتجات.
                  </p>
                )}
              </div>

              {/* وحدة الإدخال */}
              <div>
                <p className="label mb-1">طريقة الإدخال</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(picked.unit === 'piece'
                    ? (['piece', 'price'] as QtyMode[])
                    : (['kg', 'g', 'price'] as QtyMode[])
                  ).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setMode(m);
                        setQtyValue('');
                      }}
                      className={`rounded-xl px-3 py-2 text-sm font-bold transition ${
                        mode === m
                          ? 'bg-olive-600 text-white shadow-sm'
                          : 'bg-olive-100 text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200'
                      }`}
                    >
                      {MODE_LABEL[m]}
                    </button>
                  ))}
                </div>
              </div>

              {/* الإدخال */}
              <div>
                <label className="label" htmlFor="cashierQty">
                  {mode === 'price'
                    ? 'المبلغ بالجنيه'
                    : mode === 'g'
                      ? 'الوزن بالجرام'
                      : mode === 'piece'
                        ? 'العدد (قطع)'
                        : 'الوزن بالكيلو'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="cashierQty"
                    className="input text-lg font-bold"
                    inputMode="decimal"
                    autoFocus
                    value={qtyValue}
                    onChange={(e) => setQtyValue(e.target.value)}
                    placeholder={mode === 'price' ? '50' : mode === 'g' ? '250' : '1'}
                  />
                  <span className="shrink-0 text-sm font-semibold text-olive-500 dark:text-olive-300">
                    {mode === 'price' ? 'ج.م' : mode === 'g' ? 'جرام' : mode === 'piece' ? 'قطعة' : 'كجم'}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(mode === 'price'
                    ? [10, 20, 50, 100]
                    : mode === 'g'
                      ? [100, 250, 500, 750]
                      : mode === 'piece'
                        ? [1, 2, 3, 5]
                        : [0.25, 0.5, 1, 2]
                  ).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setQtyValue(String(v))}
                      className="rounded-lg bg-olive-100 px-2.5 py-1 text-xs font-semibold text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200"
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              {/* الناتج */}
              <div className="rounded-xl bg-olive-900 p-3 text-olive-50 dark:bg-olive-950">
                <div className="flex items-center justify-between text-xs text-olive-300">
                  <span>سعر الوحدة</span>
                  <span>
                    {formatMoney(computed.unitPrice)} / {picked.unit === 'kg' ? 'كجم' : 'قطعة'}
                  </span>
                </div>
                <div className="mb-1 flex items-center justify-between text-xs text-olive-300">
                  <span>نوع السعر</span>
                  <span className="font-bold text-olive-100">{priceTypeLabel(priceType)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span>المطلوب</span>
                  <span className="font-extrabold">
                    {mode === 'price' ? formatMoney(computed.amount) : computed.label}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-olive-300">
                  <span>{picked.unit === 'piece' ? 'العدد المحسوب' : 'الوزن المحسوب'}</span>
                  <span>
                    {picked.unit === 'piece'
                      ? `${computed.quantity} قطعة`
                      : formatWeight(computed.quantity)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-base font-extrabold">
                  <span>الإجمالي</span>
                  <span>{formatMoney(computed.amount)}</span>
                </div>
              </div>
              {computed.warning && <Notice type="error">{computed.warning}</Notice>}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => commitPicked('pick')}
                  className="btn-secondary flex-1 !py-3 text-sm"
                >
                  ➕ إضافة ومنتج آخر
                </button>
                <button
                  type="button"
                  onClick={() => commitPicked('checkout')}
                  className="btn-primary flex-1 !py-3 text-sm"
                >
                  ✅ إضافة وإنهاء الطلب
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPicked(null);
                    setPriceType('retail');
                    setStep('pick');
                    setError('');
                  }}
                  className="btn-ghost !py-3 text-xs"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          {step === 'checkout' && (
            <div className="card flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">مراجعة الطلب</h2>
                <button
                  type="button"
                  onClick={() => setStep('pick')}
                  className="btn-ghost !px-2 !py-1 text-xs"
                >
                  + إضافة منتج
                </button>
              </div>

              {cart.length === 0 ? (
                <p className="py-6 text-center text-sm text-olive-400">الطلب فارغ</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {cart.map((line) => (
                    <li
                      key={line.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-olive-200 p-2.5 dark:border-olive-800"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-olive-800 dark:text-olive-50">
                          {line.product.name}
                        </p>
                        <p className="text-[11px] text-olive-500 dark:text-olive-400">
                          {line.label} · {formatMoney(line.unitPrice)}/
                          {line.product.unit === 'kg' ? 'كجم' : 'قطعة'} ·{' '}
                          <span
                            className={
                              line.priceType === 'wholesale'
                                ? 'font-bold text-amber-700 dark:text-amber-400'
                                : 'font-semibold text-olive-600 dark:text-olive-300'
                            }
                          >
                            {priceTypeLabel(line.priceType)}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-sm font-extrabold text-olive-700 dark:text-olive-200">
                          {formatMoney(itemAmount(line))}
                        </span>
                        <button
                          type="button"
                          onClick={() => editLine(line)}
                          className="rounded-lg px-1.5 py-1 text-[11px] font-semibold text-olive-600 hover:bg-olive-100 dark:text-olive-300 dark:hover:bg-olive-900/40"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => removeLine(line.key)}
                          className="rounded-lg px-1.5 py-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                          aria-label="حذف"
                        >
                          ✕
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {/* الخصم */}
              <div className="rounded-xl bg-olive-50 p-2.5 dark:bg-olive-900/20">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-olive-600 dark:text-olive-300">الخصم</span>
                  <div className="flex gap-1">
                    {(['none', 'percent', 'amount'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setDiscountType(t)}
                        className={`rounded-lg px-2 py-1 text-[10px] font-semibold ${
                          discountType === t
                            ? 'bg-olive-600 text-white'
                            : 'bg-olive-200/60 text-olive-600 dark:bg-olive-800/50 dark:text-olive-300'
                        }`}
                      >
                        {t === 'none' ? 'بدون' : t === 'percent' ? 'نسبة %' : 'مبلغ'}
                      </button>
                    ))}
                  </div>
                </div>
                {discountType !== 'none' && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="input !py-1.5 text-sm"
                      placeholder={discountType === 'percent' ? 'نسبة الخصم' : 'مبلغ الخصم'}
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                    />
                    {discountType === 'percent' && <span className="text-xs text-olive-400">%</span>}
                  </div>
                )}
              </div>

              {/* العميل الآجل */}
              <div className="flex flex-col gap-1.5 rounded-xl bg-olive-50 p-2.5 dark:bg-olive-900/20">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-olive-600 dark:text-olive-300">
                  <input
                    type="checkbox"
                    checked={isCredit}
                    onChange={(e) => setIsCredit(e.target.checked)}
                    className="h-4 w-4 accent-olive-600"
                  />
                  بيع آجل
                </label>
                {isCredit && (
                  <>
                    <input
                      className="input !py-1.5 text-sm"
                      placeholder="اسم العميل (اختياري)"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                    <input
                      className="input !py-1.5 text-sm"
                      placeholder="تليفون العميل"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                    />
                  </>
                )}
              </div>

              {/* المدفوعات */}
              {!isCredit && (
                <div className="rounded-xl bg-olive-50 p-2.5 dark:bg-olive-900/20">
                  <p className="mb-1.5 text-xs font-semibold text-olive-600 dark:text-olive-300">طريقة الدفع</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PAYMENT_METHODS.map((m) => (
                      <div key={m.id} className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMethod(m.id);
                            setPayments((prev) => ({ ...prev, [m.id]: String(total) }));
                          }}
                          className={`shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-semibold ${
                            selectedMethod === m.id
                              ? 'bg-olive-600 text-white'
                              : 'bg-olive-200/60 text-olive-600 dark:bg-olive-800/50 dark:text-olive-300'
                          }`}
                        >
                          {m.label}
                        </button>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="input !py-1.5 text-sm"
                          placeholder="0"
                          value={payments[m.id]}
                          onChange={(e) => setPayments((prev) => ({ ...prev, [m.id]: e.target.value }))}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="shrink-0 text-xs font-semibold text-olive-600 dark:text-olive-300">
                      المدفوع:
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="input !py-1.5 text-sm"
                      placeholder={String(total)}
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ===== ملخص الطلب ===== */}
        <div className="card flex flex-col gap-3 p-4 lg:sticky lg:top-20 lg:self-start">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">
              الطلب ({cart.length})
            </h2>
            {cart.length > 0 && (
              <button type="button" onClick={resetOrder} className="btn-ghost !px-2 !py-1 text-xs">
                مسح
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="rounded-xl bg-olive-50 py-6 text-center text-sm text-olive-400 dark:bg-olive-900/20">
              الطلب فارغ — اختار منتج من القائمة
            </div>
          ) : (
            <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
              {cart.map((line) => (
                <li key={line.key} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-olive-700 dark:text-olive-200">{line.product.name}</span>
                  <span className="shrink-0 font-bold text-olive-800 dark:text-olive-50">
                    {formatMoney(itemAmount(line))}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-1 rounded-xl bg-olive-900 p-3 text-olive-50 dark:bg-olive-950">
            <div className="flex justify-between text-sm">
              <span>المجموع</span>
              <span>{formatMoney(subtotal)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-sm">
                <span>الخصم</span>
                <span>-{formatMoney(discount)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-olive-700 pt-1.5 text-base font-extrabold">
              <span>الإجمالي</span>
              <span>{formatMoney(total)}</span>
            </div>
            {!isCredit && (
              <>
                <div className="flex justify-between text-xs text-olive-300">
                  <span>المدفوع</span>
                  <span>{formatMoney(totalPaidInput || total)}</span>
                </div>
                <div className="flex justify-between text-xs text-amber-300">
                  <span>الباقي</span>
                  <span>{formatMoney(Math.max((totalPaidInput || total) - total, 0))}</span>
                </div>
              </>
            )}
            <SubmitButton
              onClick={step === 'checkout' ? issueOrder : () => setStep('checkout')}
              loading={processing}
              disabled={cart.length === 0}
              className="mt-1 w-full !bg-white !text-olive-800"
            >
              {step === 'checkout' ? '🖨 إنهاء الطلب وطباعة الفاتورة' : 'متابعة — إنهاء الطلب'}
            </SubmitButton>
          </div>
          {step !== 'pick' && (
            <button
              type="button"
              onClick={() => {
                setPicked(null);
                setStep('pick');
              }}
              className="btn-ghost !py-2 text-xs"
            >
              ← اختيار منتج تاني
            </button>
          )}
        </div>
      </div>

      {/* شريط سفلي للموبايل */}
      {cart.length > 0 && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-olive-200 bg-white/95 p-2.5 shadow-lg backdrop-blur lg:hidden dark:border-olive-800 dark:bg-olive-950/95">
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-col">
              <span className="text-[11px] text-olive-500 dark:text-olive-400">
                {cart.length} صنف · الإجمالي
              </span>
              <span className="text-base font-extrabold text-olive-800 dark:text-olive-50">
                {formatMoney(total)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => (step === 'checkout' ? issueOrder() : setStep('checkout'))}
              disabled={processing}
              className="btn-primary ml-auto flex-1 !py-3 text-sm"
            >
              {processing
                ? 'جارٍ الإصدار…'
                : step === 'checkout'
                  ? '🖨 إنهاء الطلب وطباعة'
                  : 'متابعة — إنهاء الطلب'}
            </button>
          </div>
        </div>
      )}

      {/* ===== إيصال آخر عملية ===== */}
      {lastSale && (
        <div className="card flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">
              فاتورة رقم {lastSale.sale.invoice_no} — {formatMoney(lastSale.sale.total)}
            </h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => window.print()} className="btn-primary !py-1.5 text-xs">
                🖨 طباعة تاني
              </button>
              <Link href={`/invoices/${lastSale.sale.id}`} className="btn-ghost !py-1.5 text-xs">
                📄 فاتورة A4
              </Link>
              <Link href={`/invoices/${lastSale.sale.id}/receipt`} className="btn-ghost !py-1.5 text-xs">
                🧾 إيصال
              </Link>
              <button type="button" onClick={() => setLastSale(null)} className="btn-ghost !py-1.5 text-xs">
                إغلاق
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الصنف</th>
                  <th className="py-2 pr-3 text-right font-semibold">الكمية</th>
                  <th className="py-2 pr-3 text-right font-semibold">السعر</th>
                  <th className="py-2 text-right font-semibold">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {lastSale.items.map((item) => (
                  <tr key={item.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{item.product_name}</td>
                    <td className="py-2 pr-3">
                      {item.unit === 'piece' ? `${item.quantity} قطعة` : formatWeight(item.quantity)}
                      {item.amount_mode && ' (بالجنيه)'}
                    </td>
                    <td className="py-2 pr-3">{formatMoney(item.unit_price)}</td>
                    <td className="py-2 text-right font-bold">{formatMoney(item.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="py-2 text-right font-bold">
                    الإجمالي
                  </td>
                  <td className="py-2 text-right font-extrabold text-olive-700 dark:text-olive-200">
                    {formatMoney(lastSale.sale.total)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ===== نوافذ الوردية والمصروف ===== */}
      <Modal
        open={showShiftModal}
        onClose={() => setShowShiftModal(false)}
        title={shiftMode === 'open' ? 'فتح وردية' : 'تقفيل الوردية'}
        size="sm"
      >
        {shiftMode === 'open' ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              openShift();
            }}
          >
            <p className="text-sm text-olive-500 dark:text-olive-400">
              اكتب قيمة النقدية الموجودة في الدرج وقت فتح الوردية
            </p>

            {/* اسم الوردية = البائع/الكاشير الذي يفتحها + الفترة */}
            <div className="card bg-olive-50/70 p-3 text-sm dark:bg-olive-900/30">
              <p className="text-xs text-olive-500 dark:text-olive-400">اسم الوردية</p>
              <p className="mt-0.5 font-bold text-olive-800 dark:text-olive-100">
                {shiftLabel(new Date(), sellerName)}
              </p>
            </div>

            <div>
              <span className="label">الفترة</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="فترة الوردية">
                {(['morning', 'evening'] as const).map((p) => {
                  const info = shiftPeriodFromHour(p === 'evening' ? 18 : 9);
                  const active = shiftPeriodChoice === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setShiftPeriodChoice(p)}
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                        active
                          ? 'border-olive-600 bg-olive-600 text-white shadow'
                          : 'border-olive-300 bg-white text-olive-700 hover:bg-olive-50 dark:border-olive-800 dark:bg-olive-950/60 dark:text-olive-200'
                      }`}
                    >
                      {info.emoji} {info.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-olive-400">يُختار تلقائياً حسب وقت فتح الوردية</p>
            </div>

            <div>
              <label className="label" htmlFor="openingCash">
                النقدية المعدود وقت الفتح
              </label>
              <input
                id="openingCash"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                autoFocus
                className="input"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <SubmitButton type="submit" loading={shiftBusy}>
              فتح الوردية
            </SubmitButton>
          </form>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              doCloseShift();
            }}
          >
            <p className="text-sm text-olive-500 dark:text-olive-400">
              عدّ النقود في الدرج واكتبها — لازم تطابق الخزنة، وأي فرق يُسجَّل عجزاً أو فائضاً
            </p>

            {shift && (
              <div className="card bg-olive-50/70 p-3 text-sm dark:bg-olive-900/30">
                <p className="text-xs text-olive-500 dark:text-olive-400">الوردية الجارية</p>
                <p className="mt-0.5 font-bold text-olive-800 dark:text-olive-100">{currentShiftName}</p>
                <p className="mt-1 text-xs text-olive-500 dark:text-olive-400">
                  نقدية الفتح: {formatMoney(shift.opening_cash)}
                </p>
              </div>
            )}

            {/* تفاصيل الخزنة: من أين جاء المتوقع */}
            {handover ? (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-olive-200 bg-white p-3 text-xs dark:border-olive-800 dark:bg-olive-950/40">
                <dt className="text-olive-500 dark:text-olive-400">نقدية الافتتاح</dt>
                <dd className="text-left font-semibold tabular-nums text-olive-800 dark:text-olive-100">
                  {formatMoney(handover.opening_cash)}
                </dd>
                <dt className="text-olive-500 dark:text-olive-400">مبيعات كاش</dt>
                <dd className="text-left font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  + {formatMoney(handover.cash_sales)}
                </dd>
                <dt className="text-olive-500 dark:text-olive-400">مرتجعات كاش</dt>
                <dd className="text-left font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                  − {formatMoney(handover.returns_total)}
                </dd>
                <dt className="text-olive-500 dark:text-olive-400">مصروفات من الدرج</dt>
                <dd className="text-left font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                  − {formatMoney(handover.expenses_total)}
                </dd>
                <dt className="text-olive-500 dark:text-olive-400">تحصيلات كاش</dt>
                <dd className="text-left font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  + {formatMoney(handover.collections_total)}
                </dd>
                <dt className="col-span-2 mt-1 flex items-center justify-between border-t border-olive-200 pt-1.5 text-sm dark:border-olive-800">
                  <span className="font-bold text-olive-700 dark:text-olive-200">المتوقع في الدرج</span>
                  <span className="font-extrabold tabular-nums text-olive-900 dark:text-white">
                    {formatMoney(handoverExpected)}
                  </span>
                </dt>
              </dl>
            ) : (
              <p className="text-xs text-olive-400">
                {handoverBusy ? 'جارٍ حساب المتوقع من الخزنة…' : 'تعذّر تحميل ملخص الخزنة'}
              </p>
            )}

            <div>
              <label className="label" htmlFor="closingCash">
                النقدية المعدودة في الدرج <span className="text-rose-600">*</span>
              </label>
              <input
                id="closingCash"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                autoFocus
                required
                className="input text-lg font-bold tabular-nums"
                value={closingCash}
                onChange={(e) => setClosingCash(e.target.value)}
                placeholder="0.00"
              />
            </div>

            {/* حالة التسليم المباشرة */}
            {handoverState === 'matched' && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-bold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                ✓ مطابق للخزنة — لا يوجد عجز ولا فائض
              </div>
            )}
            {handoverState === 'shortfall' && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm dark:border-rose-800 dark:bg-rose-950/40">
                <p className="font-bold text-rose-800 dark:text-rose-300">
                  عجز {formatMoney(Math.abs(handoverDiff))} — المعدود أقل من المتوقع
                </p>
                <p className="mt-0.5 text-xs text-rose-700 dark:text-rose-400">
                  يُسجَّل العجز على الوردية ويُخصم من رصيد الخزنة عند التسليم
                </p>
              </div>
            )}
            {handoverState === 'surplus' && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                <p className="font-bold text-amber-800 dark:text-amber-300">
                  فائض {formatMoney(handoverDiff)} — المعدود أكبر من المتوقع
                </p>
                <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                  يُسجَّل الفائض على الوردية ويُضاف لرصيد الخزنة عند التسليم
                </p>
              </div>
            )}

            {/* السبب إجباري عند وجود فرق */}
            {handoverState !== 'none' && handoverState !== 'matched' && (
              <div>
                <label className="label" htmlFor="closingNote">
                  سبب العجز/الفائض <span className="text-rose-600">*</span>
                </label>
                <input
                  id="closingNote"
                  required
                  className="input"
                  value={closingNote}
                  onChange={(e) => setClosingNote(e.target.value)}
                  placeholder={
                    handoverState === 'shortfall'
                      ? 'مثال: نقص من الدرج، باقي عميل، خطأ عدّ…'
                      : 'مثال: زيادة من باقي، بقشيش، خطأ عدّ…'
                  }
                />
              </div>
            )}

            <SubmitButton type="submit" loading={shiftBusy}>
              تسليم الوردية وتقفيلها
            </SubmitButton>
          </form>
        )}
      </Modal>

      <Modal open={showExpenseModal} onClose={() => setShowExpenseModal(false)} title="تسجيل مصروف" size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">تصنيف المصروف</label>
            <select className="input" value={expenseCategory} onChange={(e) => setExpenseCategory(e.target.value)}>
              {expenseCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">المبلغ</label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              className="input"
              value={expenseAmount}
              onChange={(e) => setExpenseAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div>
            <label className="label">السبب</label>
            <input
              className="input"
              value={expenseNote}
              onChange={(e) => setExpenseNote(e.target.value)}
              placeholder="مثال: شراء أكياس، كهرباء…"
            />
          </div>
          <SubmitButton onClick={submitExpense}>حفظ المصروف</SubmitButton>
        </div>
      </Modal>

      {/* منطقة الطباعة (تُطبع فقط) */}
      {lastSale && <Receipt sale={lastSale.sale} items={lastSale.items} sellerName={sellerName} />}
    </div>
  );
}

/** الحصول على معرف المستخدم الحالي من الجلسة */
async function currentUserId(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('يجب تسجيل الدخول');
  return session.user.id;
}
