'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import {
  archiveProductAction,
  deleteProductAction,
  createProductAction,
  updateProductAction,
  saveQuickPicksAction,
} from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Modal, Notice, ProductImage, SubmitButton } from '@/components/ui';
import { formatMoney, formatWeight, roundMoney, roundWeight } from '@/lib/format';
import type { Product, PurchaseUnit } from '@/lib/types';

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [units, setUnits] = useState<PurchaseUnit[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  /** الصنف المفتوح لضبط اختياراته السريعة في الكاشير (0027) */
  const [picking, setPicking] = useState<Product | null>(null);
  const [quickValues, setQuickValues] = useState<{ qty: string; label: string }[]>([]);
  const [quickBusy, setQuickBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, u] = await Promise.all([
      supabase
        .from('products')
        .select('id, name, description, unit, price_sell, price_wholesale, price_cost, stock, min_order, image_url, image_alt, archived, archived_at, quick_picks, quick_labels')
        .is('deleted_at', null)
        .order('name', { ascending: true }),
      supabase.from('purchase_units').select('id, name, ratio'),
    ]);
    if (p.error) setError(p.error.message);
    setProducts((p.data ?? []) as unknown as Product[]);
    setUnits((u.data ?? []) as unknown as PurchaseUnit[]);
  }, []);

  useEffect(() => {
    load();
    // فتح نافذة «منتج جديد» عند الوصول من زر الإجراءات السريعة
    if (typeof window !== 'undefined' && window.location.search.includes('new=1')) {
      setCreating(true);
    }
  }, [load]);

  const remove = async (p: Product) => {
    if (
      !window.confirm(
        `حذف المنتج «${p.name}» نهائياً؟\n\nهيختفي من الكاشير والمخزون والمنتجات، لكنه يفضل محفوظاً في الفواتير القديمة.`
      )
    ) {
      return;
    }
    setError('');
    try {
      await deleteProductAction(p.id);
      setSuccess(`تم حذف ${p.name}`);
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل حذف المنتج');
    }
  };

  const archive = async (p: Product) => {
    setError('');
    try {
      await archiveProductAction(p.id);
      setSuccess(`تم أرشفة ${p.name}`);
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل الأرشفة');
    }
  };

  /** يفتح نافذة ضبط الاختيار السريع بقيم الصنف الحالية (أو الافتراضي) */
  const openQuick = (p: Product) => {
    const qty = (p.quick_picks ?? []).map((q) => String(q));
    const labels = (p.quick_labels ?? []).map((l) => l ?? '');
    const base = qty.length
      ? qty.map((q, i) => ({ qty: q, label: labels[i] ?? '' }))
      : p.unit === 'piece'
        ? [{ qty: '1', label: 'عبوة' }, { qty: '2', label: 'عبوتين' }, { qty: '3', label: '' }, { qty: '6', label: '' }]
        : [{ qty: '0.5', label: 'نص كيلو' }, { qty: '1', label: 'كيلو' }, { qty: '2', label: '' }, { qty: '5', label: '' }];
    setQuickValues(base);
    setPicking(p);
    setError('');
  };

  const saveQuick = async () => {
    if (!picking) return;
    const rows = quickValues.filter((r) => r.qty.trim() !== '' && Number(r.qty) > 0);
    setQuickBusy(true);
    setError('');
    try {
      await saveQuickPicksAction({
        product_id: picking.id,
        quick_picks: rows.map((r) => Number(r.qty)),
        quick_labels: rows.map((r) => r.label.trim()),
      });
      setSuccess(
        rows.length
          ? `تم ضبط ${rows.length} اختيار سريع لـ«${picking.name}»`
          : `تم رجوع «${picking.name}» للاختيارات الافتراضية`
      );
      setPicking(null);
      await load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل حفظ الاختيار السريع');
    } finally {
      setQuickBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المنتجات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            إدارة أسعار القطاعي والجملة والتكلفة والوحدة والتنبيه (شامل الصور)
          </p>
        </div>
        <button type="button" onClick={() => setCreating(true)} className="btn-primary">
          + منتج جديد
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {/* مقاطع الشراء */}
      <div className="card p-5">
        <h2 className="mb-2 text-sm font-bold text-olive-800 dark:text-olive-50">وحدات الشراء (تحويلات)</h2>
        <div className="flex flex-wrap gap-2">
          {units.map((u) => (
            <span
              key={u.id}
              className="rounded-xl bg-olive-100 px-3 py-1.5 text-sm font-semibold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
            >
              {u.name} = ×{u.ratio}
            </span>
          ))}
        </div>
      </div>

      {/* بطاقات المنتجات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {products.map((p) => (
          <div key={p.id} className={`card overflow-hidden ${p.archived ? 'opacity-60' : ''}`}>
            <div className="flex flex-col">
              <ProductImage
                src={p.image_url}
                name={p.name}
                alt={(p as unknown as { image_alt?: string | null }).image_alt || p.name}
                className="aspect-square w-full bg-olive-50 object-cover"
              />
              <div className="flex flex-col gap-1.5 p-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-olive-800 dark:text-olive-50">{p.name}</h3>
                  {p.archived && <span className="badge-red text-[10px]">مؤرشف</span>}
                </div>
                <p className="text-xs text-olive-500 dark:text-olive-400">{p.unit === 'kg' ? 'بالكجم' : 'بالقطعة'}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="rounded-lg bg-olive-50 p-1.5 dark:bg-olive-900/20">
                    <p className="text-[10px] text-olive-400">قطاعي</p>
                    <p className="text-sm font-bold text-olive-700 dark:text-olive-200">
                      {formatMoney(p.price_sell)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-olive-50 p-1.5 dark:bg-olive-900/20">
                    <p className="text-[10px] text-olive-400">جملة</p>
                    <p className="text-sm font-bold text-olive-700 dark:text-olive-200">
                      {p.price_wholesale != null ? formatMoney(p.price_wholesale) : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-olive-50 p-1.5 dark:bg-olive-900/20">
                    <p className="text-[10px] text-olive-400">التكلفة</p>
                    <p className="text-sm font-bold text-olive-600 dark:text-olive-300">
                      {formatMoney(p.price_cost)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-1 text-xs text-olive-500 dark:text-olive-400">
                  <span>
                    المخزون: <span className="font-bold">{formatWeight(p.stock)}</span>
                  </span>
                  <span>
                    حد الطلب: <span className="font-bold">{formatWeight(p.min_order)}</span>
                  </span>
                </div>
                <div className="mt-1 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditing(p)}
                    className="btn-secondary w-full !py-1.5 text-xs"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={() => openQuick(p)}
                    title="اختيار سريع في الكاشير — يظهر بمجرد مرور الماوس"
                    className="w-full rounded-xl border border-olive-200 bg-white !py-1.5 text-xs font-bold text-olive-700 transition hover:bg-olive-50 dark:border-olive-800 dark:bg-olive-950/40 dark:text-olive-200"
                  >
                    ⚡ سريع
                  </button>
                  <button
                    type="button"
                    onClick={() => archive(p)}
                    className="btn-danger w-full !py-1.5 text-xs"
                    disabled={p.archived}
                  >
                    {p.archived ? 'مؤرشف' : 'أرشفة'}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(p)}
                    className="w-full rounded-xl border border-red-200 bg-red-50 !py-1.5 text-xs font-bold text-red-700 transition hover:bg-red-100 dark:border-red-900/60 dark:bg-red-900/30 dark:text-red-300"
                  >
                    🗑 حذف
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {products.length === 0 && (
        <p className="py-8 text-center text-sm text-olive-400">لا توجد منتجات — أضف أول منتج</p>
      )}

      {(editing || creating) && (
        <ProductForm
          product={editing}
          units={units}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={() => {
            setEditing(null);
            setCreating(false);
            load();
          }}
        />
      )}

      {/* ===== الاختيار السريع للكاشير (0027) ===== */}
      <Modal
        open={Boolean(picking)}
        onClose={() => setPicking(null)}
        title={picking ? `الاختيار السريع — ${picking.name}` : 'الاختيار السريع'}
      >
        <div className="flex flex-col gap-3">
          <p className="rounded-xl bg-olive-50 p-2.5 text-[11px] leading-relaxed text-olive-600 dark:bg-olive-900/30 dark:text-olive-300">
            دي الكميات اللي هتظهر كأزرار جاهزة أول ما الماوس ييجي على الصنف في الكاشير — ضغطة واحدة تضيفه
            للفاتورة. سيبها فاضية كلها لترجع للافتراضي ({picking?.unit === 'piece' ? '١ / ٢ / ٣ / ٦ قطع' : 'نص / ١ / ٢ / ٥ كيلو'}).
            {' '}الكمية بوحدة الصنف: {picking?.unit === 'piece' ? 'قطعة' : 'كيلو'}.
          </p>

          {quickValues.map((row, i) => (
            <div key={i} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-4">
                <label className="label text-[11px]">{picking?.unit === 'piece' ? 'عدد القطع' : 'الكيلو'}</label>
                <input
                  className="input tabular-nums"
                  dir="ltr"
                  inputMode="decimal"
                  value={row.qty}
                  onChange={(e) =>
                    setQuickValues((prev) => prev.map((r, idx) => (idx === i ? { ...r, qty: e.target.value } : r)))
                  }
                  placeholder="0"
                />
              </div>
              <div className="col-span-7">
                <label className="label text-[11px]">التسمية على الزرار (اختياري)</label>
                <input
                  className="input"
                  value={row.label}
                  onChange={(e) =>
                    setQuickValues((prev) => prev.map((r, idx) => (idx === i ? { ...r, label: e.target.value } : r)))
                  }
                  placeholder="مثال: عبوة / ٢ كيلو"
                />
              </div>
              <div className="col-span-1">
                <button
                  type="button"
                  className="w-full rounded-lg bg-red-50 py-2 text-[11px] font-bold text-red-600 dark:bg-red-900/30 dark:text-red-300"
                  onClick={() => setQuickValues((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={quickValues.length <= 1}
                  title="حذف الاختيار"
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 text-xs"
              onClick={() => setQuickValues((prev) => [...prev, { qty: '', label: '' }].slice(0, 6))}
              disabled={quickValues.length >= 6}
            >
              + اختيار آخر (٦ كحد أقصى)
            </button>
            {picking && (picking.quick_picks?.length ?? 0) > 0 && (
              <button
                type="button"
                className="text-[11px] font-bold text-red-500 hover:underline"
                onClick={() => setQuickValues([{ qty: '', label: '' }])}
              >
                رجوع للافتراضي
              </button>
            )}
          </div>

          {error && <Notice type="error">{error}</Notice>}

          <div className="flex justify-end gap-2 border-t border-olive-200 pt-3 dark:border-olive-800">
            <button type="button" className="btn-secondary" onClick={() => setPicking(null)}>
              إلغاء
            </button>
            <button type="button" className="btn-primary" disabled={quickBusy} onClick={saveQuick}>
              {quickBusy ? 'جارٍ الحفظ…' : 'حفظ الاختيارات'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** نموذج إنشاء/تعديل المنتج */
function ProductForm({
  product,
  units,
  onClose,
  onSaved,
}: {
  product: Product | null;
  units: PurchaseUnit[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [unit, setUnit] = useState<'kg' | 'piece'>(product?.unit ?? 'kg');
  const [priceSell, setPriceSell] = useState(product ? String(product.price_sell) : '');
  const [priceWholesale, setPriceWholesale] = useState(
    product?.price_wholesale != null ? String(product.price_wholesale) : ''
  );
  const [priceCost, setPriceCost] = useState(product ? String(product.price_cost) : '');
  const [minOrder, setMinOrder] = useState(product ? String(product.min_order) : '');
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? '');
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    const wholesaleRaw = priceWholesale.trim();
    const wholesaleValue = wholesaleRaw === '' ? null : parseFloat(wholesaleRaw);
    if (wholesaleRaw !== '' && (!Number.isFinite(wholesaleValue) || (wholesaleValue ?? 0) <= 0)) {
      setError('سعر الجملة لازم يكون أكبر من صفر — أو اتركه فاضي لو مش متاح');
      return;
    }
    try {
      if (product) {
        await updateProductAction({
          product_id: product.id,
          name,
          description: description || null,
          unit,
          price_sell: roundMoney(parseFloat(priceSell) || 0),
          price_wholesale: wholesaleValue == null ? null : roundMoney(wholesaleValue),
          price_cost: roundMoney(parseFloat(priceCost) || 0),
          min_order: roundWeight(parseFloat(minOrder) || 0),
          image_url: imageUrl || null,
        });
      } else {
        await createProductAction({
          name,
          description: description || null,
          unit,
          price_sell: roundMoney(parseFloat(priceSell) || 0),
          price_wholesale: wholesaleValue == null ? null : roundMoney(wholesaleValue),
          price_cost: roundMoney(parseFloat(priceCost) || 0),
          min_order: roundWeight(parseFloat(minOrder) || 0),
          image_url: imageUrl || null,
        });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  return (
    <Modal open onClose={onClose} title={product ? 'تعديل المنتج' : 'منتج جديد'} size="md">
      <div className="flex flex-col gap-3">
        {error && <Notice type="error">{error}</Notice>}
        <div>
          <label className="label">اسم المنتج</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: زيتون نابع" />
        </div>
        <div>
          <label className="label">الوصف (اختياري)</label>
          <textarea
            className="input min-h-20"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="وصف قصير للمنتج"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">الوحدة</label>
            <select
              className="input"
              value={unit}
              onChange={(e) => {
                const next = e.target.value as 'kg' | 'piece';
                // سعر الجملة مرتبط بالوحدة — لا ننقله تلقائياً لوحدة مختلفة
                if (product && next !== product.unit && priceWholesale.trim() !== '') {
                  setPriceWholesale('');
                }
                setUnit(next);
              }}
            >
              <option value="kg">بالكجم (وزن)</option>
              <option value="piece">بالقطعة</option>
            </select>
          </div>
          <div>
            <label className="label">رابط الصورة</label>
            <input className="input" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="/products/olive.jpg" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">سعر البيع (قطاعي)</label>
            <input type="number" min="0" step="0.01" className="input" value={priceSell} onChange={(e) => setPriceSell(e.target.value)} />
          </div>
          <div>
            <label className="label">سعر الجملة (اختياري)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={priceWholesale}
              onChange={(e) => setPriceWholesale(e.target.value)}
              placeholder="اتركه فاضي = غير متاح"
            />
            <p className="mt-1 text-[11px] text-olive-400">
              لكل {unit === 'kg' ? 'كيلو' : 'قطعة'} من نفس وحدة الصنف. لا يغيّر سعر القطاعي.
              تغيير الوحدة يتطلب إدخال سعر الجملة من جديد.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">التكلفة</label>
            <input type="number" min="0" step="0.01" className="input" value={priceCost} onChange={(e) => setPriceCost(e.target.value)} />
          </div>
          <div>
            <label className="label">حد الطلب</label>
            <input type="number" min="0" step="0.001" className="input" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-olive-400">
          وحدات الشراء: {units.map((u) => u.name).join(' · ') || 'لا توجد'} (تستخدم عند إدخال المشتريات)
        </p>
        <SubmitButton onClick={submit}>{product ? 'حفظ التعديل' : 'إنشاء المنتج'}</SubmitButton>
      </div>
    </Modal>
  );
}
