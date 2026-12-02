'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, Notice } from '@/components/ui';
import { createPurchaseAction, saveSupplierAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { formatDate, formatMoney, roundMoney, roundWeight } from '@/lib/format';
import type { PurchaseUnit } from '@/lib/types';

interface SupplierView {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  statement: { invoice_no: string | null; amount: number; paid: number; created_at: string }[];
}

interface SupplierItem {
  product_id: string;
  product_name: string;
  unit: string;
  purchase_unit: string | null;
  last_cost: number | null;
  stock: number | null;
  avg_cost: number | null;
}

interface ProductOption {
  id: string;
  name: string;
  unit: string;
}

interface PullRow {
  product_id: string;
  quantity: string;
  unit_name: string;
  cost: string;
}

/**
 * الموردون: إضافة مورد + سحب عدة أصناف/وحدات من مورد واحد في عملية واحدة.
 * كل صنف يُسجَّل بوحدته وسعره، ويتحدث رصيده ومتوسط تكلفته لحظياً.
 */
export function SuppliersPanel({
  suppliers,
  products,
  units,
  supplierItems,
}: {
  suppliers: SupplierView[];
  products: ProductOption[];
  units: PurchaseUnit[];
  supplierItems: Record<string, SupplierItem[]>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [supOpen, setSupOpen] = useState(false);
  const [supForm, setSupForm] = useState({ id: '', name: '', phone: '', address: '', notes: '' });

  const [pullSupplier, setPullSupplier] = useState<SupplierView | null>(null);
  const [rows, setRows] = useState<PullRow[]>([]);
  const [paid, setPaid] = useState('0');
  const [pullNote, setPullNote] = useState('');

  function openPull(supplier: SupplierView) {
    setPullSupplier(supplier);
    const last = supplierItems[supplier.id] ?? [];
    setRows(
      last.length
        ? last.slice(0, 12).map((it) => ({
            product_id: it.product_id,
            quantity: '',
            unit_name: it.purchase_unit ?? '',
            cost: String(it.last_cost ?? ''),
          }))
        : [{ product_id: '', quantity: '', unit_name: '', cost: '' }]
    );
    setPaid('0');
    setPullNote('');
    setError('');
  }

  const total = roundMoney(
    rows.reduce((sum, r) => sum + (parseFloat(r.quantity) || 0) * (parseFloat(r.cost) || 0), 0)
  );

  function saveSupplier() {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        await saveSupplierAction({
          id: supForm.id || undefined,
          name: supForm.name,
          phone: supForm.phone || undefined,
          address: supForm.address || undefined,
          notes: supForm.notes || undefined,
        });
        setSupOpen(false);
        setSupForm({ id: '', name: '', phone: '', address: '', notes: '' });
        setNotice('تم حفظ المورد');
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل حفظ المورد');
      }
    });
  }

  function submitPull() {
    if (!pullSupplier) return;
    setError('');
    setNotice('');
    const items = rows
      .filter((r) => r.product_id && parseFloat(r.quantity) > 0)
      .map((r) => ({
        product_id: r.product_id,
        quantity: roundWeight(parseFloat(r.quantity)),
        unit_cost: roundMoney(parseFloat(r.cost) || 0),
        purchase_unit: r.unit_name || null,
      }));
    if (items.length === 0) {
      setError('أضف صنفاً واحداً على الأقل بكمية أكبر من صفر');
      return;
    }
    startTransition(async () => {
      try {
        await createPurchaseAction({
          supplier_id: pullSupplier.id,
          note: pullNote || null,
          paid_amount: roundMoney(parseFloat(paid) || 0),
          items,
        });
        setPullSupplier(null);
        setNotice(`تم سحب ${items.length} صنف من ${pullSupplier.name} وتحديث المخزون والتكلفة`);
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل السحب');
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Notice type="error">{error}</Notice>}
      {notice && <Notice type="success">{notice}</Notice>}

      <div className="flex items-center justify-between">
        <p className="text-[11px] text-olive-500 dark:text-olive-400">
          إضافة الموردين وأصنافهم للمالك فقط · كل سحب يُنشئ فاتورة مشتريات بأصناف متعددة
        </p>
        <button type="button" className="btn-primary !py-2 text-xs" onClick={() => setSupOpen(true)}>
          + مورد جديد
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {suppliers.map((s) => {
          const totalIn = s.statement.reduce((a, r) => a + Number(r.amount || 0), 0);
          const lastItems = supplierItems[s.id] ?? [];
          return (
            <div key={s.id} className="card flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">{s.name}</h2>
                  <p className="text-[11px] text-olive-400">{s.phone || 'بدون رقم'} · {s.address || 'بدون عنوان'}</p>
                </div>
                <button
                  type="button"
                  className="rounded-xl bg-olive-600 px-2.5 py-1.5 text-[11px] font-bold text-white"
                  onClick={() => openPull(s)}
                >
                  سحب أصناف
                </button>
              </div>

              {s.notes && <p className="text-[11px] text-olive-500 dark:text-olive-400">{s.notes}</p>}

              {lastItems.length > 0 && (
                <div className="rounded-lg bg-olive-50 p-2 text-[11px] dark:bg-olive-900/30">
                  <p className="mb-1 font-bold text-olive-600 dark:text-olive-300">آخر أصناف/وحدات من هذا المورد</p>
                  <ul className="flex flex-col gap-0.5">
                    {lastItems.slice(0, 4).map((it, i) => (
                      <li key={`${it.product_id}-${i}`} className="flex justify-between text-olive-600 dark:text-olive-300">
                        <span>{it.product_name}{it.purchase_unit ? ` · ${it.purchase_unit}` : ''}</span>
                        <span className="tabular-nums">
                          {formatMoney(it.last_cost ?? 0)} · رصيد {Number(it.stock ?? 0)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {s.statement.length === 0 ? (
                <p className="text-sm text-olive-400">لا توجد مشتريات مسجّلة لهذا المورد</p>
              ) : (
                <>
                  <ul className="flex flex-col gap-1">
                    {s.statement.slice(0, 6).map((row, i) => (
                      <li key={i} className="flex items-center justify-between rounded-lg bg-olive-50 px-2 py-1 text-xs dark:bg-olive-900/30">
                        <span className="text-olive-600 dark:text-olive-300">
                          {row.invoice_no || 'شراء'} · {formatDate(row.created_at)}
                        </span>
                        <span className="font-bold text-olive-700 dark:text-olive-200">{formatMoney(row.amount)}</span>
                        <span className="text-green-600">مدفوع {formatMoney(row.paid)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center justify-between border-t border-olive-200 pt-2 text-sm dark:border-olive-800">
                    <span className="font-bold text-olive-700 dark:text-olive-200">إجمالي المشتريات</span>
                    <span className="font-extrabold text-olive-700 dark:text-olive-200">{formatMoney(totalIn)}</span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {suppliers.length === 0 && (
        <p className="py-8 text-center text-sm text-olive-400">لا توجد موردون — أضف أول مورد بـ«+ مورد جديد»</p>
      )}

      {/* مودال المورد */}
      <Modal open={supOpen} onClose={() => setSupOpen(false)} title={supForm.id ? 'تعديل مورد' : 'مورد جديد'} size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label mb-1">اسم المورد *</label>
            <input className="input" value={supForm.name} onChange={(e) => setSupForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <label className="label mb-1">الموبايل</label>
            <input className="input" value={supForm.phone} onChange={(e) => setSupForm((f) => ({ ...f, phone: e.target.value }))} />
          </div>
          <div>
            <label className="label mb-1">العنوان</label>
            <input className="input" value={supForm.address} onChange={(e) => setSupForm((f) => ({ ...f, address: e.target.value }))} />
          </div>
          <div>
            <label className="label mb-1">ملاحظات</label>
            <input className="input" value={supForm.notes} onChange={(e) => setSupForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={saveSupplier} disabled={pending || supForm.name.trim().length < 2}>
              حفظ
            </button>
            <button type="button" className="btn-secondary" onClick={() => setSupOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>

      {/* مودال سحب متعدد الأصناف */}
      <Modal
        open={Boolean(pullSupplier)}
        onClose={() => setPullSupplier(null)}
        title={pullSupplier ? `سحب أصناف من ${pullSupplier.name}` : 'سحب أصناف'}
        size="lg"
      >
        <div className="flex flex-col gap-3">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-olive-200 p-2 dark:border-olive-800 sm:grid-cols-4">
              <select
                className="input !py-1.5 text-sm"
                value={r.product_id}
                onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, product_id: e.target.value } : x)))}
              >
                <option value="">صنف…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                step="0.001"
                className="input !py-1.5 text-sm"
                placeholder="الكمية"
                value={r.quantity}
                onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, quantity: e.target.value } : x)))}
              />
              <select
                className="input !py-1.5 text-sm"
                value={r.unit_name}
                onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, unit_name: e.target.value } : x)))}
              >
                <option value="">وحدة الشراء…</option>
                {units.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name} (×{u.ratio})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="input !py-1.5 text-sm"
                  placeholder="سعر الوحدة"
                  value={r.cost}
                  onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, cost: e.target.value } : x)))}
                />
                <button
                  type="button"
                  className="shrink-0 rounded-lg px-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                  onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="btn-secondary !py-1.5 text-xs"
              onClick={() => setRows((prev) => [...prev, { product_id: '', quantity: '', unit_name: '', cost: '' }])}
            >
              + صنف آخر
            </button>
            <div className="flex items-center gap-3">
              <div>
                <label className="label mb-1 text-[10px]">المدفوع</label>
                <input type="number" min="0" step="0.01" className="input !w-28 !py-1.5 text-sm" value={paid} onChange={(e) => setPaid(e.target.value)} />
              </div>
              <div className="text-right">
                <p className="text-[10px] text-olive-500">إجمالي السحب</p>
                <p className="text-lg font-extrabold text-olive-700 dark:text-olive-200">{formatMoney(total)}</p>
              </div>
            </div>
          </div>

          <div>
            <label className="label mb-1">ملاحظة</label>
            <input className="input" value={pullNote} onChange={(e) => setPullNote(e.target.value)} placeholder="اختياري" />
          </div>

          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={submitPull} disabled={pending}>
              {pending ? 'جاري التسجيل…' : 'تسجيل السحب'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPullSupplier(null)} disabled={pending}>
              إلغاء
            </button>
          </div>
          <p className="text-[10px] text-olive-400">
            الكمية تُضرب في مضاعف الوحدة (مثال: جوال × 25 كجم)، والتكلفة تُحوَّل لسعر الوحدة الأساسية قبل حساب متوسط التكلفة.
          </p>
        </div>
      </Modal>
    </div>
  );
}
