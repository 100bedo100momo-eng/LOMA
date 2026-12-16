'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { savePrintSettingsAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import {
  DEFAULT_LABEL_SIZE,
  DEFAULT_PRINT_SETTINGS,
  buildLabelLayout,
  formatLabelDate,
  labelDimensions,
  makeZpl,
  orientationLabel,
  parsePrintSettings,
  type LabelData,
  type PrintSettings,
} from '@/lib/label';
import { loadLabelLogo, renderLabel } from '@/lib/label-render';
import { readCachedPrintSettings, writeCachedPrintSettings } from '@/lib/print-cache';

export interface LabelProduct {
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  barcode: string | null;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

function todayIso(): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}

export function LabelStudio({
  products,
  initialSettings,
}: {
  products: LabelProduct[];
  initialSettings: PrintSettings;
}) {
  const [settings, setSettings] = useState<PrintSettings>(() => parsePrintSettings(initialSettings));
  const [savedSettings, setSavedSettings] = useState<PrintSettings>(() =>
    parsePrintSettings(initialSettings)
  );
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<'studio' | 'settings'>('studio');

  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [packType, setPackType] = useState('برطمان');
  const [weight, setWeight] = useState('500 جم');
  const [lot, setLot] = useState('');
  const [productionDate, setProductionDate] = useState(todayIso());
  const [expiryDate, setExpiryDate] = useState('');
  const [ingredients, setIngredients] = useState((products[0]?.description ?? '').slice(0, 120));
  const [barcode, setBarcode] = useState(products[0]?.barcode ?? '');
  const [copies, setCopies] = useState(1);
  const [zoom, setZoom] = useState(1.5);

  const [previewUrl, setPreviewUrl] = useState('');
  const [overflow, setOverflow] = useState<string[]>([]);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [printPages, setPrintPages] = useState<string[]>([]);
  const [mounted, setMounted] = useState(false);
  const [newSize, setNewSize] = useState({ width: '60', height: '90', name: '' });

  const product = products.find((p) => p.id === productId) ?? null;
  const data: LabelData = useMemo(
    () => ({
      productName: product?.name ?? '',
      packType,
      weight,
      lot,
      productionDate,
      expiryDate,
      ingredients,
      barcode,
    }),
    [product, packType, weight, lot, productionDate, expiryDate, ingredients, barcode]
  );

  const selectedSize =
    settings.sizes.find((s) => s.id === settings.defaultSizeId) ?? settings.sizes[0] ?? DEFAULT_LABEL_SIZE;
  const dims = labelDimensions(selectedSize, settings.orientation);
  const layout = useMemo(
    () => buildLabelLayout(dims.widthMm, dims.heightMm, data, settings.orientation),
    [dims.widthMm, dims.heightMm, data, settings.orientation]
  );

  const dirty = useMemo(
    () => JSON.stringify(settings) !== JSON.stringify(savedSettings),
    [settings, savedSettings]
  );

  useEffect(() => {
    setMounted(true);
    if (new URLSearchParams(window.location.search).get('tab') === 'settings') {
      setTab('settings');
    }
  }, []);

  useEffect(() => {
    let alive = true;
    loadLabelLogo().then((img) => {
      if (alive) setLogo(img);
    });
    return () => {
      alive = false;
    };
  }, []);

  // استخدم النسخة المحلية المعلّقة (حفظ أوفلاين) إن وجدت
  useEffect(() => {
    const cached = readCachedPrintSettings();
    if (cached?.pending) {
      setSettings(cached.settings);
      setSavedSettings(cached.settings);
      setSaveState('offline');
      setMessage('إعدادات محفوظة على الجهاز — ستُزامن مع السيرفر عند عودة الاتصال.');
    } else {
      writeCachedPrintSettings(parsePrintSettings(initialSettings), false);
    }
  }, [initialSettings]);

  // المعاينة هي نفس الصورة التي ستُطبع
  useEffect(() => {
    const canvas = document.createElement('canvas');
    const result = renderLabel(canvas, data, layout, { dpi: 300, logo });
    setPreviewUrl(canvas.toDataURL('image/png'));
    setOverflow(result.overflow);
  }, [data, layout, logo]);

  const persist = useCallback(async (next: PrintSettings) => {
    setSaveState('saving');
    setMessage('جارٍ حفظ إعدادات الطباعة…');
    writeCachedPrintSettings(next, true);
    try {
      const res = await savePrintSettingsAction(next);
      const normalized = parsePrintSettings(res.settings);
      setSettings(normalized);
      setSavedSettings(normalized);
      writeCachedPrintSettings(normalized, false);
      setSaveState('saved');
      setMessage('تم حفظ إعدادات الطباعة — سارية على المعاينة والطباعة وZPL.');
    } catch (e) {
      setSaveState('offline');
      setMessage(
        e instanceof ActionError
          ? `${e.message} — الإعدادات محفوظة على الجهاز.`
          : 'تعذر الحفظ على السيرفر — الإعدادات محفوظة على الجهاز وستُزامن عند عودة الاتصال.'
      );
    }
  }, []);

  useEffect(() => {
    const retry = () => {
      const cached = readCachedPrintSettings();
      if (cached?.pending) void persist(cached.settings);
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [persist]);

  useEffect(() => {
    const reset = () => setPrintPages([]);
    window.addEventListener('afterprint', reset);
    return () => window.removeEventListener('afterprint', reset);
  }, []);

  // لو فيه حفظ معلّق من جلسة سابقة والجهاز متصل، جرّب المزامنة مرة عند الفتح
  useEffect(() => {
    const cached = readCachedPrintSettings();
    if (cached?.pending && typeof navigator !== 'undefined' && navigator.onLine) {
      void persist(cached.settings);
    }
  }, [persist]);

  const blocked = useMemo(() => {
    const list: string[] = [];
    if (!product) list.push('اختر منتجًا من المخزون');
    if (!barcode.trim()) list.push('أدخل الباركود');
    else if (!/^\d{8,20}$/.test(barcode.trim())) list.push('الباركود لازم أرقام فقط (8–20 رقمًا)');
    if (!lot.trim()) list.push('أدخل رقم التشغيلة (LOT)');
    if (!productionDate) list.push('أدخل تاريخ الإنتاج');
    if (!expiryDate) list.push('أدخل تاريخ الانتهاء');
    if (productionDate && expiryDate && expiryDate < productionDate) {
      list.push('تاريخ الانتهاء قبل تاريخ الإنتاج');
    }
    if (!packType.trim() || !weight.trim()) list.push('أدخل نوع العبوة والوزن');
    if (!ingredients.trim()) list.push('أدخل المكوّنات');
    return list;
  }, [product, barcode, lot, productionDate, expiryDate, packType, weight, ingredients]);

  const barcodeWarning =
    barcode.trim() && /^\d{8,20}$/.test(barcode.trim()) && !barcode.trim().startsWith('6224')
      ? 'تنبيه: الباركود لا يبدأ بـ 6224 — تأكد أنه باركود لوما.'
      : '';

  const copyCount = Math.min(50, Math.max(1, Math.round(Number(copies) || 1)));
  const canPrint = blocked.length === 0 && Boolean(previewUrl);

  const handlePrint = () => {
    if (!canPrint) {
      setMessage('أكمل البيانات المطلوبة قبل الطباعة.');
      return;
    }
    if (
      overflow.length > 0 &&
      !window.confirm(`فيه تحذير من عناصر قد تُقطع:\n${overflow.join('\n')}\n\nتحب تطبع برضه؟`)
    ) {
      return;
    }
    setPrintPages(Array.from({ length: copyCount }, () => previewUrl));
    window.setTimeout(() => window.print(), 120);
  };

  const addSize = () => {
    const width = Math.round(parseFloat(newSize.width) * 10) / 10;
    const height = Math.round(parseFloat(newSize.height) * 10) / 10;
    if (!(width >= 10 && width <= 300 && height >= 10 && height <= 300)) {
      setMessage('المقاس لازم يكون بين 10 و300 مم للعرض والارتفاع.');
      return;
    }
    if (settings.sizes.some((s) => s.widthMm === width && s.heightMm === height)) {
      setMessage('المقاس ده موجود بالفعل.');
      return;
    }
    const base = `s${Math.round(width * 10)}x${Math.round(height * 10)}`;
    let id = base;
    let i = 2;
    while (settings.sizes.some((s) => s.id === id)) id = `${base}-${i++}`;
    const name = newSize.name.trim() || `${width}×${height} مم`;
    const size = { id, name, widthMm: width, heightMm: height };
    setSettings((prev) => ({
      ...prev,
      sizes: [...prev.sizes, size],
      defaultSizeId: id,
    }));
    setNewSize({ width: '', height: '', name: '' });
    setMessage(`تمت إضافة المقاس ${width}×${height} مم — اضغط «حفظ الإعدادات» لتثبيته.`);
  };

  const removeSize = (id: string) => {
    if (settings.sizes.length <= 1 || id === DEFAULT_LABEL_SIZE.id) return;
    setSettings((prev) => {
      const sizes = prev.sizes.filter((s) => s.id !== id);
      const defaultSizeId = sizes.some((s) => s.id === prev.defaultSizeId)
        ? prev.defaultSizeId
        : sizes[0].id;
      return { ...prev, sizes, defaultSizeId };
    });
  };

  const resetSettings = () => {
    if (!window.confirm('إرجاع إعدادات الطباعة للمقاس الافتراضي 54×86؟')) return;
    setSettings({
      ...DEFAULT_PRINT_SETTINGS,
      sizes: [{ ...DEFAULT_LABEL_SIZE }],
    });
    setMessage('تم إرجاع الافتراضي — اضغط «حفظ الإعدادات» لتثبيته.');
  };

  const downloadZpl = () => {
    if (!canPrint) {
      setMessage('أكمل البيانات المطلوبة قبل ZPL.');
      return;
    }
    const blob = new Blob([makeZpl(layout)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    download(
      `loma-${lot || 'label'}-${dims.widthMm}x${dims.heightMm}-${settings.orientation}.zpl`,
      url
    );
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const pageStyle = `@page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }`;
  const sizeLabel = `${dims.widthMm} × ${dims.heightMm} مم · ${orientationLabel(settings.orientation)}`;

  return (
    <div dir="rtl" className="label-page">
      <header className="label-top">
        <div>
          <span className="label-brand">LOMA / PRINT</span>
          <h1>استوديو الليبلات والطباعة</h1>
          <p>مقاس حقيقي، اتجاه واحد، معاينة = طباعة، وباركود وQR قابلين للقراءة.</p>
        </div>
        <div className="label-top-actions">
          <button className={tab === 'studio' ? 'label-tab active' : 'label-tab'} onClick={() => setTab('studio')}>
            الليبل والمعاينة
          </button>
          <button className={tab === 'settings' ? 'label-tab active' : 'label-tab'} onClick={() => setTab('settings')}>
            ⚙️ إعدادات الطباعة
          </button>
        </div>
      </header>

      {message && (
        <div className={`label-notice ${saveState === 'error' ? 'error' : ''}`} role="status">
          {message}
        </div>
      )}

      {tab === 'studio' ? (
        <div className="label-grid">
          <aside className="label-panel">
            <h2>بيانات الليبل</h2>
            <label>
              المنتج
              <select
                value={productId}
                onChange={(e) => {
                  const p = products.find((x) => x.id === e.target.value);
                  setProductId(e.target.value);
                  setBarcode(p?.barcode ?? '');
                  setIngredients((p?.description ?? '').slice(0, 120));
                }}
              >
                {products.length === 0 && <option value="">لا توجد منتجات</option>}
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="label-two">
              <label>
                نوع العبوة
                <input value={packType} onChange={(e) => setPackType(e.target.value)} maxLength={30} />
              </label>
              <label>
                الوزن
                <input value={weight} onChange={(e) => setWeight(e.target.value)} maxLength={20} />
              </label>
            </div>

            <label>
              رقم التشغيلة (LOT)
              <input value={lot} onChange={(e) => setLot(e.target.value)} maxLength={40} placeholder="مثال: 2026-001" />
            </label>

            <div className="label-two">
              <label>
                تاريخ الإنتاج
                <input type="date" value={productionDate} onChange={(e) => setProductionDate(e.target.value)} />
              </label>
              <label>
                تاريخ الانتهاء
                <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
              </label>
            </div>

            <label>
              المكوّنات (سطر واحد)
              <input
                value={ingredients}
                onChange={(e) => setIngredients(e.target.value)}
                maxLength={120}
                placeholder="خضروات طازجة، ماء، ملح، خل"
              />
            </label>

            <label>
              الباركود
              <input
                value={barcode}
                onChange={(e) => setBarcode(e.target.value.replace(/\s+/g, ''))}
                maxLength={20}
                inputMode="numeric"
                dir="ltr"
                placeholder="6224…"
              />
            </label>
            {barcodeWarning && <p className="label-warn-inline">{barcodeWarning}</p>}

            <div className="label-settings-row">
              <label>
                المقاس
                <select
                  value={selectedSize.id}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, defaultSizeId: e.target.value }))
                  }
                >
                  {settings.sizes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.widthMm}×{s.heightMm})
                    </option>
                  ))}
                </select>
              </label>
              <div className="label-orient">
                <span>الاتجاه</span>
                <div>
                  <button
                    type="button"
                    className={settings.orientation === 'portrait' ? 'chosen' : ''}
                    onClick={() => setSettings((prev) => ({ ...prev, orientation: 'portrait' }))}
                  >
                    بالطول
                  </button>
                  <button
                    type="button"
                    className={settings.orientation === 'landscape' ? 'chosen' : ''}
                    onClick={() => setSettings((prev) => ({ ...prev, orientation: 'landscape' }))}
                  >
                    بالعرض
                  </button>
                </div>
              </div>
            </div>

            <div className="label-copies">
              <label>
                عدد النسخ
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={copies}
                  onChange={(e) => setCopies(Number(e.target.value))}
                />
              </label>
              <button type="button" className="label-btn" onClick={() => setTab('settings')}>
                + إضافة مقاس
              </button>
            </div>

            {dirty && (
              <button
                type="button"
                className="label-save"
                onClick={() => void persist(settings)}
                disabled={saveState === 'saving'}
              >
                {saveState === 'saving' ? 'جارٍ الحفظ…' : '💾 حفظ إعدادات الطباعة'}
              </button>
            )}
          </aside>

          <section className="label-work">
            <div className="label-work-head">
              <div>
                <strong>{sizeLabel}</strong>
                <span>
                  {formatLabelDate(productionDate)} → {formatLabelDate(expiryDate)}
                </span>
                {dirty && <span className="label-dirty">● تغييرات غير محفوظة</span>}
              </div>
              <div className="label-zoom">
                <span>تكبير</span>
                {[1, 1.5, 2, 2.5].map((z) => (
                  <button key={z} className={zoom === z ? 'chosen' : ''} onClick={() => setZoom(z)}>
                    {z * 100}%
                  </button>
                ))}
              </div>
            </div>

            <div className={`label-preview-wrap ${overflow.length ? 'has-overflow' : ''}`}>
              {previewUrl ? (
                <img
                  className="label-preview-img"
                  src={previewUrl}
                  alt="معاينة الليبل"
                  style={{ width: `${dims.widthMm * zoom}mm`, height: `${dims.heightMm * zoom}mm` }}
                />
              ) : (
                <p>جارٍ تجهيز المعاينة…</p>
              )}
            </div>

            {overflow.length > 0 && (
              <div className="label-alert" role="alert">
                <strong>⚠️ تحذير قبل الطباعة</strong>
                <ul>
                  {overflow.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {blocked.length > 0 && (
              <div className="label-alert">
                <strong>أكمل البيانات:</strong>
                <ul>
                  {blocked.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="label-actions">
              <button className="label-print" onClick={handlePrint} disabled={!canPrint}>
                🖨 طباعة {copyCount} نسخة
              </button>
              <button className="label-btn" onClick={() => previewUrl && download(`loma-${lot || 'label'}-${dims.widthMm}x${dims.heightMm}.png`, previewUrl)} disabled={!previewUrl}>
                ⬇️ تنزيل PNG (300DPI)
              </button>
              <button className="label-btn" onClick={downloadZpl} disabled={!canPrint}>
                ♨ تنزيل ZPL
              </button>
            </div>
            <p className="label-foot">
              المعاينة نفس الصورة المطبوعة (PNG بدقة 300DPI). الباركود Code128 والأرقام تحته، وQR كلاهما
              يُولَّد من نفس رقم الباركود. ZPL بنفس المقاس والاتجاه.
            </p>
          </section>
        </div>
      ) : (
        <section className="label-settings">
          <div className="label-settings-head">
            <div>
              <h2>⚙️ إعدادات الطباعة</h2>
              <p>
                المقاس الافتراضي <strong>54×86 مم</strong>، وأي مقاس تضيفه هنا يُستخدم في المعاينة
                والطباعة وZPL بدون تعديل كود. الإعدادات تُحفظ في إعدادات التطبيق وتُخزَّن محليًا
                للعمل بدون إنترنت.
              </p>
            </div>
            <span className="label-chip">{sizeLabel}</span>
          </div>

          <div className="label-settings-grid">
            <div className="label-panel">
              <h3>المقاسات المتاحة</h3>
              <ul className="label-size-list">
                {settings.sizes.map((s) => (
                  <li key={s.id} className={s.id === settings.defaultSizeId ? 'chosen' : ''}>
                    <label>
                      <input
                        type="radio"
                        name="default-size"
                        checked={s.id === settings.defaultSizeId}
                        onChange={() =>
                          setSettings((prev) => ({ ...prev, defaultSizeId: s.id }))
                        }
                      />
                      <span>
                        <strong>{s.name}</strong>
                        <small>
                          {s.widthMm} × {s.heightMm} مم
                          {s.id === DEFAULT_LABEL_SIZE.id ? ' · الافتراضي' : ''}
                        </small>
                      </span>
                    </label>
                    {s.id !== DEFAULT_LABEL_SIZE.id && settings.sizes.length > 1 && (
                      <button
                        type="button"
                        className="label-remove"
                        onClick={() => removeSize(s.id)}
                        aria-label={`حذف ${s.name}`}
                      >
                        حذف
                      </button>
                    )}
                  </li>
                ))}
              </ul>

              <h3>إضافة مقاس جديد</h3>
              <div className="label-two">
                <label>
                  العرض (مم)
                  <input
                    type="number"
                    min={10}
                    max={300}
                    value={newSize.width}
                    onChange={(e) => setNewSize((v) => ({ ...v, width: e.target.value }))}
                  />
                </label>
                <label>
                  الطول (مم)
                  <input
                    type="number"
                    min={10}
                    max={300}
                    value={newSize.height}
                    onChange={(e) => setNewSize((v) => ({ ...v, height: e.target.value }))}
                  />
                </label>
              </div>
              <label>
                اسم المقاس (اختياري)
                <input
                  value={newSize.name}
                  maxLength={40}
                  placeholder="مثال: ليبل كبير"
                  onChange={(e) => setNewSize((v) => ({ ...v, name: e.target.value }))}
                />
              </label>
              <button type="button" className="label-btn label-add" onClick={addSize}>
                ＋ إضافة المقاس
              </button>
            </div>

            <div className="label-panel">
              <h3>الاتجاه</h3>
              <div className="label-orient big">
                <div>
                  <button
                    type="button"
                    className={settings.orientation === 'portrait' ? 'chosen' : ''}
                    onClick={() => setSettings((prev) => ({ ...prev, orientation: 'portrait' }))}
                  >
                    ↕ بالطول (Portrait)
                  </button>
                  <button
                    type="button"
                    className={settings.orientation === 'landscape' ? 'chosen' : ''}
                    onClick={() => setSettings((prev) => ({ ...prev, orientation: 'landscape' }))}
                  >
                    ↔ بالعرض (Landscape)
                  </button>
                </div>
              </div>
              <p className="label-note">
                الاتجاه يُطبَّق فورًا على التصميم والمعاينة والطباعة وZPL. لاحظ أن المقاس الفعلي
                يصبح {settings.orientation === 'landscape' ? `${selectedSize.heightMm}×${selectedSize.widthMm}` : `${selectedSize.widthMm}×${selectedSize.heightMm}`} مم.
              </p>

              <h3>ملاحظات</h3>
              <ul className="label-notes">
                <li>المقاس الافتراضي 54×86 مم ثابت في كل مكان، ويمكن إضافة حتى 20 مقاسًا.</li>
                <li>الأشرطة الخضراء/الصفراء/الحمراء تُطبع كصورة، مع print-color-adjust: exact.</li>
                <li>حفظ الإعدادات يحتاج اتصالًا؛ ولو انقطع تُحفظ على الجهاز وتُزامن تلقائيًا.</li>
              </ul>

              <div className="label-settings-actions">
                <button
                  type="button"
                  className="label-print"
                  onClick={() => void persist(settings)}
                  disabled={saveState === 'saving' || !dirty}
                >
                  {saveState === 'saving' ? 'جارٍ الحفظ…' : '💾 حفظ الإعدادات'}
                </button>
                <button type="button" className="label-btn" onClick={resetSettings}>
                  ↺ إرجاع 54×86
                </button>
              </div>
              {saveState === 'offline' && (
                <p className="label-warn-inline">
                  محفوظة محليًا — هتُزامن تلقائيًا أول ما الإنترنت يرجع.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* صورة الطباعة — portal مباشرة في body حتى لا تطبع واجهة التطبيق أو صفحات فارغة */}
      {mounted &&
        createPortal(
          <div id="label-print-root" className="label-print-root" aria-hidden="true">
            <style>{pageStyle}</style>
            {printPages.map((src, i) => (
              <div
                className="label-print-page"
                key={i}
                style={{ width: `${dims.widthMm}mm`, height: `${dims.heightMm}mm` }}
              >
                <img src={src} alt="" />
              </div>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
