'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { saveCompositeAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Modal, Notice } from '@/components/ui';
import { formatMoney, formatWeight, roundWeight } from '@/lib/format';
import type { CompositeRow } from '@/lib/types';

interface SimpleProduct {
  id: string;
  name: string;
  unit: string;
  stock: number;
  avg_cost: number;
  is_composite: boolean;
}

/**
 * المنتجات المجمّعة (BOM): المكوّنات مستقلة في المخزون، والصنف النهائي يظهر في الكاشير بلا تفصيل.
 * في المخزن/الجرد تُخصم المكوّنات تلقائياً، ويظهر تقرير مجمّع (إتاحة كل تركيبة) وتفصيلي (كل مكوّن).
 */
export function CompositePanel({ isOwner }: { isOwner: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [composites, setComposites] = useState<CompositeRow[]>([]);
  const [products, setProducts] = useState<SimpleProduct[]>([]);

  const [open, setOpen] = useState(false);
  const [parentId, setParentId] = useState('');
  const [rows, setRows] = useState<{ component_id: string; quantity: string }[]>([{ component_id: '', quantity: '' }]);

  const load = useCallback(async () => {
    const [{ data: comp, error: compErr }, { data: prods }] = await Promise.all([
      supabase.rpc('rpc_composites'),
      supabase
        .from('products')
        .select('id, name, unit, stock, avg_cost, is_composite')
        .is('deleted_at', null)
        .eq('archived', false)
        .order('name'),
    ]);
    if (compErr) setError(compErr.message);
    setComposites(((comp ?? []) as CompositeRow[]));
    setProducts(((prods ?? []) as SimpleProduct[]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const simple = products.filter((p) => !p.is_composite);
  const aggregated = new Map<string, { name: string; unit: string; needed_per_unit: number; stock: number }>();

  for (const c of composites) {
    for (const comp of c.components) {
      const key = comp.component_id;
      const prev = aggregated.get(key);
      aggregated.set(key, {
        name: comp.name,
        unit: comp.unit,
        needed_per_unit: (prev?.needed_per_unit ?? 0) + Number(comp.quantity),
        stock: Number(comp.stock),
      });
    }
  }

  function openEditor(row?: CompositeRow) {
    if (row) {
      setParentId(row.parent_id);
      setRows(row.components.map((c) => ({ component_id: c.component_id, quantity: String(c.quantity) })));
    } else {
      setParentId('');
      setRows([{ component_id: '', quantity: '' }]);
    }
    setError('');
    setOpen(true);
  }

  function save() {
    setError('');
    setNotice('');
    const items = rows
      .filter((r) => r.component_id && Number(r.quantity) > 0)
      .map((r) => ({ component_id: r.component_id, quantity: roundWeight(Number(r.quantity)) }));
    if (!parentId || items.length === 0) {
      setError('اختر الصنف النهائي ومكوّناً واحداً على الأقل');
      return;
    }
    startTransition(async () => {
      try {
        await saveCompositeAction({ parent_id: parentId, is_composite: true, items });
        setOpen(false);
        setNotice('تم حفظ التركيبة — الكاشير يبيع الصنف النهائي ويخصم المكوّنات من المخزن');
        await load();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل حفظ التركيبة');
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Notice type="error">{error}</Notice>}
      {notice && <Notice type="success">{notice}</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">منتجات مجمّعة (تركيبات)</h2>
          <p className="text-[11px] text-olive-500 dark:text-olive-400">
            البرطمان والسمسم… مكوّنات مستقلة في المخزن · الصنف النهائي يظهر في الفاتورة فقط
          </p>
        </div>
        {isOwner && (
          <button type="button" className="btn-primary !py-2 text-xs" onClick={() => openEditor()}>
            + تركيبة جديدة
          </button>
        )}
      </div>

      {composites.length === 0 ? (
        <p className="py-6 text-center text-sm text-olive-400">لا توجد منتجات مجمّعة بعد</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {composites.map((c) => (
            <div key={c.parent_id} className="rounded-xl border border-olive-200 p-3 dark:border-olive-800">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-olive-800 dark:text-olive-50">{c.parent_name}</p>
                  <p className="text-[11px] text-olive-400">
                    سعر البيع {formatMoney(c.price_sell)} · قيمة المكوّنات {formatMoney(c.components_value)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-olive-400">متاح للبيع</p>
                  <p className={`text-sm font-extrabold ${Number(c.available) > 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                    {Number(c.available)} وحدة
                  </p>
                </div>
              </div>
              <ul className="flex flex-col gap-0.5 text-[11px]">
                {c.components.map((comp) => (
                  <li key={comp.component_id} className="flex justify-between text-olive-600 dark:text-olive-300">
                    <span>{comp.name}</span>
                    <span className="tabular-nums">
                      {formatWeight(comp.quantity)} / وحدة · رصيد {formatWeight(comp.stock)}
                    </span>
                  </li>
                ))}
              </ul>
              {isOwner && (
                <button
                  type="button"
                  className="mt-2 rounded-lg bg-olive-100 px-2 py-1 text-[11px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
                  onClick={() => openEditor(c)}
                >
                  تعديل التركيبة
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* تقرير مجمّع للمكوّنات */}
      <div className="rounded-xl bg-olive-50 p-3 dark:bg-olive-900/30">
        <p className="mb-1 text-xs font-bold text-olive-600 dark:text-olive-300">تقرير مجمّع — استهلاك المكوّنات لكل وحدة من كل التركيبات</p>
        {aggregated.size === 0 ? (
          <p className="text-[11px] text-olive-400">لا توجد مكوّنات</p>
        ) : (
          <ul className="flex flex-wrap gap-2 text-[11px] text-olive-600 dark:text-olive-300">
            {[...aggregated.entries()].map(([id, v]) => (
              <li key={id} className="rounded-lg bg-white/60 px-2 py-0.5 font-semibold dark:bg-olive-950/40">
                {v.name}: {formatWeight(v.needed_per_unit)} {v.unit} لكل وحدة · رصيد {formatWeight(v.stock)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="تركيبة منتج" size="lg">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label mb-1">الصنف النهائي *</label>
            <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">اختر الصنف…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_32px] items-center gap-2">
              <select
                className="input !py-1.5 text-sm"
                value={r.component_id}
                onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, component_id: e.target.value } : x)))}
              >
                <option value="">مكوّن…</option>
                {simple
                  .filter((p) => p.id !== parentId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · رصيد {p.stock}
                    </option>
                  ))}
              </select>
              <input
                type="number"
                min="0"
                step="0.001"
                className="input !py-1.5 text-sm"
                placeholder="لكل وحدة"
                value={r.quantity}
                onChange={(e) => setRows((prev) => prev.map((x, idx) => (idx === i ? { ...x, quantity: e.target.value } : x)))}
              />
              <button
                type="button"
                className="rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30"
                onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
              >
                ✕
              </button>
            </div>
          ))}

          <button
            type="button"
            className="btn-secondary !py-1.5 text-xs"
            onClick={() => setRows((prev) => [...prev, { component_id: '', quantity: '' }])}
          >
            + مكوّن آخر
          </button>

          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={save} disabled={pending}>
              {pending ? 'جاري الحفظ…' : 'حفظ التركيبة'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
          <p className="text-[10px] text-olive-400">
            الكمية = استهلاك المكوّن لكل وحدة من الصنف النهائي. عند البيع تُخصم المكوّنات فقط، والصنف النهائي يبقى بلا رصيد خاص.
          </p>
        </div>
      </Modal>
    </div>
  );
}
