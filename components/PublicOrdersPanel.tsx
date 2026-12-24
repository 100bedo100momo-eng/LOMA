'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { ActionError } from '@/lib/errors';
import {
  savePublicOrderSettingsAction,
  saveQuickPicksAction,
  setPublicCatalogAction,
  setPublicOrderStatusAction,
} from '@/lib/actions';
import { Modal, Notice } from '@/components/ui';
import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import {
  PUBLIC_PAYMENT_LABEL,
  type PublicCatalogAdminRow,
  type PublicOrderRow,
  type PublicOrderSettings,
  type PublicOrderStatus,
  type PublicPaymentMethod,
} from '@/lib/types';

const STATUS_AR: Record<PublicOrderStatus, string> = {
  new: 'جديد',
  confirmed: 'مؤكَّد',
  ready: 'جاهز',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
};

const STATUS_CLASS: Record<PublicOrderStatus, string> = {
  new: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  confirmed: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  ready: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300',
  delivered: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

type Tab = 'orders' | 'catalog' | 'settings';

/**
 * لوحة الطلبات الخارجية — المالك يضبط السايت والكتالوج، والبائع يتابع الطلبات.
 * الأصناف الظاهرة في السايت تُدار من هنا مباشرة (بدون المرور على صفحة المنتجات).
 */
export function PublicOrdersPanel({ isOwner }: { isOwner: boolean }) {
  const [tab, setTab] = useState<Tab>('orders');
  const [orders, setOrders] = useState<PublicOrderRow[]>([]);
  const [catalog, setCatalog] = useState<PublicCatalogAdminRow[]>([]);
  const [settings, setSettings] = useState<PublicOrderSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<PublicOrderStatus | 'all'>('all');
  const [payFilter, setPayFilter] = useState<PublicPaymentMethod | 'all'>('all');
  const [search, setSearch] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [form, setForm] = useState<Partial<PublicOrderSettings>>({});
  const [quickFor, setQuickFor] = useState<PublicCatalogAdminRow | null>(null);
  const [quickRows, setQuickRows] = useState<{ qty: string; label: string }[]>([]);

  const siteUrl = typeof window !== 'undefined' ? `${window.location.origin}/order` : '/order';

  const load = useCallback(async () => {
    const [oRes, cRes, sRes] = await Promise.all([
      supabase.rpc('rpc_public_orders_list', { p_limit: 200, p_status: null }),
      isOwner ? supabase.rpc('rpc_public_catalog_admin') : Promise.resolve({ data: [], error: null }),
      supabase.rpc('rpc_public_settings'),
    ]);
    const firstError = oRes.error || cRes.error || sRes.error;
    if (firstError) setError(firstError.message);
    setOrders((oRes.data ?? []) as PublicOrderRow[]);
    setCatalog((cRes.data ?? []) as PublicCatalogAdminRow[]);
    setSettings(((sRes.data as PublicOrderSettings[] | null)?.[0] ?? null) as PublicOrderSettings | null);
    setLoading(false);
  }, [isOwner]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (payFilter !== 'all' && o.payment_method !== payFilter) return false;
      if (!q) return true;
      return (
        o.public_no.toLowerCase().includes(q.toLowerCase()) ||
        o.customer_name.includes(q) ||
        o.phone.includes(q)
      );
    });
  }, [orders, statusFilter, payFilter, search]);

  const counts = useMemo(() => {
    const map = new Map<PublicOrderStatus, number>();
    orders.forEach((o) => map.set(o.status, (map.get(o.status) ?? 0) + 1));
    return map;
  }, [orders]);

  const changeStatus = (order: PublicOrderRow, status: PublicOrderStatus) => {
    setError('');
    setBusy(order.id);
    (async () => {
      try {
        await setPublicOrderStatusAction({ id: order.id, status });
        setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, status } : o)));
        setNotice(`تم تحديث ${order.public_no} → ${STATUS_AR[status]}`);
        setTimeout(() => setNotice(''), 3000);
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل تحديث الحالة');
      } finally {
        setBusy(null);
      }
    })();
  };

  const toggleVisible = (row: PublicCatalogAdminRow, visible: boolean) => {
    setError('');
    setBusy(row.product_id);
    (async () => {
      try {
        await setPublicCatalogAction({
          product_id: row.product_id,
          visible,
          sort_order: row.sort_order,
          unit_label: row.unit_label,
        });
        setCatalog((prev) => prev.map((c) => (c.product_id === row.product_id ? { ...c, visible } : c)));
        setNotice(visible ? `«${row.name}» ظاهر في السايت` : `«${row.name}» مخفي من السايت`);
        setTimeout(() => setNotice(''), 3000);
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل التعديل');
      } finally {
        setBusy(null);
      }
    })();
  };

  const openSettings = () => {
    setForm(settings ?? {});
    setError('');
    setSettingsOpen(true);
  };

  const saveSettings = () => {
    setError('');
    setBusy('settings');
    (async () => {
      try {
        await savePublicOrderSettingsAction({
          enabled: form.enabled ?? true,
          shop_name: form.shop_name ?? 'لوما',
          headline: form.headline ?? '',
          subheadline: form.subheadline ?? null,
          phone: form.phone ?? null,
          whatsapp: form.whatsapp ?? null,
          address: form.address ?? null,
          notes: form.notes ?? null,
          min_order: Number(form.min_order ?? 0),
          show_prices: form.show_prices ?? true,
          allow_delivery: form.allow_delivery ?? true,
          allow_pickup: form.allow_pickup ?? true,
          delivery_note: form.delivery_note ?? null,
        });
        setSettingsOpen(false);
        setNotice('تم حفظ إعدادات السايت');
        setTimeout(() => setNotice(''), 3000);
        await load();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل حفظ الإعدادات');
      } finally {
        setBusy(null);
      }
    })();
  };

  const openQuickPicks = (row: PublicCatalogAdminRow) => {
    const qty = (row.quick_picks ?? []).map((q) => String(q));
    const labels = (row.quick_labels ?? []).map((l) => l ?? '');
    setQuickRows(
      qty.length
        ? qty.map((q, i) => ({ qty: q, label: labels[i] ?? '' }))
        : [
            { qty: '0.5', label: 'نص كيلو' },
            { qty: '1', label: 'كيلو' },
            { qty: '2', label: '' },
            { qty: '5', label: '' },
          ]
    );
    setQuickFor(row);
  };

  const saveQuick = () => {
    if (!quickFor) return;
    setError('');
    setBusy('quick');
    (async () => {
      try {
        const rows = quickRows.filter((r) => r.qty.trim() !== '' && Number(r.qty) > 0);
        await saveQuickPicksAction({
          product_id: quickFor.product_id,
          quick_picks: rows.map((r) => Number(r.qty)),
          quick_labels: rows.map((r) => r.label.trim()),
        });
        setCatalog((prev) =>
          prev.map((c) =>
            c.product_id === quickFor.product_id
              ? {
                  ...c,
                  quick_picks: rows.map((r) => Number(r.qty)),
                  quick_labels: rows.map((r) => r.label.trim()),
                }
              : c
          )
        );
        setQuickFor(null);
        setNotice('تم حفظ الاختيار السريع (الكاشير + السايت العام)');
        setTimeout(() => setNotice(''), 3000);
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل الحفظ');
      } finally {
        setBusy(null);
      }
    })();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(siteUrl);
      setNotice('تم نسخ رابط السايت — ابعته للناس');
      setTimeout(() => setNotice(''), 3500);
    } catch {
      setError('تعذّر النسخ — انسخ الرابط يدوياً');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* الرأس */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الطلبات الخارجية</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            سايت عام يفتحه العملاء من غير تسجيل دخول — تختار الكميات وتبعت الطلب، ويوصلك إشعار فوراً.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/order" target="_blank" rel="noreferrer" className="btn-secondary text-sm">
            ↗ فتح السايت
          </a>
          <button type="button" className="btn-secondary text-sm" onClick={copyLink}>
            ⧉ نسخ الرابط
          </button>
          {isOwner && (
            <button type="button" className="btn-primary text-sm" onClick={openSettings}>
              ⚙ إعدادات السايت
            </button>
          )}
        </div>
      </div>

      {/* شريط الرابط + الحالة */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-lg bg-olive-100 px-2 py-1 text-[10px] font-bold text-olive-600 dark:bg-olive-900/40 dark:text-olive-300">
            رابط الطلبات
          </span>
          <code className="truncate text-xs font-bold text-olive-700 dark:text-olive-200" dir="ltr">
            {siteUrl}
          </code>
        </div>
        <span
          className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
            settings?.enabled
              ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
              : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
          }`}
        >
          {settings?.enabled ? '● السايت مفتوح' : '● السايت متوقف'}
        </span>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {notice && !error && <Notice type="success">{notice}</Notice>}

      {/* التابات */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['orders', `الطلبات (${orders.length})`],
            ...(isOwner ? ([['catalog', `كتالوج السايت (${catalog.filter((c) => c.visible && !c.archived).length})`]] as [Tab, string][]) : []),
            ...(isOwner ? ([['settings', 'إعدادات السايت']] as [Tab, string][]) : []),
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${
              tab === id ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ===== الطلبات ===== */}
      {tab === 'orders' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input !w-48 !py-1.5 text-xs"
              placeholder="بحث بالرقم/الاسم/الموبايل…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="flex flex-wrap gap-1" role="group" aria-label="فلترة حسب طريقة الدفع">
              {(['all', 'cash', 'visa'] as const).map((pf) => (
                <button
                  key={pf}
                  type="button"
                  aria-pressed={payFilter === pf}
                  onClick={() => setPayFilter(pf)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                    payFilter === pf ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300'
                  }`}
                >
                  {pf === 'all'
                    ? 'كل الدفعات'
                    : pf === 'cash'
                      ? `💵 ${PUBLIC_PAYMENT_LABEL.cash} (${orders.filter((o) => o.payment_method === 'cash').length})`
                      : `💳 ${PUBLIC_PAYMENT_LABEL.visa} (${orders.filter((o) => o.payment_method === 'visa').length})`}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                  statusFilter === 'all' ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300'
                }`}
              >
                الكل ({orders.length})
              </button>
              {(Object.keys(STATUS_AR) as PublicOrderStatus[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                    statusFilter === s ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300'
                  }`}
                >
                  {STATUS_AR[s]} ({counts.get(s) ?? 0})
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="card p-8 text-center text-sm text-olive-400">
              <span className="spinner" /> جارٍ التحميل…
            </div>
          ) : filtered.length === 0 ? (
            <div className="card p-8 text-center text-sm text-olive-400">
              مفيش طلبات خارجية {statusFilter === 'all' ? 'بعد' : `بحالة «${STATUS_AR[statusFilter as PublicOrderStatus]}»`}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filtered.map((o) => (
                <div key={o.id} className="card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-olive-800 dark:text-olive-50" dir="ltr">
                        {o.public_no}
                      </span>
                      <span className={`badge ${STATUS_CLASS[o.status]}`}>{STATUS_AR[o.status]}</span>
                      <span
                        className={`rounded-lg px-1.5 py-0.5 text-[10px] font-bold ${
                          o.payment_method === 'visa'
                            ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200'
                        }`}
                      >
                        {o.payment_method === 'visa' ? '💳' : '💵'} {PUBLIC_PAYMENT_LABEL[o.payment_method ?? 'cash']}
                      </span>
                      <span className="rounded-lg bg-olive-100 px-1.5 py-0.5 text-[10px] font-bold text-olive-600 dark:bg-olive-900/40 dark:text-olive-300">
                        {o.delivery_method === 'delivery' ? '🚚 توصيل' : '🏬 استلام'}
                      </span>
                    </div>
                    <span className="text-sm font-extrabold text-olive-700 dark:text-olive-200">
                      {formatMoney(o.total)}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-olive-500 dark:text-olive-400">
                    <span className="font-semibold text-olive-700 dark:text-olive-200">{o.customer_name}</span>
                    <a href={`tel:${o.phone}`} dir="ltr" className="font-bold text-olive-600 hover:underline dark:text-olive-300">
                      {o.phone}
                    </a>
                    {o.area && <span>{o.area}</span>}
                    {o.address && <span>{o.address}</span>}
                    <span>{formatDateTime(o.created_at)}</span>
                  </div>

                  {o.items.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      {o.items.map((it, i) => (
                        <li
                          key={`${o.id}-${i}`}
                          className="rounded-lg bg-olive-50 px-2 py-1 text-olive-700 dark:bg-olive-900/30 dark:text-olive-200"
                        >
                          {it.product_name} — {it.unit === 'piece' ? `${it.quantity} قطعة` : formatWeight(it.quantity)}
                          {it.amount ? ` = ${formatMoney(it.amount)}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}

                  {(o.preferred_time || o.note || o.owner_note) && (
                    <div className="mt-2 flex flex-col gap-1 text-[11px] text-olive-500 dark:text-olive-400">
                      {o.preferred_time && <span>⏰ {o.preferred_time}</span>}
                      {o.note && <span>📝 {o.note}</span>}
                      {o.owner_note && <span className="text-olive-600 dark:text-olive-300">🗒 {o.owner_note}</span>}
                    </div>
                  )}

                  {o.status !== 'delivered' && o.status !== 'cancelled' && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {o.status === 'new' && (
                        <button
                          type="button"
                          disabled={busy === o.id}
                          onClick={() => changeStatus(o, 'confirmed')}
                          className="btn-secondary !py-1.5 text-xs"
                        >
                          تأكيد
                        </button>
                      )}
                      {(o.status === 'new' || o.status === 'confirmed') && (
                        <button
                          type="button"
                          disabled={busy === o.id}
                          onClick={() => changeStatus(o, 'ready')}
                          className="btn-secondary !py-1.5 text-xs"
                        >
                          جاهز للتسليم
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy === o.id}
                        onClick={() => changeStatus(o, 'delivered')}
                        className="btn-primary !py-1.5 text-xs"
                      >
                        تم التسليم
                      </button>
                      <button
                        type="button"
                        disabled={busy === o.id}
                        onClick={() => changeStatus(o, 'cancelled')}
                        className="btn-danger !py-1.5 text-xs"
                      >
                        إلغاء
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ===== كتالوج السايت ===== */}
      {tab === 'catalog' && isOwner && (
        <>
          <p className="text-xs text-olive-500 dark:text-olive-400">
            تحديد الأصناف اللي تظهر في السايت العام + الاختيار السريع اللي يظهر لكل صنف. الأصناف المؤرشفة في
            المنتجات لا تظهر تلقائياً.
          </p>
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-xs">
              <thead className="bg-olive-50 dark:bg-olive-900/30">
                <tr className="text-[11px] text-olive-600 dark:text-olive-300">
                  <th className="px-2 py-2 text-right font-semibold">الصنف</th>
                  <th className="px-2 py-2 text-center font-semibold">الوحدة</th>
                  <th className="px-2 py-2 text-center font-semibold">السعر</th>
                  <th className="px-2 py-2 text-center font-semibold">الاختيار السريع</th>
                  <th className="px-2 py-2 text-center font-semibold">في السايت</th>
                </tr>
              </thead>
              <tbody>
                {catalog.map((row) => (
                  <tr key={row.product_id} className={`border-b border-olive-100 dark:border-olive-900/50 ${row.archived ? 'opacity-40' : ''}`}>
                    <td className="px-2 py-1.5 font-semibold text-olive-800 dark:text-olive-100">
                      {row.name}
                      {row.archived && <span className="ms-1 text-[10px] text-red-500">(مؤرشف)</span>}
                    </td>
                    <td className="px-2 py-1.5 text-center text-[11px] text-olive-500">
                      {row.unit === 'kg' ? 'كيلو' : 'قطعة'}
                      {row.unit_label ? ` · ${row.unit_label}` : ''}
                    </td>
                    <td className="px-2 py-1.5 text-center tabular-nums">{formatMoney(row.price)}</td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        className="rounded-lg bg-olive-100 px-2 py-1 text-[10px] font-bold text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200"
                        onClick={() => openQuickPicks(row)}
                      >
                        ⚡ {row.quick_picks?.length ? `${row.quick_picks.length} اختيار` : 'افتراضي'}
                      </button>
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        disabled={busy === row.product_id || row.archived}
                        onClick={() => toggleVisible(row, !row.visible)}
                        className={`rounded-lg px-2 py-1 text-[10px] font-bold disabled:opacity-40 ${
                          row.visible
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                            : 'bg-olive-200 text-olive-600 dark:bg-olive-800 dark:text-olive-300'
                        }`}
                      >
                        {row.visible ? 'ظاهر ✓' : 'مخفي'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ===== إعدادات السايت ===== */}
      {tab === 'settings' && isOwner && settings && (
        <div className="card flex flex-col gap-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="psName">اسم المتجر</label>
              <input
                id="psName"
                className="input"
                value={form.shop_name ?? settings.shop_name}
                onChange={(e) => setForm((f) => ({ ...f, shop_name: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="psHead">العنوان الرئيسي</label>
              <input
                id="psHead"
                className="input"
                value={form.headline ?? settings.headline}
                onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="psSub">سطر توضيحي (اختياري)</label>
              <input
                id="psSub"
                className="input"
                value={form.subheadline ?? settings.subheadline ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, subheadline: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="psPhone">تليفون المحل</label>
              <input
                id="psPhone"
                className="input"
                dir="ltr"
                value={form.phone ?? settings.phone ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="psWa">واتساب (رقم بصيغة دولية)</label>
              <input
                id="psWa"
                className="input"
                dir="ltr"
                value={form.whatsapp ?? settings.whatsapp ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="psAddr">عنوان المحل (للاستلام)</label>
              <input
                id="psAddr"
                className="input"
                value={form.address ?? settings.address ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="psMin">أقل قيمة للطلب (جنيه)</label>
              <input
                id="psMin"
                className="input tabular-nums"
                dir="ltr"
                inputMode="decimal"
                value={String(form.min_order ?? settings.min_order)}
                onChange={(e) => setForm((f) => ({ ...f, min_order: Number(e.target.value) || 0 }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="psDeliv">ملاحظة التوصيل</label>
              <input
                id="psDeliv"
                className="input"
                value={form.delivery_note ?? settings.delivery_note ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, delivery_note: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="psNotes">ملاحظات عامة تظهر للعميل</label>
              <textarea
                id="psNotes"
                className="input"
                rows={2}
                value={form.notes ?? settings.notes ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.enabled ?? settings.enabled}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
              />
              السايت مفتوح
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.show_prices ?? settings.show_prices}
                onChange={(e) => setForm((f) => ({ ...f, show_prices: e.target.checked }))}
              />
              إظهار الأسعار
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.allow_delivery ?? settings.allow_delivery}
                onChange={(e) => setForm((f) => ({ ...f, allow_delivery: e.target.checked }))}
              />
              توصيل
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.allow_pickup ?? settings.allow_pickup}
                onChange={(e) => setForm((f) => ({ ...f, allow_pickup: e.target.checked }))}
              />
              استلام من المحل
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-olive-200 pt-3 dark:border-olive-800">
            <a href="/order" target="_blank" rel="noreferrer" className="btn-secondary text-sm">
              معاينة السايت ↗
            </a>
            <button type="button" className="btn-primary text-sm" disabled={busy === 'settings'} onClick={saveSettings}>
              {busy === 'settings' ? 'جارٍ الحفظ…' : 'حفظ الإعدادات'}
            </button>
          </div>
        </div>
      )}

      {/* ===== نافذة الإعدادات السريعة ===== */}
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="إعدادات سايت الطلبات" size="lg">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="mShop">اسم المتجر</label>
              <input
                id="mShop"
                className="input"
                value={form.shop_name ?? settings?.shop_name ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, shop_name: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="mMin">أقل قيمة للطلب</label>
              <input
                id="mMin"
                className="input tabular-nums"
                dir="ltr"
                value={String(form.min_order ?? settings?.min_order ?? 0)}
                onChange={(e) => setForm((f) => ({ ...f, min_order: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="mHead">العنوان الرئيسي</label>
              <input
                id="mHead"
                className="input"
                value={form.headline ?? settings?.headline ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="mPhone">تليفون</label>
              <input
                id="mPhone"
                className="input"
                dir="ltr"
                value={form.phone ?? settings?.phone ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="mAddr">عنوان المحل</label>
              <input
                id="mAddr"
                className="input"
                value={form.address ?? settings?.address ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.enabled ?? settings?.enabled ?? true}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
              />
              السايت مفتوح
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.show_prices ?? settings?.show_prices ?? true}
                onChange={(e) => setForm((f) => ({ ...f, show_prices: e.target.checked }))}
              />
              إظهار الأسعار
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.allow_delivery ?? settings?.allow_delivery ?? true}
                onChange={(e) => setForm((f) => ({ ...f, allow_delivery: e.target.checked }))}
              />
              توصيل
            </label>
            <label className="flex items-center gap-2 rounded-xl bg-olive-50 px-2 py-2 dark:bg-olive-900/30">
              <input
                type="checkbox"
                checked={form.allow_pickup ?? settings?.allow_pickup ?? true}
                onChange={(e) => setForm((f) => ({ ...f, allow_pickup: e.target.checked }))}
              />
              استلام من المحل
            </label>
          </div>
          {error && <Notice type="error">{error}</Notice>}
          <div className="flex justify-end gap-2 border-t border-olive-200 pt-3 dark:border-olive-800">
            <button type="button" className="btn-secondary" onClick={() => setSettingsOpen(false)}>
              إلغاء
            </button>
            <button type="button" className="btn-primary" disabled={busy === 'settings'} onClick={saveSettings}>
              {busy === 'settings' ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </div>
        </div>
      </Modal>

      {/* ===== نافذة الاختيار السريع ===== */}
      <Modal
        open={Boolean(quickFor)}
        onClose={() => setQuickFor(null)}
        title={quickFor ? `الاختيار السريع — ${quickFor.name}` : 'الاختيار السريع'}
      >
        <div className="flex flex-col gap-3">
          <p className="rounded-xl bg-olive-50 p-2.5 text-[11px] leading-relaxed text-olive-600 dark:bg-olive-900/30 dark:text-olive-300">
            نفس الأزرار تظهر في الكاشير وفي السايت العام. الكمية بوحدة الصنف:{' '}
            {quickFor?.unit === 'piece' ? 'قطعة' : 'كيلو'}. سيبها فاضية لترجع للافتراضي.
          </p>
          {quickRows.map((row, i) => (
            <div key={i} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-4">
                <label className="label text-[11px]">{quickFor?.unit === 'piece' ? 'عدد القطع' : 'الكيلو'}</label>
                <input
                  className="input tabular-nums"
                  dir="ltr"
                  inputMode="decimal"
                  value={row.qty}
                  onChange={(e) =>
                    setQuickRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, qty: e.target.value } : r)))
                  }
                />
              </div>
              <div className="col-span-7">
                <label className="label text-[11px]">التسمية على الزرار</label>
                <input
                  className="input"
                  value={row.label}
                  onChange={(e) =>
                    setQuickRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, label: e.target.value } : r)))
                  }
                  placeholder="عبوة / ٢ كيلو"
                />
              </div>
              <div className="col-span-1">
                <button
                  type="button"
                  className="w-full rounded-lg bg-red-50 py-2 text-[11px] font-bold text-red-600 dark:bg-red-900/30 dark:text-red-300"
                  onClick={() => setQuickRows((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={quickRows.length <= 1}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="btn-ghost self-start !px-2 !py-1 text-xs"
            onClick={() => setQuickRows((prev) => [...prev, { qty: '', label: '' }].slice(0, 6))}
            disabled={quickRows.length >= 6}
          >
            + اختيار آخر
          </button>
          {error && <Notice type="error">{error}</Notice>}
          <div className="flex justify-end gap-2 border-t border-olive-200 pt-3 dark:border-olive-800">
            <button type="button" className="btn-secondary" onClick={() => setQuickFor(null)}>
              إلغاء
            </button>
            <button type="button" className="btn-primary" disabled={busy === 'quick'} onClick={saveQuick}>
              {busy === 'quick' ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
