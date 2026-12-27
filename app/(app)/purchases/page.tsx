'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createPurchaseAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Modal, Notice, SubmitButton } from '@/components/ui';
import { formatMoney, formatWeight, roundMoney, roundWeight } from '@/lib/format';
import type { PurchaseUnit, Product, Supplier } from '@/lib/types';

/** إضافة شراء — يضيف المخزون ويحسب متوسط التكلفة المتحرك */
export default function PurchasesPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [units, setUnits] = useState<PurchaseUnit[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [open, setOpen] = useState(false);

  // نموذج الشراء
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [items, setItems] = useState<{ product_id: string; quantity: string; unit_id: string; cost: string }[]>([]);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [p, u, s] = await Promise.all([
      supabase.from('products').select('id, name, unit').is('deleted_at', null).eq('archived', false).order('name'),
      supabase.from('purchase_units').select('id, name, ratio'),
      supabase.from('suppliers').select('id, name, phone').is('deleted_at', null).eq('archived', false).order('name'),
    ]);
    const failed = p.error ?? u.error ?? s.error;
    if (failed) {
      setError(`تعذر تحميل بيانات الشراء: ${failed.message}`);
      return;
    }
    setProducts((p.data ?? []) as Product[]);
    setUnits((u.data ?? []) as PurchaseUnit[]);
    setSuppliers((s.data ?? []) as Supplier[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setSupplierId('');
    setInvoiceNo('');
    setItems([]);
    setNote('');
  };

  const addItem = () =>
    setItems((prev) => [...prev, { product_id: '', quantity: '', unit_id: '', cost: '' }]);

  const updateItem = (i: number, field: keyof (typeof items)[number], value: string) =>
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, [field]: value } : it)));

  const removeItem = (i: number) => setItems((prev) => prev.filter((_, idx) => idx !== i));

  const totalCost = roundMoney(
    items.reduce((sum, it) => sum + (parseFloat(it.quantity) || 0) * (parseFloat(it.cost) || 0), 0)
  );

  const submit = async () => {
    setError('');
    try {
      await createPurchaseAction({
        supplier_id: supplierId || null,
        invoice_no: invoiceNo || null,
        note: note || null,
        actor_id: await currentUserId(),
        items: items
          .filter((it) => it.product_id && parseFloat(it.quantity) > 0)
          .map((it) => {
            const unit = units.find((u) => u.id === it.unit_id);
            return {
              product_id: it.product_id,
              quantity: roundWeight(parseFloat(it.quantity)),
              unit_cost: roundMoney(parseFloat(it.cost) || 0),
              purchase_unit: unit?.name ?? null,
            };
          }),
      });
      setSuccess('تم تسجيل الشراء — تمت إضافة المخزون وإعادة حساب متوسط التكلفة');
      resetForm();
      setOpen(false);
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المشتريات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            إضافة مخزون مع متوسط تكلفة متحرك — المالك فقط
          </p>
        </div>
        <button type="button" onClick={() => setOpen(true)} className="btn-primary">
          + شراء جديد
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {/* قائمة الموردين */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">الموردون</h2>
        {suppliers.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد موردون</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {suppliers.map((s) => (
              <div key={s.id} className="rounded-xl bg-olive-50 p-3 dark:bg-olive-900/30">
                <p className="font-bold text-olive-800 dark:text-olive-50">{s.name}</p>
                <p className="text-xs text-olive-500 dark:text-olive-400">{s.phone}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* نموذج الشراء */}
      <Modal open={open} onClose={() => setOpen(false)} title="شراء جديد" size="lg">
        <div className="flex flex-col gap-3">
          {error && <Notice type="error">{error}</Notice>}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">المورد</label>
              <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">— بدون مورد —</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">رقم فاتورة الشراء</label>
              <input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="اختياري" />
            </div>
          </div>

          {items.map((it, i) => (
            <div key={i} className="rounded-xl border border-olive-200 p-2.5 dark:border-olive-800">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <select className="input !py-1.5 text-sm" value={it.product_id} onChange={(e) => updateItem(i, 'product_id', e.target.value)}>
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
                  value={it.quantity}
                  onChange={(e) => updateItem(i, 'quantity', e.target.value)}
                />
                <select
                  className="input !py-1.5 text-sm"
                  value={it.unit_id}
                  onChange={(e) => updateItem(i, 'unit_id', e.target.value)}
                >
                  <option value="">وحدة…</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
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
                    placeholder="التكلفة/كجم"
                    value={it.cost}
                    onChange={(e) => updateItem(i, 'cost', e.target.value)}
                  />
                  <button type="button" onClick={() => removeItem(i)} className="shrink-0 rounded-lg px-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30">
                    ✕
                  </button>
                </div>
              </div>
            </div>
          ))}

          <div className="flex items-center justify-between">
            <button type="button" onClick={addItem} className="btn-secondary !py-1.5 text-xs">
              + إضافة صنف
            </button>
            <div className="text-right">
              <p className="text-xs text-olive-500">إجمالي التكلفة</p>
              <p className="text-lg font-extrabold text-olive-700 dark:text-olive-200">{formatMoney(totalCost)}</p>
            </div>
          </div>

          <div>
            <label className="label">ملاحظة</label>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختياري" />
          </div>

          <SubmitButton onClick={submit}>تسجيل الشراء</SubmitButton>
        </div>
      </Modal>

      <p className="text-xs text-olive-400">
        💡 بعد كل شراء، تُحسَّن تكلفة المنتج إلى متوسط تكلفة متحرك بناءً على التكلفة الجديدة،
        وتُضاف الكمية (بعد تحويل الوحدات مثل «جوال = ٢٥ كجم») إلى المخزون.
      </p>
    </div>
  );
}

async function currentUserId(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('يجب تسجيل الدخول');
  return session.user.id;
}
