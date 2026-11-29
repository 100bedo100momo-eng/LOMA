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
import { Receipt, paymentLabel } from '@/components/Receipt';
import { Modal, Notice, ProductImage, SubmitButton } from '@/components/ui';
import {
  formatMoney,
  formatWeight,
  roundMoney,
  roundWeight,
  weightFromAmount,
} from '@/lib/format';
import type { PosProduct, Sale, SaleItem } from '@/lib/types';

interface CartLine {
  product: PosProduct;
  quantity: number;
  amountMode: boolean;
  amount?: number;
}

interface ShiftInfo {
  id: string;
  opening_cash: number;
}

const PAYMENT_METHODS = [
  { id: 'cash', label: 'كاش' },
  { id: 'wallet', label: 'محفظة' },
  { id: 'instapay', label: 'إنستاباي' },
  { id: 'card', label: 'فيزا' },
] as const;

type PaymentMethod = (typeof PAYMENT_METHODS)[number]['id'];

export default function CashierPage() {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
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
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [processing, setProcessing] = useState(false);
  const [lastSale, setLastSale] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [shiftMode, setShiftMode] = useState<'open' | 'close'>('open');
  const [openingCash, setOpeningCash] = useState('');
  const [closingCash, setClosingCash] = useState('');
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseNote, setExpenseNote] = useState('');

  // جلب المنتجات عبر RPC (فقط سعر البيع، بدون تكلفة)
  const loadProducts = useCallback(async () => {
    const { data, error } = await supabase.rpc('rpc_pos_products');
    if (error) {
      // نُظهر سبب الخطأ الحقيقي بدل رسالة عامة حتى يسهل تشخيص المشكلة
      setError(`فشل تحميل الأصناف: ${error.message}`);
      return;
    }
    const rows = (data ?? []) as PosProduct[];
    setProducts(rows);
    setLoadedAt(new Date());
    if (rows.length === 0) {
      setError('لا توجد أصناف متاحة للبيع — اطلب من المالك إضافة منتجات أو إرجاعها للتداول');
    }
  }, []);

  const loadShift = useCallback(async () => {
    const { data } = await supabase
      .from('shifts')
      .select('id, opening_cash')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1);
    setShift(data && data.length > 0 ? (data[0] as ShiftInfo) : null);
  }, []);

  useEffect(() => {
    loadProducts();
    loadShift();
    // لو رجع الكاشير للتاب بعد إضافة/حذف منتجات من المالك، نحدّث فوراً
    const onFocus = () => {
      if (document.visibilityState === 'hidden') return;
      loadProducts();
      loadShift();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    // تحديث تلقائي حتى تظهر منتجات المالك الجديدة بدون إعادة تحميل الصفحة
    const timer = setInterval(() => {
      loadProducts();
      loadShift();
    }, 60_000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [loadProducts, loadShift]);

  // البحث الفوري
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
    );
  }, [products, search]);

  // ===== سلة المشتريات =====
  const addToCart = (product: PosProduct) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.product.id === product.id);
      if (existing) {
        return prev.map((l) =>
          l.product.id === product.id
            ? { ...l, quantity: roundWeight(l.quantity + (product.unit === 'piece' ? 1 : 0.001)) }
            : l
        );
      }
      return [...prev, { product, quantity: product.unit === 'piece' ? 1 : 0.5, amountMode: false }];
    });
  };

  const updateQty = (productId: string, qty: string) => {
    const n = parseFloat(qty);
    if (isNaN(n) || n <= 0) return;
    setCart((prev) =>
      prev.map((l) => (l.product.id === productId ? { ...l, quantity: roundWeight(n), amountMode: false } : l))
    );
  };

  const setAmountMode = (productId: string, amount: string) => {
    const n = parseFloat(amount);
    if (isNaN(n) || n <= 0) return;
    const product = products.find((p) => p.id === productId);
    if (!product || product.price_sell <= 0) return;
    setCart((prev) =>
      prev.map((l) =>
        l.product.id === productId
          ? { ...l, amountMode: true, amount: roundMoney(n), quantity: weightFromAmount(n, product.price_sell) }
          : l
      )
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((l) => l.product.id !== productId));
  };

  const clearCart = () => {
    setCart([]);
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
  const subtotal = useMemo(
    () => roundMoney(cart.reduce((sum, l) => sum + (l.amount ?? roundMoney(l.quantity * l.product.price_sell)), 0)),
    [cart]
  );

  const discount = useMemo(() => {
    if (discountType === 'none' || !discountValue) return 0;
    const v = parseFloat(discountValue);
    if (isNaN(v)) return 0;
    if (discountType === 'percent') return roundMoney(Math.min(v, 100) * subtotal / 100);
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

  const change = roundMoney(Math.max(totalPaidInput - total, 0));

  // ===== الدفع والإصدار =====
  const handlePay = async () => {
    setError('');
    setSuccess('');

    if (cart.length === 0) {
      setError('السلة فارغة');
      return;
    }

    setProcessing(true);
    try {
      const items = cart.map((l) => {
        const amount = l.amountMode ? (l.amount ?? 0) : undefined;
        return {
          product_id: l.product.id,
          quantity: l.quantity,
          unit_price: l.product.price_sell,
          amount,
          amount_mode: l.amountMode,
        };
      });

      // مفتاح فريد لكل عملية — يمنع الفاتورة المكررة عند الضغط المزدوج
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
        paid_amount: isCredit ? total : totalPaidInput,
        payments: paymentList,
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
        clearCart();
        loadProducts();
        loadShift();
      }
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ، حاول مرة أخرى');
    } finally {
      setProcessing(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // ===== الوردية =====
  const openShift = async () => {
    setError('');
    try {
      await openShiftAction({ seller_id: await currentUserId(), opening_cash: parseFloat(openingCash) || 0 });
      setShowShiftModal(false);
      setOpeningCash('');
      await loadShift();
      setSuccess('تم فتح وردية جديدة');
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل فتح الوردية');
    }
  };

  const doCloseShift = async () => {
    setError('');
    try {
      const result = await closeShiftAction({
        shift_id: shift!.id,
        seller_id: await currentUserId(),
        closing_cash: parseFloat(closingCash) || 0,
      });
      setShowShiftModal(false);
      setClosingCash('');
      setShift(null);
      setSuccess(
        `تم تقفيل الوردية — المتوقع ${formatMoney(result?.expected_cash ?? 0)}، الفرق ${formatMoney(result?.difference ?? 0)}`
      );
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل تقفيل الوردية');
    }
  };

  // ===== المصروف =====
  const submitExpense = async () => {
    setError('');
    try {
      await createExpenseAction({
        amount: parseFloat(expenseAmount),
        category: 'من درج الكاشير',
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

  const itemAmount = (l: CartLine) => (l.amountMode ? (l.amount ?? 0) : roundMoney(l.quantity * l.product.price_sell));

  return (
    <div className="flex flex-col gap-5">
      {/* شريط الوضع */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الكاشير</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">نقطة بيع — البيع بالوزن والمبلغ والقطعة</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shift ? (
            <>
              <span className="badge-green">وردية مفتوحة</span>
              <button type="button" onClick={() => setShiftMode('close')} className="btn-secondary !py-1.5 text-xs">
                تقفيل الوردية
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setShiftMode('open')} className="btn-secondary !py-1.5 text-xs">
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

      <div className="grid gap-5 lg:grid-cols-[1fr_400px]">
        {/* ===== منطقة الأصناف ===== */}
        <div className="flex flex-col gap-3">
          {/* البحث + إضافة مباشر */}
          <div className="flex gap-2">
            <input
              className="input"
              placeholder="بحث بالاسم أو الباركود…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              type="button"
              onClick={() => {
                setError('');
                loadProducts();
              }}
              className="btn-secondary shrink-0 !py-1.5 text-xs"
            >
              تحديث
            </button>
          </div>
          {loadedAt && (
            <p className="text-[11px] text-olive-400">
              عدد الأصناف: {products.length} — آخر تحديث {loadedAt.toLocaleTimeString('ar-EG')}
            </p>
          )}

          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6">
            {filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addToCart(p)}
                className="card group flex flex-col overflow-hidden p-0 text-right transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <ProductImage
                  src={p.image_url}
                  name={p.name}
                  className="aspect-square w-full bg-olive-50 object-cover"
                />
                <div className="flex flex-col gap-0.5 p-2">
                  <span className="text-xs font-bold leading-tight text-olive-800 dark:text-olive-50">
                    {p.name}
                  </span>
                  <span className="text-sm font-extrabold text-olive-600 dark:text-olive-300">
                    {formatMoney(p.price_sell)}
                    <span className="text-[10px] font-normal text-olive-400"> /{p.unit === 'kg' ? 'كجم' : 'قطعة'}</span>
                  </span>
                  <span className="text-[10px] text-olive-400">
                    المخزون: {formatWeight(p.stock)}
                  </span>
                </div>
              </button>
            ))}
          </div>
          {filtered.length === 0 && (
            <p className="py-8 text-center text-sm text-olive-400">لا توجد أصناف مطابقة للبحث</p>
          )}
        </div>

        {/* ===== منطقة السلة ===== */}
        <div className="card flex flex-col gap-3 p-4 lg:sticky lg:top-20 lg:self-start">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">السلة</h2>
            {cart.length > 0 && (
              <button type="button" onClick={clearCart} className="btn-ghost !px-2 !py-1 text-xs">
                مسح
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="rounded-xl bg-olive-50 py-8 text-center text-sm text-olive-400 dark:bg-olive-900/20">
              السلة فارغة — اختر صنفاً بالضغط عليه
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {cart.map((line) => (
                <li key={line.product.id} className="rounded-xl border border-olive-200 p-2.5 dark:border-olive-800">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <ProductImage
                        src={line.product.image_url}
                        name={line.product.name}
                        className="h-10 w-10 shrink-0 rounded-lg bg-olive-50 object-cover"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-olive-800 dark:text-olive-50">
                          {line.product.name}
                        </p>
                        <p className="text-xs text-olive-400">{formatMoney(line.product.price_sell)}/{line.product.unit === 'kg' ? 'كجم' : 'قطعة'}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => removeFromCart(line.product.id)}
                        className="rounded-lg px-1.5 py-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                        aria-label="حذف"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* إدخال الكمية أو المبلغ */}
                  <div className="mt-2 flex flex-col gap-1.5">
                    {line.amountMode ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 text-xs font-semibold text-olive-600 dark:text-olive-300">بـ</span>
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            className="input !py-1.5 text-sm"
                            value={line.amount ?? ''}
                            onChange={(e) => setAmountMode(line.product.id, e.target.value)}
                          />
                          <span className="shrink-0 text-xs text-olive-400">ج.م</span>
                        </div>
                        <p className="text-[11px] text-olive-500 dark:text-olive-400">
                          الوزن المقابل: {formatWeight(line.quantity)}
                        </p>
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          className="input !py-1.5 text-sm"
                          value={line.quantity}
                          onChange={(e) => updateQty(line.product.id, e.target.value)}
                        />
                        <span className="shrink-0 text-xs text-olive-400">
                          {line.product.unit === 'kg' ? 'كجم' : 'قطعة'}
                        </span>
                        {line.product.unit === 'kg' && (
                          <button
                            type="button"
                            onClick={() => setAmountMode(line.product.id, (line.amount ?? line.quantity * line.product.price_sell).toString())}
                            className="shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-semibold text-olive-600 hover:bg-olive-100 dark:text-olive-300 dark:hover:bg-olive-900/40"
                          >
                            بيع بالمبلغ
                          </button>
                        )}
                      </div>
                    )}
                    <p className="text-right text-sm font-bold text-olive-700 dark:text-olive-200">
                      {formatMoney(itemAmount(line))}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* الخصم */}
          {cart.length > 0 && (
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
          )}

          {/* العميل الآجل */}
          {cart.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl bg-olive-50 p-2.5 dark:bg-olive-900/20">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-olive-600 dark:text-olive-300">
                  <input
                    type="checkbox"
                    checked={isCredit}
                    onChange={(e) => setIsCredit(e.target.checked)}
                    className="h-4 w-4 accent-olive-600"
                  />
                  بيع آجل
                </label>
              </div>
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
          )}

          {/* المدفوعات */}
          {cart.length > 0 && (
            <div className="rounded-xl bg-olive-50 p-2.5 dark:bg-olive-900/20">
              <p className="mb-1.5 text-xs font-semibold text-olive-600 dark:text-olive-300">طريقة الدفع</p>
              <div className="grid grid-cols-2 gap-1.5">
                {PAYMENT_METHODS.map((m) => (
                  <div key={m.id} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedMethod(m.id)}
                      className={`shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-semibold ${
                        selectedMethod === m.id && !isCredit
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
                      onChange={(e) =>
                        setPayments((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <span className="shrink-0 text-xs font-semibold text-olive-600 dark:text-olive-300">
                  المجموع المدفوع:
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="input !py-1.5 text-sm"
                  placeholder="اتركه ليحسب من المدفوعات"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                />
              </div>
            </div>
          )}

          {/* الإجمالي */}
          {cart.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl bg-olive-900 p-3 text-olive-50 dark:bg-olive-950">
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
                    <span>{formatMoney(totalPaidInput)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-amber-300">
                    <span>الباقي</span>
                    <span>{formatMoney(change)}</span>
                  </div>
                </>
              )}
              <SubmitButton onClick={handlePay} loading={processing} className="mt-1 w-full !bg-white !text-olive-800">
                دفع — إصدار الإيصال
              </SubmitButton>
            </div>
          )}
        </div>
      </div>

      {/* ===== إيصال آخر عملية ===== */}
      {lastSale && (
        <div className="card flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">
              فاتورة رقم {lastSale.sale.invoice_no}
            </h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setLastSale(null)} className="btn-ghost !py-1.5 text-xs">
                إغلاق
              </button>
              <button type="button" onClick={handlePrint} className="btn-secondary !py-1.5 text-xs">
                طباعة الإيصال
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
                      {formatWeight(item.quantity)}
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
      <Modal open={showShiftModal} onClose={() => setShowShiftModal(false)} title={shiftMode === 'open' ? 'فتح وردية' : 'تقفيل الوردية'} size="sm">
        {shiftMode === 'open' ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-olive-500 dark:text-olive-400">
              ادي قيمة النقدية الموجودة في الدرج وقت فتح الوردية
            </p>
            <div>
              <label className="label">النقدية المعدود وقت الفتح</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <SubmitButton onClick={openShift} loading={false}>
              فتح الوردية
            </SubmitButton>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-olive-500 dark:text-olive-400">
              ادي قيمة النقدية المعدود وقت التقفيل، ويعرض النظام المتوقع والفرق
            </p>
            <div>
              <label className="label">النقدية المعدود وقت التقفيل</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className="input"
                value={closingCash}
                onChange={(e) => setClosingCash(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <SubmitButton onClick={doCloseShift}>تقفيل الوردية</SubmitButton>
          </div>
        )}
      </Modal>

      <Modal open={showExpenseModal} onClose={() => setShowExpenseModal(false)} title="تسجيل مصروف" size="sm">
        <div className="flex flex-col gap-3">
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
      {lastSale && (
        <Receipt sale={lastSale.sale} items={lastSale.items} sellerName="البائع" />
      )}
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
