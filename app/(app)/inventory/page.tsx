'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import {
  adjustStockAction,
  countStockAction,
  createBatchAction,
} from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Modal, Notice, ProductImage, SubmitButton } from '@/components/ui';
import { CompositePanel } from '@/components/CompositePanel';
import { useAuth } from '@/components/AuthProvider';
import { formatDate, formatDateTime, formatMoney, formatWeight, roundMoney, roundWeight } from '@/lib/format';
import type { Batch, InventoryStatusRow, StockMovement } from '@/lib/types';

const STATUS_LABEL: Record<string, string> = {
  green: 'متوفر',
  yellow: 'قرب يخلص',
  red: 'هيخلص مع التشغيلة الجاية',
};

const STATUS_BADGE: Record<string, string> = {
  green: 'badge-green',
  yellow: 'badge-yellow',
  red: 'badge-red',
};

const STATUS_DOT: Record<string, string> = {
  green: 'bg-green-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
};

export default function InventoryPage() {
  const { profile } = useAuth();
  /** الجرد وإدارة التركيبات للمالك فقط (0015) */
  const isOwner = profile?.role === 'owner';
  const [statuses, setStatuses] = useState<InventoryStatusRow[]>([]);
  const [loading, setLoading] = useState(true);
  // أخطاء كل مصدر منفصلة: الفشل لا يُعرض كأنه "مفيش بيانات"
  const [stError, setStError] = useState('');
  const [mvError, setMvError] = useState('');
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [filter, setFilter] = useState<'all' | 'green' | 'yellow' | 'red'>('all');

  const [wasteModal, setWasteModal] = useState<InventoryStatusRow | null>(null);
  const [wasteQty, setWasteQty] = useState('');
  const [wasteNote, setWasteNote] = useState('');

  const [countModal, setCountModal] = useState<InventoryStatusRow | null>(null);
  const [countQty, setCountQty] = useState('');
  const [countNote, setCountNote] = useState('');

  const [batchModal, setBatchModal] = useState(false);
  const [batchProduct, setBatchProduct] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [batchQty, setBatchQty] = useState('');
  const [batchExpiry, setBatchExpiry] = useState('');
  const [batchCost, setBatchCost] = useState('');
  const [batchNote, setBatchNote] = useState('');

  const load = useCallback(async () => {
    const [st, mv, bt] = await Promise.all([
      supabase.rpc('rpc_inventory_status'),
      supabase
        .from('stock_movements')
        .select('id, product_id, type, quantity, unit, reference, note, created_at')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('batches')
        .select('id, product_id, batch_no, produced_at, expires_at, quantity, note, created_at')
        .order('created_at', { ascending: false })
        .limit(10),
    ]);
    const stMsg = st.error?.message ?? '';
    const mvMsg = mv.error?.message ?? '';
    setStError(stMsg);
    setMvError(mvMsg);
    if (stMsg || mvMsg || bt.error) setError(stMsg || mvMsg || bt.error?.message || '');
    setStatuses(st.error ? [] : ((st.data ?? []) as unknown as InventoryStatusRow[]));
    setMovements(mv.error ? [] : ((mv.data ?? []) as unknown as StockMovement[]));
    setBatches(bt.error ? [] : ((bt.data ?? []) as unknown as Batch[]));
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = statuses.filter((s) => filter === 'all' || s.status === filter);

  const submitWaste = async () => {
    setError('');
    try {
      await adjustStockAction({
        product_id: wasteModal!.product_id,
        actor_id: await currentUserId(),
        quantity: -roundWeight(parseFloat(wasteQty)),
        type: 'waste',
        note: wasteNote,
      });
      setWasteModal(null);
      setWasteQty('');
      setWasteNote('');
      setSuccess('تم تسجيل الهالك');
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل تسجيل الهالك');
    }
  };

  const submitCount = async () => {
    setError('');
    try {
      const result = await countStockAction({
        product_id: countModal!.product_id,
        actor_id: await currentUserId(),
        actual_qty: roundWeight(parseFloat(countQty)),
        note: countNote || 'جرد',
      });
      setCountModal(null);
      setCountQty('');
      setCountNote('');
      setSuccess(
        `تم الجرد — الفرق: ${formatWeight(result?.difference ?? 0)}`
      );
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل الجرد');
    }
  };

  const submitBatch = async () => {
    setError('');
    try {
      await createBatchAction({
        product_id: batchProduct,
        storekeeper_id: await currentUserId(),
        batch_no: batchNo,
        quantity: roundWeight(parseFloat(batchQty)),
        expires_at: batchExpiry || null,
        cost: roundMoney(parseFloat(batchCost) || 0),
        note: batchNote || null,
      });
      setBatchModal(false);
      setBatchProduct('');
      setBatchNo('');
      setBatchQty('');
      setBatchExpiry('');
      setBatchCost('');
      setBatchNote('');
      setSuccess('تم تسجيل التشغيلة — تم خصم المكونات وإضافة المنتج في حركة واحدة');
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل تسجيل التشغيلة');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المخزون</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            حالة كل صنف: أخضر متوفر · أصفر قرب يخلص · أحمر هيخلص مع التشغيلة الجاية
          </p>
        </div>
        <button type="button" onClick={() => setBatchModal(true)} className="btn-primary">
          + تشغيلة إنتاج جديدة
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {/* فلترة الحالة */}
      <div className="flex flex-wrap gap-2">
        {(['all', 'green', 'yellow', 'red'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
              filter === f
                ? 'bg-olive-600 text-white'
                : 'bg-olive-100 text-olive-600 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-300'
            }`}
          >
            {f === 'all' ? 'الكل' : STATUS_LABEL[f]}
          </button>
        ))}
      </div>

      {/* بطاقات الأصناف */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {loading &&
          Array.from({ length: 6 }).map((_, i) => (
            <div key={`sk-${i}`} className="card p-3" aria-hidden="true">
              <div className="inv-skel h-4 w-3/4 rounded" />
              <div className="inv-skel mt-3 h-3 w-1/2 rounded" />
            </div>
          ))}
        {!loading && stError && (
          <div className="col-span-full">
            <Notice type="error">تعذر تحميل أرصدة المخزون: {stError}</Notice>
          </div>
        )}
        {!loading && !stError && filtered.map((s) => (
          <div key={s.product_id} className="card overflow-hidden inv-fade">
            <div className="flex items-start gap-3 p-3">
              <ProductImage
                src={s.image_url}
                name={s.name}
                className="h-14 w-14 shrink-0 rounded-xl bg-olive-50 object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <p className="truncate text-sm font-bold text-olive-800 dark:text-olive-50">{s.name}</p>
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[s.status]}`} />
                </div>
                <span className={STATUS_BADGE[s.status]}>{STATUS_LABEL[s.status]}</span>
                <p className="mt-1.5 text-xs text-olive-500 dark:text-olive-400">
                  الرصيد: <span className="font-bold text-olive-700 dark:text-olive-200">{formatWeight(s.stock)}</span>
                  <br />
                  حد الطلب: {formatWeight(s.min_order)}
                  <br />
                  متوسط البيع اليومي: {formatWeight(s.daily_avg)}
                </p>
              </div>
            </div>
            <div className="flex border-t border-olive-100 bg-olive-50/60 p-2 dark:border-olive-900/50 dark:bg-olive-900/20">
              <button
                type="button"
                onClick={() => {
                  setWasteModal(s);
                }}
                className="btn-secondary w-full !py-1.5 text-xs"
              >
                تسجيل هالك
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    setCountModal(s);
                    setCountQty(String(s.stock));
                  }}
                  className="btn-secondary w-full !py-1.5 text-xs"
                >
                  جرد
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {!loading && !stError && filtered.length === 0 && (
        <p className="py-8 text-center text-sm text-olive-400">لا توجد أصناف بهذا التصفية</p>
      )}

      <div className="card p-5">
        <CompositePanel isOwner={isOwner} />
      </div>

      {/* حركات المخزون الأخيرة */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
          حركات المخزون الأخيرة
        </h2>
        {loading ? (
          <div className="space-y-2" aria-hidden="true">
            <div className="inv-skel h-3 w-full rounded" />
            <div className="inv-skel h-3 w-2/3 rounded" />
          </div>
        ) : mvError ? (
          <Notice type="error">تعذر تحميل حركات المخزون: {mvError}</Notice>
        ) : movements.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد حركات مخزون</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الصنف</th>
                  <th className="py-2 pr-3 text-right font-semibold">النوع</th>
                  <th className="py-2 pr-3 text-right font-semibold">الكمية</th>
                  <th className="py-2 pr-3 text-right font-semibold">المصدر</th>
                  <th className="py-2 text-right font-semibold">الوقت</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{m.reference || '—'}</td>
                    <td className="py-2 pr-3">
                      <span className="badge bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300">
                        {movementLabel(m.type)}
                      </span>
                    </td>
                    <td className={`py-2 pr-3 font-bold ${m.quantity < 0 ? 'text-red-600' : 'text-green-600'}`}>
                      {m.quantity > 0 ? '+' : ''}
                      {formatWeight(m.quantity)}
                    </td>
                    <td className="py-2 pr-3 text-olive-500">{m.note || '—'}</td>
                    <td className="py-2 text-right text-olive-500">{formatDateTime(m.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* التشغيلات الأخيرة */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">التشغيلات الأخيرة</h2>
        {batches.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد تشغيلات إنتاج</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {batches.map((b) => (
              <li key={b.id} className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">
                  {b.batch_no} — {formatWeight(b.quantity)}
                </span>
                <span className="text-xs text-olive-500 dark:text-olive-400">
                  {formatDate(b.produced_at)}
                  {b.expires_at && ` · ينتهي ${formatDate(b.expires_at)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* نوافذ الهالك والجرد والتشغيلة */}
      <Modal open={!!wasteModal} onClose={() => setWasteModal(null)} title={`تسجيل هالك — ${wasteModal?.name ?? ''}`} size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">الكمية التالفة</label>
            <input type="number" min="0" step="0.001" className="input" value={wasteQty} onChange={(e) => setWasteQty(e.target.value)} placeholder="0.000" />
          </div>
          <div>
            <label className="label">السبب</label>
            <input className="input" value={wasteNote} onChange={(e) => setWasteNote(e.target.value)} placeholder="مثال: عفن، تكسير جرار…" />
          </div>
          <SubmitButton onClick={submitWaste}>حفظ</SubmitButton>
        </div>
      </Modal>

      <Modal open={!!countModal} onClose={() => setCountModal(null)} title={`جرد — ${countModal?.name ?? ''}`} size="sm">
        <div className="flex flex-col gap-3">
          <p className="text-xs text-olive-500 dark:text-olive-400">
            الرصيد الحالي: {formatWeight(countModal?.stock ?? 0)} — أدخل العدد الفعلي
          </p>
          <div>
            <label className="label">العدد الفعلي</label>
            <input type="number" min="0" step="0.001" className="input" value={countQty} onChange={(e) => setCountQty(e.target.value)} placeholder="0.000" />
          </div>
          <div>
            <label className="label">ملاحظة (سبب الفرق)</label>
            <input className="input" value={countNote} onChange={(e) => setCountNote(e.target.value)} placeholder="اختياري" />
          </div>
          <SubmitButton onClick={submitCount}>تسوية الجرد</SubmitButton>
        </div>
      </Modal>

      <Modal open={batchModal} onClose={() => setBatchModal(false)} title="تشغيلة إنتاج جديدة" size="md">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">المنتج النهائي</label>
            <select className="input" value={batchProduct} onChange={(e) => setBatchProduct(e.target.value)}>
              <option value="">اختر الصنف…</option>
              {statuses.map((s) => (
                <option key={s.product_id} value={s.product_id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-olive-400">ستُخصم المكونات من الوصفات وتضاف الكمية للمخزون في حركة واحدة</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">رقم التشغيلة</label>
              <input className="input" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} placeholder="مثال: ب-٠٠١" />
            </div>
            <div>
              <label className="label">الكمية المنتجة (كجم)</label>
              <input type="number" min="0" step="0.001" className="input" value={batchQty} onChange={(e) => setBatchQty(e.target.value)} placeholder="0.000" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">تاريخ الصلاحية</label>
              <input type="date" className="input" value={batchExpiry} onChange={(e) => setBatchExpiry(e.target.value)} />
            </div>
            <div>
              <label className="label">تكلفة التشغيلة</label>
              <input type="number" min="0" step="0.01" className="input" value={batchCost} onChange={(e) => setBatchCost(e.target.value)} placeholder="0.00" />
            </div>
          </div>
          <div>
            <label className="label">ملاحظة</label>
            <input className="input" value={batchNote} onChange={(e) => setBatchNote(e.target.value)} placeholder="اختياري" />
          </div>
          <SubmitButton onClick={submitBatch}>تسجيل التشغيلة</SubmitButton>
        </div>
      </Modal>
    </div>
  );
}

function movementLabel(type: string): string {
  const map: Record<string, string> = {
    sale: 'بيع',
    return: 'مرتجع',
    purchase: 'شراء',
    production: 'إنتاج',
    adjustment: 'تسوية',
    waste: 'هالك',
    count: 'جرد',
  };
  return map[type] || type;
}

async function currentUserId(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('يجب تسجيل الدخول');
  return session.user.id;
}
