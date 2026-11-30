'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createCollectionAction, createSaleAction } from '@/lib/actions';
import { Notice, SubmitButton } from '@/components/ui';
import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import type { Collection, PaymentMethod } from '@/lib/types';

interface CustomerLite {
  id: string;
  name: string;
  balance: number;
}

interface ProductLite {
  id: string;
  name: string;
  unit: 'kg' | 'piece';
  price_sell: number;
  stock: number;
}

interface SaleLine {
  product_id: string;
  name: string;
  unit: 'kg' | 'piece';
  price: string;
  quantity: string;
  stock: number;
}

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'نقدي' },
  { value: 'wallet', label: 'محفظة إلكترونية' },
  { value: 'instapay', label: 'إنستاباي' },
  { value: 'card', label: 'بطاقة' },
  { value: 'credit', label: 'آجل' },
];

const EMPTY_LINE: SaleLine = { product_id: '', name: '', unit: 'kg', price: '', quantity: '1', stock: 0 };

/** فاتورة جديدة: استخراج (بيع منتجات بالكمية) أو تحصيل (سداد) */
export default function NewInvoicePage() {
  const [tab, setTab] = useState<'sale' | 'collect'>('sale');

  // ===== بيانات مشتركة =====
  const [customers, setCustomers] = useState<CustomerLite[]>([]);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [recent, setRecent] = useState<Collection[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  // آخر فاتورة صدرت — لعرض أزرار الطباعة فوراً
  const [lastSale, setLastSale] = useState<{ id: string; invoice_no: number | string; total: number } | null>(null);
  const [lastCollection, setLastCollection] = useState<{ id: string; collection_no: string; amount: number } | null>(
    null
  );
  // هل زر الطباعة مفعّل؟ (خاصية يتحكم فيها المالك من الإعدادات)
  const [invoicePrint, setInvoicePrint] = useState(true);

  // ===== فاتورة بيع (استخراج) =====
  const [lines, setLines] = useState<SaleLine[]>([{ ...EMPTY_LINE }]);
  const [discount, setDiscount] = useState('');
  const [paid, setPaid] = useState('');
  const [paidTouched, setPaidTouched] = useState(false);
  const [saleMethod, setSaleMethod] = useState<PaymentMethod>('cash');
  const [saleCustomerId, setSaleCustomerId] = useState('');
  const [saleCustomer, setSaleCustomer] = useState('');

  // ===== فاتورة تحصيل =====
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');

  const selectedCustomer = customers.find((c) => c.id === customerId) || null;

  const load = useCallback(async () => {
    const [{ data: rows }, { data: catalog }, { data: collections }, { data: settingRows }] = await Promise.all([
      supabase.from('customers').select('id, name, balance').eq('archived', false).order('name'),
      supabase
        .from('products')
        .select('id, name, unit, price_sell, stock')
        .eq('archived', false)
        .order('name'),
      supabase
        .from('collections')
        .select('id, collection_no, customer_name, amount, method, note, created_at')
        .order('created_at', { ascending: false })
        .limit(6),
      supabase.from('app_settings').select('key, value').eq('key', 'features'),
    ]);
    const featuresRow = (settingRows ?? [])[0] as { value?: { invoice_print?: boolean } } | undefined;
    if (featuresRow?.value && typeof featuresRow.value.invoice_print === 'boolean') {
      setInvoicePrint(featuresRow.value.invoice_print);
    }
    setCustomers((rows ?? []) as unknown as CustomerLite[]);
    setProducts((catalog ?? []) as unknown as ProductLite[]);
    setRecent((collections ?? []) as unknown as Collection[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const subtotal = useMemo(
    () => lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.price) || 0), 0),
    [lines]
  );
  const discountValue = Math.min(Number(discount) || 0, subtotal);
  const total = Math.max(subtotal - discountValue, 0);
  const paidValue = saleMethod === 'credit' ? 0 : paidTouched ? Number(paid) || 0 : total;
  const change = Math.max(paidValue - total, 0);

  const setLine = (index: number, patch: Partial<SaleLine>) => {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const pickProduct = (index: number, productId: string) => {
    const product = products.find((p) => p.id === productId);
    if (!product) {
      setLine(index, { product_id: '', name: '', price: '', stock: 0 });
      return;
    }
    setLine(index, {
      product_id: product.id,
      name: product.name,
      unit: product.unit,
      price: String(product.price_sell ?? ''),
      stock: Number(product.stock ?? 0),
    });
  };

  const submitSale = async () => {
    setError('');
    setSuccess('');
    setLastSale(null);
    const items = lines
      .filter((line) => line.product_id && Number(line.quantity) > 0)
      .map((line) => ({
        product_id: line.product_id,
        quantity: Number(line.quantity),
        unit_price: Number(line.price) || 0,
      }));
    if (items.length === 0) {
      setError('اختر صنفاً واحداً على الأقل بالكمية');
      return;
    }
    const over = lines.find((line) => line.product_id && Number(line.quantity) > line.stock);
    if (over) {
      setError(`${over.name}: الكمية المطلوبة أكبر من المخزون (${formatWeight(over.stock)})`);
      return;
    }

    setSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData?.user?.id;
      if (!userId) throw new Error('يجب تسجيل الدخول أولاً');

      const res = await createSaleAction({
        idempotency_key: `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        seller_id: userId,
        customer_id: saleCustomerId || null,
        customer_name: saleCustomerId ? null : saleCustomer.trim() || null,
        is_credit: saleMethod === 'credit',
        items,
        discount: discountValue,
        paid_amount: saleMethod === 'credit' ? 0 : paidValue,
        payments: saleMethod === 'credit' ? [] : [{ method: saleMethod, amount: paidValue }],
        payment_method: saleMethod,
        note: null,
      });

      setSuccess(
        `تم إصدار فاتورة استخراج رقم ${res?.invoice_no ?? ''} بإجمالي ${formatMoney(
          res?.total ?? total
        )}${change > 0 ? ` — الباقي للعميل ${formatMoney(change)}` : ''}`
      );
      if (res?.sale_id) {
        setLastSale({
          id: String(res.sale_id),
          invoice_no: res.invoice_no ?? '',
          total: Number(res.total ?? total),
        });
      }
      setLines([{ ...EMPTY_LINE }]);
      setDiscount('');
      setPaid('');
      setPaidTouched(false);
      setSaleCustomer('');
      setSaleCustomerId('');
      await load();
    } catch (e) {
      setError((e as Error).message || 'فشل إصدار الفاتورة');
    } finally {
      setSaving(false);
    }
  };

  const submitCollection = async () => {
    setError('');
    setSuccess('');
    setLastCollection(null);
    setSaving(true);
    try {
      const res = await createCollectionAction({
        customer_id: customerId || null,
        customer_name: customerId ? null : customerName.trim() || null,
        amount: Number(amount),
        method,
        note: note.trim() || null,
      });
      setSuccess(`تم تسجيل فاتورة التحصيل ${res.collection_no} بمبلغ ${formatMoney(Number(amount))}`);
      if (res?.id) {
        setLastCollection({
          id: String(res.id),
          collection_no: String(res.collection_no ?? ''),
          amount: Number(amount),
        });
      }
      setAmount('');
      setNote('');
      setCustomerName('');
      setCustomerId('');
      await load();
    } catch (e) {
      setError((e as Error).message || 'فشل تسجيل التحصيل');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">فاتورة جديدة</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            استخراج (بيع منتجات بالكمية) أو تحصيل (استلام مبلغ من عميل)
          </p>
        </div>
        <Link href="/cashier" className="btn-secondary !py-2 text-xs">
          شاشة الكاشير الكاملة ←
        </Link>
      </div>

      {/* اختيار نوع الفاتورة */}
      <div className="flex gap-1 rounded-xl bg-olive-100 p-1 dark:bg-olive-900/40">
        {[
          ['sale', 'فاتورة استخراج (بيع)'],
          ['collect', 'فاتورة تحصيل (سداد)'],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setTab(value as 'sale' | 'collect');
              setError('');
              setSuccess('');
            }}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-bold transition ${
              tab === value
                ? 'bg-olive-600 text-white shadow-sm'
                : 'text-olive-600 hover:bg-olive-200/60 dark:text-olive-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {lastSale && (
        <div className="card border-2 border-olive-300 p-4 dark:border-olive-700">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-olive-500 dark:text-olive-400">آخر فاتورة صدرت</p>
              <p className="text-lg font-extrabold text-olive-800 dark:text-olive-50">
                فاتورة #{lastSale.invoice_no} — {formatMoney(lastSale.total)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {invoicePrint && (
                <>
                  <Link
                    href={`/invoices/${lastSale.id}?print=1`}
                    target="_blank"
                    className="btn-primary !py-2 text-xs"
                  >
                    🖨 طباعة الفاتورة
                  </Link>
                  <Link
                    href={`/invoices/${lastSale.id}/receipt?print=1`}
                    target="_blank"
                    className="btn-ghost border border-olive-300 !py-2 text-xs dark:border-olive-700"
                  >
                    🧾 إيصال حراري
                  </Link>
                </>
              )}
              <Link href={`/invoices/${lastSale.id}`} className="btn-ghost border border-olive-200 !py-2 text-xs dark:border-olive-800">
                انتقل لصفحة طباعة الفاتورة
              </Link>
            </div>
          </div>
        </div>
      )}

      {lastCollection && (
        <div className="card border-2 border-olive-300 p-4 dark:border-olive-700">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-olive-500 dark:text-olive-400">آخر فاتورة تحصيل</p>
              <p className="text-lg font-extrabold text-olive-800 dark:text-olive-50">
                {lastCollection.collection_no} — {formatMoney(lastCollection.amount)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {invoicePrint && (
                <>
                  <Link
                    href={`/invoices/collection/${lastCollection.id}?print=1`}
                    target="_blank"
                    className="btn-primary !py-2 text-xs"
                  >
                    🖨 طباعة الفاتورة
                  </Link>
                  <Link
                    href={`/invoices/collection/${lastCollection.id}/receipt?print=1`}
                    target="_blank"
                    className="btn-ghost border border-olive-300 !py-2 text-xs dark:border-olive-700"
                  >
                    🧾 إيصال حراري
                  </Link>
                </>
              )}
              <Link
                href={`/invoices/collection/${lastCollection.id}`}
                className="btn-ghost border border-olive-200 !py-2 text-xs dark:border-olive-800"
              >
                انتقل لصفحة طباعة الفاتورة
              </Link>
            </div>
          </div>
        </div>
      )}

      {tab === 'sale' ? (
        <div className="card flex flex-col gap-3 p-5">
          <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">أصناف الفاتورة</h2>

          <div className="flex flex-col gap-2">
            {lines.map((line, index) => {
              const lineTotal = (Number(line.quantity) || 0) * (Number(line.price) || 0);
              return (
                <div key={index} className="rounded-xl border border-olive-100 p-2 dark:border-olive-900/60">
                  <div className="grid grid-cols-12 items-end gap-2">
                    <div className="col-span-12 sm:col-span-5">
                      <label className="label">المنتج</label>
                      <select
                        className="input"
                        value={line.product_id}
                        onChange={(e) => pickProduct(index, e.target.value)}
                      >
                        <option value="">— اختر منتجاً —</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {formatMoney(p.price_sell)} ({p.unit === 'kg' ? 'كجم' : 'قطعة'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <label className="label">الكمية</label>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={line.quantity}
                        onChange={(e) => setLine(index, { quantity: e.target.value })}
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <label className="label">السعر</label>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={line.price}
                        onChange={(e) => setLine(index, { price: e.target.value })}
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-3 flex items-center gap-2">
                      <div className="flex-1 rounded-lg bg-olive-50 px-2 py-1.5 text-xs font-bold text-olive-700 dark:bg-olive-900/30 dark:text-olive-200">
                        {formatMoney(lineTotal)}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary !px-2 !py-1.5 text-xs"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                        disabled={lines.length === 1}
                        aria-label="حذف الصنف"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  {line.product_id && (
                    <p className="mt-1 text-[11px] text-olive-400">
                      المتاح في المخزون: {formatWeight(line.stock)}
                      {Number(line.quantity) > line.stock && (
                        <span className="text-red-600"> — الكمية أكبر من المتاح</span>
                      )}
                    </p>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="btn-ghost self-start !px-2 !py-1 text-xs"
              onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
            >
              + إضافة منتج آخر
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="saleCustomer">
                العميل (اختياري)
              </label>
              <select
                id="saleCustomer"
                className="input"
                value={saleCustomerId}
                onChange={(e) => setSaleCustomerId(e.target.value)}
              >
                <option value="">— عميل نقدي / غير مسجّل —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {Number(c.balance) > 0 ? ` — مستحق ${formatMoney(c.balance)}` : ''}
                  </option>
                ))}
              </select>
              {!saleCustomerId && (
                <input
                  className="input mt-1"
                  value={saleCustomer}
                  onChange={(e) => setSaleCustomer(e.target.value)}
                  placeholder="اسم العميل إن أردت"
                />
              )}
            </div>
            <div>
              <label className="label" htmlFor="saleDiscount">
                خصم
              </label>
              <input
                id="saleDiscount"
                className="input"
                inputMode="decimal"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <label className="label" htmlFor="saleMethod">
                طريقة الدفع
              </label>
              <select
                id="saleMethod"
                className="input"
                value={saleMethod}
                onChange={(e) => setSaleMethod(e.target.value as PaymentMethod)}
              >
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="salePaid">
                المدفوع
              </label>
              <input
                id="salePaid"
                className="input"
                inputMode="decimal"
                value={saleMethod === 'credit' ? '0' : paidTouched ? paid : String(total || '')}
                onChange={(e) => {
                  setPaidTouched(true);
                  setPaid(e.target.value);
                }}
                disabled={saleMethod === 'credit'}
              />
            </div>
            <div>
              <label className="label">الإجمالي</label>
              <div className="input !bg-olive-50 font-extrabold text-olive-800 dark:!bg-olive-900/30 dark:text-olive-50">
                {formatMoney(total)}
              </div>
            </div>
            <div>
              <label className="label">الباقي للعميل</label>
              <div className="input !bg-olive-50 font-extrabold text-green-700 dark:!bg-olive-900/30 dark:text-green-400">
                {formatMoney(change)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-olive-200 pt-3 dark:border-olive-800">
            <span className="text-xs text-olive-500 dark:text-olive-400">
              عدد الأصناف: {lines.filter((l) => l.product_id).length}
            </span>
            <SubmitButton loading={saving} onClick={submitSale} type="button" disabled={total <= 0}>
              إصدار فاتورة الاستخراج
            </SubmitButton>
          </div>
        </div>
      ) : (
        <div className="card flex flex-col gap-3 p-5">
          <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">بيانات التحصيل</h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="collectionCustomer">
                العميل
              </label>
              <select
                id="collectionCustomer"
                className="input"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                <option value="">— بدون عميل مسجّل —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {Number(c.balance) > 0 ? ` — مستحق ${formatMoney(c.balance)}` : ''}
                  </option>
                ))}
              </select>
              {selectedCustomer && (
                <p className="mt-1 text-xs text-olive-500 dark:text-olive-400">
                  الرصيد المستحق: <span className="font-bold">{formatMoney(selectedCustomer.balance)}</span>
                </p>
              )}
            </div>
            {!customerId && (
              <div>
                <label className="label" htmlFor="collectionName">
                  اسم العميل (اختياري)
                </label>
                <input
                  id="collectionName"
                  className="input"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="اسم غير مسجّل"
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor="collectionAmount">
                المبلغ
              </label>
              <input
                id="collectionAmount"
                className="input"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <label className="label" htmlFor="collectionMethod">
                طريقة الدفع
              </label>
              <select
                id="collectionMethod"
                className="input"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              >
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="collectionNote">
              ملاحظات
            </label>
            <input
              id="collectionNote"
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: سداد جزء من حساب آجل"
            />
          </div>

          <div className="flex justify-end">
            <SubmitButton loading={saving} onClick={submitCollection} type="button" disabled={!(Number(amount) > 0)}>
              حفظ فاتورة التحصيل
            </SubmitButton>
          </div>
        </div>
      )}

      {recent.length > 0 && (
        <div className="card p-5">
          <h2 className="mb-3 text-sm font-bold text-olive-800 dark:text-olive-50">آخر فواتير التحصيل</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الرقم</th>
                  <th className="py-2 pr-3 text-right font-semibold">العميل</th>
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 text-right font-semibold">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((row) => (
                  <tr key={row.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{row.collection_no}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{row.customer_name || '—'}</td>
                    <td className="py-2 pr-3 text-olive-500">{formatDateTime(row.created_at)}</td>
                    <td className="py-2 text-right font-bold text-green-600">{formatMoney(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
