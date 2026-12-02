'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Modal, ProductImage } from '@/components/ui';
import { registerReturnAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import type { PosProduct, ReturnRow } from '@/lib/types';

interface Line {
  product: PosProduct;
  quantity: number;
  unit_price: number;
}

const REFUND_METHODS = [
  { id: 'cash', label: 'كاش' },
  { id: 'wallet', label: 'محفظة' },
  { id: 'instapay', label: 'إنستاباي' },
  { id: 'card', label: 'فيزا' },
  { id: 'none', label: 'بدون استرداد' },
] as const;

export function ReturnsPanel({
  initialReturns,
  products,
  canRegister,
}: {
  initialReturns: ReturnRow[];
  products: PosProduct[];
  canRegister: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // نموذج المرتجع
  const [disposition, setDisposition] = useState<'stock' | 'waste'>('stock');
  const [reason, setReason] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [refundMethod, setRefundMethod] = useState<string>('cash');
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [picked, setPicked] = useState<PosProduct | null>(null);
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');

  const filtered = useMemo(() => {
    const term = search.trim();
    if (!term) return products.slice(0, 8);
    return products
      .filter((p) => p.name.includes(term) || (p.barcode ?? '').includes(term))
      .slice(0, 8);
  }, [products, search]);

  const total = lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0);

  const stockReturns = initialReturns.filter((r) => r.disposition === 'stock');
  const wasteReturns = initialReturns.filter((r) => r.disposition === 'waste');
  const sum = (rows: ReturnRow[]) => rows.reduce((s, r) => s + Number(r.return_total || 0), 0);

  function resetForm() {
    setDisposition('stock');
    setReason('');
    setCustomerName('');
    setRefundMethod('cash');
    setSearch('');
    setLines([]);
    setPicked(null);
    setQty('');
    setPrice('');
    setError('');
  }

  function pick(p: PosProduct) {
    setPicked(p);
    setQty('');
    setPrice(String(p.price_sell));
    setSearch('');
  }

  function addLine() {
    if (!picked) return;
    const quantity = Number(qty);
    const unitPrice = Number(price);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError('اكتب كمية أكبر من صفر');
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setError('السعر غير صحيح');
      return;
    }
    setLines((prev) => [...prev, { product: picked, quantity, unit_price: unitPrice }]);
    setPicked(null);
    setQty('');
    setPrice('');
    setError('');
  }

  function submit() {
    setError('');
    setSuccess('');
    if (!reason.trim()) {
      setError('اكتب سبب المرتجع');
      return;
    }
    if (lines.length === 0) {
      setError('أضف صنفاً واحداً على الأقل');
      return;
    }
    startTransition(async () => {
      try {
        const result = await registerReturnAction({
          reason,
          disposition,
          refund_method: refundMethod,
          customer_name: customerName || null,
          items: lines.map((l) => ({
            product_id: l.product.id,
            quantity: l.quantity,
            unit_price: l.unit_price,
          })),
        });
        const no = (result as { return_no?: number } | null)?.return_no;
        setSuccess(
          disposition === 'stock'
            ? `تم تسجيل المرتجع ${no ? `#${no}` : ''} وأُضيف للمخزون`
            : `تم تسجيل المرتجع ${no ? `#${no}` : ''} كـ«هالك» (بدون زيادة المخزون)`
        );
        setOpen(false);
        resetForm();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل المرتجع');
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المرتجعات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            كل مرتجع يتسجل: يرجع للمخزون ويزيد الرصيد، أو يُسجّل هالك بدون زيادة الرصيد
          </p>
        </div>
        {canRegister && (
          <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
            + تسجيل مرتجع
          </button>
        )}
      </div>

      {error && <div className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</div>}
      {success && <div className="rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-700 dark:bg-green-900/30 dark:text-green-300">{success}</div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">عدد المرتجعات</p>
          <p className="mt-1 text-2xl font-extrabold text-olive-800 dark:text-olive-50">{initialReturns.length}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">رجعت للمخزون</p>
          <p className="mt-1 text-2xl font-extrabold text-green-700">{stockReturns.length}</p>
          <p className="text-[11px] text-olive-400">{formatMoney(sum(stockReturns))}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">هالك</p>
          <p className="mt-1 text-2xl font-extrabold text-red-600">{wasteReturns.length}</p>
          <p className="text-[11px] text-olive-400">{formatMoney(sum(wasteReturns))}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي قيمة المرتجعات</p>
          <p className="mt-1 text-2xl font-extrabold text-olive-800 dark:text-olive-50">
            {formatMoney(sum(initialReturns))}
          </p>
        </div>
      </div>

      <div className="card p-4">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">سجل المرتجعات</h2>
        {initialReturns.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد مرتجعات مسجّلة بعد</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {initialReturns.map((r) => (
              <li
                key={r.id}
                className="rounded-xl border border-olive-200 p-3 dark:border-olive-800"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-olive-800 dark:text-olive-50">
                      مرتجع #{r.return_no}
                    </span>
                    <span
                      className={
                        r.disposition === 'stock'
                          ? 'rounded-lg bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-700 dark:bg-green-900/40 dark:text-green-300'
                          : 'rounded-lg bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      }
                    >
                      {r.disposition === 'stock' ? 'رجع للمخزون' : 'هالك'}
                    </span>
                    {r.sale_invoice && (
                      <Link
                        href={`/invoices/${r.id}`}
                        className="text-[11px] text-olive-500 underline-offset-2 hover:underline"
                      >
                        فاتورة #{r.sale_invoice}
                      </Link>
                    )}
                  </div>
                  <span className="text-sm font-extrabold text-olive-700 dark:text-olive-200">
                    {formatMoney(r.return_total)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-olive-600 dark:text-olive-300">
                  {r.reason}
                  {r.customer_name ? ` · العميل: ${r.customer_name}` : ''}
                </p>
                <p className="mt-1 text-[11px] text-olive-400">
                  {formatDateTime(r.created_at)} · سجّله: {r.created_by_name}
                </p>
                {r.items.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {r.items.map((it, idx) => (
                      <span
                        key={`${r.id}-${idx}`}
                        className="rounded-lg bg-olive-50 px-2 py-1 text-[11px] text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
                      >
                        {it.name} · {it.unit === 'kg' ? formatWeight(it.quantity) : `${it.quantity} قطعة`}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="تسجيل مرتجع" size="lg">
        <div className="flex flex-col gap-4">
          {/* نوع المرتجع */}
          <div>
            <p className="label mb-1">المرتجع رايح فين؟</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDisposition('stock')}
                className={`rounded-xl border px-3 py-2 text-sm font-bold transition ${
                  disposition === 'stock'
                    ? 'border-green-500 bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300'
                    : 'border-olive-200 text-olive-600 dark:border-olive-800 dark:text-olive-300'
                }`}
              >
                ↩️ يرجع للمخزون
                <span className="mt-0.5 block text-[10px] font-normal">يزيد رصيد الصنف</span>
              </button>
              <button
                type="button"
                onClick={() => setDisposition('waste')}
                className={`rounded-xl border px-3 py-2 text-sm font-bold transition ${
                  disposition === 'waste'
                    ? 'border-red-500 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                    : 'border-olive-200 text-olive-600 dark:border-olive-800 dark:text-olive-300'
                }`}
              >
                🗑️ هالك / تالف
                <span className="mt-0.5 block text-[10px] font-normal">بدون زيادة المخزون</span>
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label mb-1">سبب المرتجع *</label>
              <input
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثال: العميل غيّر رأيه / عيب في الطرشي"
              />
            </div>
            <div>
              <label className="label mb-1">اسم العميل (اختياري)</label>
              <input
                className="input"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="عميل نقدي"
              />
            </div>
          </div>

          <div>
            <p className="label mb-1">طريقة استرداد المبلغ</p>
            <div className="flex flex-wrap gap-2">
              {REFUND_METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setRefundMethod(m.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    refundMethod === m.id
                      ? 'bg-olive-600 text-white'
                      : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* الأصناف */}
          <div className="rounded-xl border border-olive-200 p-3 dark:border-olive-800">
            <p className="label mb-2">الأصناف المرتجعة</p>

            {picked ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <ProductImage
                    src={picked.image_url}
                    name={picked.name}
                    className="h-10 w-10 rounded-lg bg-olive-50 object-cover"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-olive-800 dark:text-olive-50">{picked.name}</p>
                    <p className="text-[11px] text-olive-400">
                      {formatMoney(picked.price_sell)} / {picked.unit === 'kg' ? 'كجم' : 'قطعة'}
                    </p>
                  </div>
                </div>
                <div className="w-24">
                  <label className="label mb-1 text-[10px]">الكمية</label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className="input !py-1.5 text-sm"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="w-24">
                  <label className="label mb-1 text-[10px]">سعر الوحدة</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="input !py-1.5 text-sm"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </div>
                <button type="button" className="btn-primary !py-2 text-xs" onClick={addLine}>
                  إضافة
                </button>
                <button type="button" className="btn-ghost !py-2 text-xs" onClick={() => setPicked(null)}>
                  إلغاء
                </button>
              </div>
            ) : (
              <>
                <input
                  className="input"
                  placeholder="ابحث عن الصنف بالاسم أو الباركود…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {filtered.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => pick(p)}
                      className="rounded-xl border border-olive-200 px-2 py-1.5 text-right text-[11px] font-semibold text-olive-700 transition hover:bg-olive-50 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/30"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </>
            )}

            {lines.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1.5">
                {lines.map((l, idx) => (
                  <li
                    key={`${l.product.id}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-olive-50 px-2 py-1.5 text-xs dark:bg-olive-900/30"
                  >
                    <span className="min-w-0 truncate font-semibold text-olive-800 dark:text-olive-100">
                      {l.product.name} · {l.quantity} {l.product.unit === 'kg' ? 'كجم' : 'قطعة'}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-bold text-olive-700 dark:text-olive-200">
                        {formatMoney(l.quantity * l.unit_price)}
                      </span>
                      <button
                        type="button"
                        className="text-red-500"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="حذف الصنف"
                      >
                        ✕
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between rounded-xl bg-olive-900 p-3 text-olive-50 dark:bg-olive-950">
            <span className="text-sm">إجمالي المرتجع</span>
            <span className="text-lg font-extrabold">{formatMoney(total)}</span>
          </div>

          {error && <p className="text-sm font-semibold text-red-600">{error}</p>}

          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={submit} disabled={pending}>
              {pending ? 'جاري التسجيل…' : 'تسجيل المرتجع'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={pending}>
              إغلاق
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
