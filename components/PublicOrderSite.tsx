'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { formatMoney, formatWeight } from '@/lib/format';
import {
  PUBLIC_PAYMENT_LABEL,
  type DeliveryMethod,
  type PublicCatalogItem,
  type PublicOrderSettings,
  type PublicPaymentMethod,
} from '@/lib/types';

interface CartLine {
  product_id: string;
  name: string;
  unit: 'kg' | 'piece';
  unit_label: string;
  quantity: number;
  price: number;
}

const AR_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
function arNum(value: number): string {
  return String(value)
    .replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)])
    .replace('.', '٫');
}

/** التسمية الافتراضية للكمية حسب الوحدة */
function labelFor(unit: 'kg' | 'piece', qty: number): string {
  if (unit === 'piece') return `× ${arNum(qty)} قطعة`;
  return qty < 1 ? `× ${arNum(qty)} كيلو` : `× ${arNum(qty)} كيلو`;
}

/** اختيارات سريعة تظهر لكل صنف في السايت العام */
function quickPicksFor(item: PublicCatalogItem): { qty: number; label: string }[] {
  const custom = (item.quick_picks ?? []).filter((q) => Number(q) > 0);
  if (custom.length > 0) {
    return custom.slice(0, 6).map((qty, i) => {
      const n = Number(qty);
      const label = item.quick_labels?.[i]?.trim();
      return { qty: n, label: label || labelFor(item.unit, n).replace('× ', '') };
    });
  }
  if (item.unit === 'piece') {
    return [
      { qty: 1, label: 'عبوة' },
      { qty: 2, label: 'عبوتين' },
      { qty: 3, label: '٣ عبوات' },
      { qty: 6, label: '٦ عبوات' },
    ];
  }
  return [
    { qty: 0.5, label: 'نص كيلو' },
    { qty: 1, label: '١ كيلو' },
    { qty: 2, label: '٢ كيلو' },
    { qty: 5, label: '٥ كيلو' },
  ];
}

const STEP_LABELS = ['اختار الأصناف', 'بياناتك', 'تأكيد'];

export default function PublicOrderPage() {
  const [settings, setSettings] = useState<PublicOrderSettings | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState<string>('all');
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [method, setMethod] = useState<DeliveryMethod>('delivery');
  // الافتراضي كاش عند الاستلام؛ الاختيار إجباري قبل الإرسال (يتحقق منه السيرفر أيضاً)
  const [payment, setPayment] = useState<PublicPaymentMethod>('cash');
  const [preferred, setPreferred] = useState('');
  const [note, setNote] = useState('');

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ public_no: string; total: number; items_count: number } | null>(null);

  const load = useCallback(async () => {
    const [sRes, cRes] = await Promise.all([
      supabase.rpc('rpc_public_settings'),
      supabase.rpc('rpc_public_catalog'),
    ]);
    if (sRes.error || cRes.error) {
      setError(sRes.error?.message || cRes.error?.message || 'تعذّر تحميل المتجر');
      setLoading(false);
      return;
    }
    const s = ((sRes.data as PublicOrderSettings[] | null)?.[0] ?? null) as PublicOrderSettings | null;
    setSettings(s);
    setCatalog((cRes.data ?? []) as PublicCatalogItem[]);
    if (s && !s.allow_delivery && s.allow_pickup) setMethod('pickup');
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(() => {
    const set = new Map<string, number>();
    catalog.forEach((p) => {
      const key = p.category || 'أخرى';
      set.set(key, (set.get(key) ?? 0) + 1);
    });
    return Array.from(set.entries()).sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((p) => {
      const inCat = activeCat === 'all' || (p.category || 'أخرى') === activeCat;
      if (!inCat) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q);
    });
  }, [catalog, search, activeCat]);

  const total = useMemo(
    () => Math.round(cart.reduce((sum, l) => sum + l.quantity * l.price, 0) * 100) / 100,
    [cart]
  );

  const add = (item: PublicCatalogItem, qty: number) => {
    setError('');
    setCart((prev) => {
      const same = prev.find((l) => l.product_id === item.product_id);
      if (same) {
        return prev.map((l) =>
          l.product_id === item.product_id
            ? { ...l, quantity: Math.round((l.quantity + qty) * 1000) / 1000 }
            : l
        );
      }
      return [
        ...prev,
        {
          product_id: item.product_id,
          name: item.name,
          unit: item.unit,
          unit_label: item.unit_label,
          quantity: qty,
          price: item.price,
        },
      ];
    });
  };

  const setQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((l) => l.product_id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((l) => (l.product_id === productId ? { ...l, quantity: Math.round(qty * 1000) / 1000 } : l))
    );
  };

  const minOrder = settings?.min_order ?? 0;
  const belowMin = total < minOrder && cart.length > 0;
  const canSubmit =
    cart.length > 0 &&
    !belowMin &&
    name.trim().length >= 2 &&
    /^[0-9+()\-\s]{8,20}$/.test(phone.trim()) &&
    (method === 'pickup' || address.trim().length > 2);

  const submit = async () => {
    setError('');
    if (!canSubmit) {
      setError('راجع البيانات الناقصة قبل الإرسال');
      return;
    }
    setSubmitting(true);
    try {
      const { data, error: err } = await supabase.rpc('rpc_public_order_create', {
        p_items: cart.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        p_customer_name: name.trim(),
        p_phone: phone.trim(),
        p_area: area.trim() || null,
        p_address: address.trim() || null,
        p_delivery_method: method,
        p_preferred_time: preferred.trim() || null,
        p_note: note.trim() || null,
        p_payment_method: payment,
      });
      if (err) {
        setError(err.message || 'تعذّر إرسال الطلب');
        return;
      }
      const row = ((data ?? []) as { public_no: string; total: number; items_count: number }[])[0];
      setDone(row ?? null);
      setCart([]);
    } catch (e) {
      setError((e as Error).message || 'تعذّر إرسال الطلب');
    } finally {
      setSubmitting(false);
    }
  };

  // ===== شاشة النجاح =====
  if (done) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-4 bg-gradient-to-b from-olive-50 to-white p-6 text-center dark:from-olive-950 dark:to-olive-900">
        <div className="card w-full p-8">
          <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl dark:bg-green-900/40">
            ✓
          </div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">تم استلام طلبك 🎉</h1>
          <p className="mt-2 text-sm text-olive-600 dark:text-olive-300">
            رقم الطلب — <span className="font-extrabold" dir="ltr">{done.public_no}</span>
          </p>
          <div className="mx-auto mt-4 grid max-w-xs grid-cols-2 gap-2 text-sm">
            <div className="rounded-xl bg-olive-50 p-2 dark:bg-olive-900/30">
              <p className="text-[11px] text-olive-400">عدد الأصناف</p>
              <p className="font-extrabold text-olive-800 dark:text-olive-50">{arNum(done.items_count)}</p>
            </div>
            <div className="rounded-xl bg-olive-50 p-2 dark:bg-olive-900/30">
              <p className="text-[11px] text-olive-400">الإجمالي التقديري</p>
              <p className="font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(done.total)}</p>
            </div>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-olive-500 dark:text-olive-400">
            هنتواصل معاك على الرقم اللي كتبته للتأكيد وتحديد الميعاد.
            {settings?.phone ? (
              <>
                <br />
                لأي استفسار: <span className="font-bold" dir="ltr">{settings.phone}</span>
              </>
            ) : null}
          </p>
          <button
            type="button"
            className="btn-primary mt-5"
            onClick={() => {
              setDone(null);
              setStep(1);
              setName('');
              setPhone('');
              setArea('');
              setAddress('');
              setPreferred('');
              setNote('');
            }}
          >
            طلب جديد
          </button>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-olive-50 dark:bg-olive-950">
        <p className="text-sm font-semibold text-olive-500">
          <span className="spinner" /> جارٍ فتح المتجر…
        </p>
      </main>
    );
  }

  if (!settings || !settings.enabled) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-olive-50 p-6 text-center dark:bg-olive-950">
        <div className="card max-w-md p-8">
          <p className="text-4xl">🌙</p>
          <h1 className="mt-3 text-xl font-extrabold text-olive-800 dark:text-olive-50">
            الطلبات الأونلاين متوقفة مؤقتاً
          </h1>
          <p className="mt-2 text-sm text-olive-500 dark:text-olive-400">
            {settings?.phone ? (
              <>
                للتوصيل أو الاستلام كلّمنا على{' '}
                <a className="font-bold text-olive-700 underline dark:text-olive-200" href={`tel:${settings.phone}`} dir="ltr">
                  {settings.phone}
                </a>
              </>
            ) : (
              'جرّب تاني بعد شوية أو كلّمنا على المحل.'
            )}
          </p>
        </div>
      </main>
    );
  }

  const cartCount = cart.length;
  const cartUnits = cart.reduce((n, l) => n + l.quantity, 0);

  return (
    <main className="min-h-screen bg-gradient-to-b from-olive-50 via-white to-olive-50 pb-28 dark:from-olive-950 dark:via-olive-900 dark:to-olive-950">
      {/* ===== الهيدر ===== */}
      <header className="border-b border-olive-200 bg-white/90 backdrop-blur dark:border-olive-800 dark:bg-olive-950/90">
        <div className="mx-auto flex max-w-4xl flex-col gap-2 px-4 py-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-olive-500">
                {settings.shop_name}
              </p>
              <h1 className="text-xl font-extrabold leading-tight text-olive-800 dark:text-olive-50 sm:text-2xl">
                {settings.headline}
              </h1>
            </div>
            <span className="hidden shrink-0 rounded-2xl bg-olive-600 px-3 py-2 text-center text-white sm:block">
              <span className="block text-lg font-extrabold leading-none">{arNum(catalog.length)}</span>
              <span className="text-[10px]">صنف</span>
            </span>
          </div>
          {settings.subheadline && (
            <p className="text-xs leading-relaxed text-olive-500 dark:text-olive-400">{settings.subheadline}</p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-olive-500 dark:text-olive-400">
            {settings.allow_delivery && (
              <span className="rounded-lg bg-olive-100 px-2 py-1 dark:bg-olive-900/40">🚚 توصيل</span>
            )}
            {settings.allow_pickup && (
              <span className="rounded-lg bg-olive-100 px-2 py-1 dark:bg-olive-900/40">🏬 استلام من المحل</span>
            )}
            {minOrder > 0 && (
              <span className="rounded-lg bg-amber-100 px-2 py-1 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                أقل طلب {formatMoney(minOrder)}
              </span>
            )}
            {settings.phone && (
              <a href={`tel:${settings.phone}`} className="rounded-lg bg-olive-100 px-2 py-1 dark:bg-olive-900/40" dir="ltr">
                ☎ {settings.phone}
              </a>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-4">
        {/* ===== شريط الخطوات ===== */}
        <nav className="mt-4 flex items-center gap-1.5 text-[11px] font-bold" aria-label="خطوات الطلب">
          {STEP_LABELS.map((label, i) => {
            const n = (i + 1) as 1 | 2 | 3;
            const active = step === n;
            const done = step > n;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (n === 1) setStep(1);
                  if (n === 2 && cartCount > 0) setStep(2);
                  if (n === 3 && cartCount > 0) setStep(2);
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 transition ${
                  active
                    ? 'bg-olive-600 text-white shadow-sm'
                    : done
                      ? 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                      : 'bg-white text-olive-400 dark:bg-olive-950/40'
                }`}
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                    active ? 'bg-white/25' : done ? 'bg-olive-600 text-white' : 'bg-olive-100 dark:bg-olive-900'
                  }`}
                >
                  {done ? '✓' : arNum(n)}
                </span>
                {label}
              </button>
            );
          })}
        </nav>

        {error && (
          <div className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">
            {error}
          </div>
        )}

        {/* ===== الخطوة ١: الأصناف ===== */}
        {step === 1 && (
          <>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                className="input flex-1"
                placeholder="دوّر على صنف… (زيتون، طرشي، فلفل…)"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setActiveCat('all')}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  activeCat === 'all'
                    ? 'bg-olive-600 text-white'
                    : 'bg-white text-olive-600 dark:bg-olive-950/40 dark:text-olive-300'
                }`}
              >
                الكل ({arNum(catalog.length)})
              </button>
              {categories.map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCat(cat)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    activeCat === cat
                      ? 'bg-olive-600 text-white'
                      : 'bg-white text-olive-600 dark:bg-olive-950/40 dark:text-olive-300'
                  }`}
                >
                  {cat} ({arNum(count)})
                </button>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {filtered.map((item) => {
                const line = cart.find((l) => l.product_id === item.product_id);
                const picks = quickPicksFor(item);
                return (
                  <div key={item.product_id} className="card flex flex-col gap-2 p-3">
                    <div className="flex gap-3">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-olive-50 dark:bg-olive-900/40">
                        {item.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.image_url}
                            alt={item.name}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-2xl">🫒</div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="text-sm font-extrabold leading-tight text-olive-800 dark:text-olive-50">
                            {item.name}
                          </h2>
                          {!item.in_stock && (
                            <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-900/40 dark:text-red-300">
                              غير متاح
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-olive-400">{item.category || 'مخللات'}</p>
                        {settings.show_prices && (
                          <p className="mt-1 text-sm font-extrabold text-olive-700 dark:text-olive-200">
                            {formatMoney(item.price)}
                            <span className="text-[10px] font-normal text-olive-400"> / {item.unit_label}</span>
                          </p>
                        )}
                        {!settings.show_prices && (
                          <p className="mt-1 text-[11px] text-olive-400">السعر يُحدَّد عند التأكيد</p>
                        )}
                      </div>
                    </div>

                    {item.in_stock ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        {picks.map((q) => (
                          <button
                            key={`${item.product_id}-${q.qty}`}
                            type="button"
                            onClick={() => add(item, q.qty)}
                            className="rounded-lg bg-olive-100 px-2 py-1.5 text-[11px] font-bold text-olive-700 transition hover:bg-olive-600 hover:text-white active:scale-[0.98] dark:bg-olive-900/50 dark:text-olive-100 dark:hover:bg-olive-600"
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {line ? (
                      <div className="flex items-center justify-between rounded-xl bg-olive-50 px-2 py-1.5 dark:bg-olive-900/30">
                        <span className="text-[11px] font-semibold text-olive-600 dark:text-olive-300">
                          في السلة: {item.unit === 'piece' ? `${arNum(line.quantity)} قطعة` : formatWeight(line.quantity)}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-sm font-bold text-olive-700 shadow-sm dark:bg-olive-800 dark:text-olive-100"
                            onClick={() => setQty(item.product_id, line.quantity - (item.unit === 'piece' ? 1 : 0.25))}
                            aria-label="تقليل"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-sm font-bold text-olive-700 shadow-sm dark:bg-olive-800 dark:text-olive-100"
                            onClick={() => setQty(item.product_id, line.quantity + (item.unit === 'piece' ? 1 : 0.25))}
                            aria-label="زيادة"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            className="ms-1 rounded-lg px-1.5 py-1 text-[10px] font-bold text-red-500"
                            onClick={() => setQty(item.product_id, 0)}
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {filtered.length === 0 && (
              <p className="mt-8 text-center text-sm text-olive-400">مفيش أصناف مطابقة للبحث</p>
            )}
          </>
        )}

        {/* ===== الخطوة ٢: البيانات ===== */}
        {step === 2 && (
          <div className="mt-4 flex flex-col gap-3">
            <div className="card p-4">
              <h2 className="mb-3 text-sm font-extrabold text-olive-800 dark:text-olive-50">بياناتك</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="poName">الاسم</label>
                  <input
                    id="poName"
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="اسمك الكريم"
                    autoComplete="name"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="poPhone">رقم الموبايل</label>
                  <input
                    id="poPhone"
                    className="input"
                    dir="ltr"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    autoComplete="tel"
                  />
                </div>
              </div>

              <div className="mt-3">
                <p className="label mb-1">طريقة الاستلام</p>
                <div className="grid grid-cols-2 gap-2">
                  {settings.allow_delivery && (
                    <button
                      type="button"
                      onClick={() => setMethod('delivery')}
                      className={`rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                        method === 'delivery' ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                      }`}
                    >
                      🚚 توصيل للعنوان
                    </button>
                  )}
                  {settings.allow_pickup && (
                    <button
                      type="button"
                      onClick={() => setMethod('pickup')}
                      className={`rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                        method === 'pickup' ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                      }`}
                    >
                      🏬 هستلم من المحل
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3">
                <p className="label mb-1">طريقة الدفع</p>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="طريقة الدفع">
                  {(['cash', 'visa'] as PublicPaymentMethod[]).map((pm) => (
                    <button
                      key={pm}
                      type="button"
                      role="radio"
                      aria-checked={payment === pm}
                      onClick={() => setPayment(pm)}
                      className={`rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                        payment === pm ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                      }`}
                    >
                      {pm === 'cash' ? '💵 كاش عند الاستلام' : '💳 فيزا'}
                    </button>
                  ))}
                </div>
              </div>

              {method === 'delivery' ? (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="poArea">المنطقة</label>
                    <input
                      id="poArea"
                      className="input"
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      placeholder="مثال: المعادي"
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="poAddress">العنوان بالتفصيل</label>
                    <input
                      id="poAddress"
                      className="input"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="شارع / رقم العمارة / الدور"
                    />
                  </div>
                </div>
              ) : (
                <div className="mt-3 rounded-xl bg-olive-50 p-3 text-xs text-olive-600 dark:bg-olive-900/30 dark:text-olive-300">
                  <p className="font-bold">الاستلام من المحل</p>
                  {settings.address ? (
                    <p className="mt-0.5 leading-relaxed">{settings.address}</p>
                  ) : (
                    <p className="mt-0.5">هنبعتلك العنوان بالتفصيل مع تأكيد الطلب.</p>
                  )}
                </div>
              )}

              <div className="mt-3">
                <label className="label" htmlFor="poTime">أنسب ميعاد (اختياري)</label>
                <input
                  id="poTime"
                  className="input"
                  value={preferred}
                  onChange={(e) => setPreferred(e.target.value)}
                  placeholder="مثال: بعد العصر / بكرة الصبح"
                />
              </div>

              <div className="mt-3">
                <label className="label" htmlFor="poNote">ملاحظات (اختياري)</label>
                <textarea
                  id="poNote"
                  className="input"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="أي تفاصيل إضافية — تغليف، درجة حرارة، إلخ"
                />
              </div>
            </div>

            <div className="card p-4">
              <h2 className="mb-2 text-sm font-extrabold text-olive-800 dark:text-olive-50">مراجعة السلة</h2>
              <ul className="flex flex-col gap-1.5 text-xs">
                {cart.map((l) => (
                  <li key={l.product_id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-olive-700 dark:text-olive-200">{l.name}</span>
                    <span className="shrink-0 tabular-nums text-olive-500 dark:text-olive-400">
                      {l.unit === 'piece' ? `${arNum(l.quantity)} قطعة` : formatWeight(l.quantity)}
                      {settings.show_prices ? ` × ${formatMoney(l.price)} = ${formatMoney(l.quantity * l.price)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {settings.show_prices && (
                <div className="mt-2 flex items-center justify-between border-t border-olive-200 pt-2 text-sm font-extrabold dark:border-olive-800">
                  <span className="text-olive-700 dark:text-olive-200">الإجمالي التقديري</span>
                  <span className="text-olive-800 dark:text-olive-50">{formatMoney(total)}</span>
                </div>
              )}
              {belowMin && (
                <p className="mt-2 text-[11px] font-bold text-red-500">
                  أقل قيمة للطلب {formatMoney(minOrder)} — ناقص {formatMoney(minOrder - total)}
                </p>
              )}
            </div>
          </div>
        )}

        {/* ===== الخطوة ٣: تأكيد ===== */}
        {step === 3 && (
          <div className="mt-4 flex flex-col gap-3">
            <div className="card p-5 text-center">
              <p className="text-4xl">✅</p>
              <h2 className="mt-2 text-lg font-extrabold text-olive-800 dark:text-olive-50">كل حاجة جاهزة</h2>
              <p className="mt-1 text-xs text-olive-500 dark:text-olive-400">
                راجع البيانات وبعدين اضغط «ابعت الطلب» — هنكلمك للتأكيد.
              </p>
            </div>
            <div className="card grid grid-cols-2 gap-3 p-4 text-xs">
              <div>
                <p className="text-[11px] text-olive-400">الاسم</p>
                <p className="font-bold text-olive-800 dark:text-olive-50">{name || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-olive-400">الموبايل</p>
                <p className="font-bold text-olive-800 dark:text-olive-50" dir="ltr">{phone || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-olive-400">الاستلام</p>
                <p className="font-bold text-olive-800 dark:text-olive-50">
                  {method === 'delivery' ? 'توصيل' : 'من المحل'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-olive-400">الدفع</p>
                <p className="font-bold text-olive-800 dark:text-olive-50">{PUBLIC_PAYMENT_LABEL[payment]}</p>
              </div>
              <div>
                <p className="text-[11px] text-olive-400">الميعاد</p>
                <p className="font-bold text-olive-800 dark:text-olive-50">{preferred || 'أقرب وقت'}</p>
              </div>
              {method === 'delivery' && (
                <div className="col-span-2">
                  <p className="text-[11px] text-olive-400">العنوان</p>
                  <p className="font-bold text-olive-800 dark:text-olive-50">
                    {[area, address].filter(Boolean).join(' — ') || '—'}
                  </p>
                </div>
              )}
              <div className="col-span-2">
                <p className="text-[11px] text-olive-400">الأصناف ({arNum(cartCount)})</p>
                <p className="font-bold leading-relaxed text-olive-800 dark:text-olive-50">
                  {cart.map((l) => `${l.name} (${l.unit === 'piece' ? arNum(l.quantity) : l.quantity})`).join('، ')}
                </p>
              </div>
              {settings.show_prices && (
                <div className="col-span-2 flex items-center justify-between border-t border-olive-200 pt-2 dark:border-olive-800">
                  <span className="font-bold text-olive-600 dark:text-olive-300">الإجمالي</span>
                  <span className="text-base font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(total)}</span>
                </div>
              )}
            </div>
            {settings.notes && (
              <p className="rounded-xl bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
                {settings.notes}
              </p>
            )}
            {settings.delivery_note && method === 'delivery' && (
              <p className="rounded-xl bg-olive-50 p-3 text-[11px] leading-relaxed text-olive-600 dark:bg-olive-900/30 dark:text-olive-300">
                🚚 {settings.delivery_note}
              </p>
            )}
          </div>
        )}
      </div>

      {/* ===== الشريط السفلي ===== */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-olive-200 bg-white/95 p-3 backdrop-blur dark:border-olive-800 dark:bg-olive-950/95">
        <div className="mx-auto flex max-w-4xl items-center gap-3">
          <div className="flex-1 text-xs">
            <p className="font-bold text-olive-700 dark:text-olive-200">
              {cartCount > 0 ? `${arNum(cartCount)} صنف في السلة` : 'السلة فاضية'}
            </p>
            {settings.show_prices && cartCount > 0 && (
              <p className="text-lg font-extrabold leading-tight text-olive-800 dark:text-olive-50">
                {formatMoney(total)}
              </p>
            )}
            {!settings.show_prices && cartCount > 0 && (
              <p className="text-[11px] text-olive-400">{formatWeight(cartUnits)} · السعر عند التأكيد</p>
            )}
          </div>
          {step === 1 && (
            <button
              type="button"
              className="btn-primary"
              disabled={cartCount === 0 || belowMin}
              onClick={() => {
                setError('');
                setStep(2);
              }}
            >
              التالي ← البيانات
            </button>
          )}
          {step === 2 && (
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                ← الأصناف
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!canSubmit}
                onClick={() => {
                  setError('');
                  setStep(3);
                }}
              >
                مراجعة ←
              </button>
            </div>
          )}
          {step === 3 && (
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
                ← تعديل
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!canSubmit || submitting}
                onClick={submit}
              >
                {submitting ? 'جارٍ الإرسال…' : 'ابعت الطلب ✓'}
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
