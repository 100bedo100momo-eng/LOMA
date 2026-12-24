'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { savePrintSettingsAction, updateProductLabelAction } from '@/lib/actions';
import { updateProductLabelSchema } from '@/lib/validation';
import { ActionError } from '@/lib/errors';
import {
  DEFAULT_LABEL_SIZE,
  DEFAULT_PRINT_SETTINGS,
  LABEL_ORIENTATION,
  MAX_SAFE_OFFSET_MM,
  SECOND_LABEL_SIZE,
  buildLabelLayout,
  formatLabelDate,
  labelDimensions,
  makeRawTest,
  makeTsplBitmap,
  makeZpl,
  makeZplBitmap,
  parsePrintSettings,
  preflightPrint,
  zplPageSize,
  type CommandLanguage,
  type LabelData,
  type LabelDpi,
  type MediaType,
  type PrinterProfile,
  type PrintSettings,
  type SensorType,
} from '@/lib/label';
import { loadLabelLogo, renderLabel } from '@/lib/label-render';
import { canvasToMonochrome } from '@/lib/label-raster';
import { renderTestSheet } from '@/lib/label-tests';
import { createPrintJob, openPrintPage, printPageUrl, type LabelJobKind } from '@/lib/label-job';
import { readCachedPrintSettings, writeCachedPrintSettings } from '@/lib/print-cache';
import { isChecklistConfirmed } from '@/lib/print-checklist';
import { logPrint } from '@/lib/print-log';
import { getLastPrintEngine, setLastPrintEngine } from '@/lib/print-engine';
import {
  BridgeUnavailableError,
  checkBridge,
  commandToBase64,
  formatBytes,
  getBridgeToken,
  sendRawJob,
  setBridgeToken,
} from '@/lib/print-bridge';
import { PrintChecklistDialog } from '@/components/PrintChecklistDialog';

export interface LabelProduct {
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  barcode: string | null;
  label_ingredients: string | null;
  label_pack_type: string | null;
  label_weight: string | null;
}

/** بيانات الليبل المحفوظة على المنتج — الافتراضي للعرض فقط لو لم تُحفظ بعد */
function productLabelForm(p: LabelProduct | null | undefined) {
  return {
    packType: p?.label_pack_type || 'برطمان',
    weight: p?.label_weight || '500 جم',
    // لو المكونات لم تُحفظ بعد نعرض وصف المنتج القديم كما كان (بدون كتابة في القاعدة)
    ingredients: (p?.label_ingredients ?? p?.description ?? '').slice(0, 160),
    barcode: p?.barcode ?? '',
  };
}

function errorText(e: unknown, fallback: string): string {
  if (e && typeof e === 'object' && 'issues' in e) {
    const first = (e as { issues: { message?: string }[] }).issues[0];
    if (first?.message) return first.message;
  }
  return e instanceof Error ? e.message : fallback;
}

/** عدّاد رقمي بسيط يتحرك للقيمة الجديدة — يتوقف فورًا مع prefers-reduced-motion */
function useTweenNumber(target: number, ms = 260): number {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      current.current = target;
      setValue(target);
      return;
    }
    const from = current.current;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      current.current = from + (target - from) * eased;
      setValue(Math.round(current.current));
      if (k < 1) frame = requestAnimationFrame(step);
      else current.current = target;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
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
  canSaveProduct = false,
}: {
  products: LabelProduct[];
  initialSettings: PrintSettings;
  /** المالك فقط يحفظ بيانات المنتج (نفس صلاحية تعديل المنتج) — التحقق الفعلي على السيرفر */
  canSaveProduct?: boolean;
}) {
  const [settings, setSettings] = useState<PrintSettings>(() => parsePrintSettings(initialSettings));
  const [savedSettings, setSavedSettings] = useState<PrintSettings>(() =>
    parsePrintSettings(initialSettings)
  );
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<'studio' | 'settings'>('studio');

  // قائمة الأصناف محلية حتى تظهر القيم المحفوظة فورًا بعد الحفظ بدون إعادة تحميل
  const [catalog, setCatalog] = useState<LabelProduct[]>(products);
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const initialForm = productLabelForm(products[0]);
  const [packType, setPackType] = useState(initialForm.packType);
  const [weight, setWeight] = useState(initialForm.weight);
  const [lot, setLot] = useState('');
  const [productionDate, setProductionDate] = useState(todayIso());
  const [expiryDate, setExpiryDate] = useState('');
  const [ingredients, setIngredients] = useState(initialForm.ingredients);
  const [barcode, setBarcode] = useState(initialForm.barcode);
  const [productSaving, setProductSaving] = useState(false);
  const [copies, setCopies] = useState(1);
  const [zoom, setZoom] = useState(1.5);

  const [previewUrl, setPreviewUrl] = useState('');
  const [overflow, setOverflow] = useState<string[]>([]);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [newSize, setNewSize] = useState({ width: '60', height: '90', name: '' });
  const [previewBusy, setPreviewBusy] = useState(false);
  const [printState, setPrintState] = useState<'idle' | 'preparing' | 'sent'>('idle');
  const [toast, setToast] = useState('');
  const [checklistOpen, setChecklistOpen] = useState(false);
  const pendingPrint = useRef(false);
  const printGuard = useRef(false);
  const [bridgeToken, setBridgeTokenState] = useState('');
  const [rawState, setRawState] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle');
  const [rawMessage, setRawMessage] = useState('');
  const [lastEngine, setLastEngine] = useState<ReturnType<typeof getLastPrintEngine>>(null);

  const product = catalog.find((p) => p.id === productId) ?? null;
  const productForm = productLabelForm(product);
  const productDirty =
    !!product &&
    (packType.trim() !== productForm.packType ||
      weight.trim() !== productForm.weight ||
      ingredients.trim() !== productForm.ingredients.trim() ||
      barcode.trim() !== productForm.barcode.trim());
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
  const dims = labelDimensions(selectedSize, LABEL_ORIENTATION);
  const tweenW = useTweenNumber(dims.widthMm);
  const tweenH = useTweenNumber(dims.heightMm);
  const layout = useMemo(
    () => buildLabelLayout(dims.widthMm, dims.heightMm, data, LABEL_ORIENTATION),
    [dims.widthMm, dims.heightMm, data, LABEL_ORIENTATION]
  );

  const dirty = useMemo(
    () => JSON.stringify(settings) !== JSON.stringify(savedSettings),
    [settings, savedSettings]
  );

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'settings') {
      setTab('settings');
    }
    setBridgeTokenState(getBridgeToken());
    setLastEngine(getLastPrintEngine());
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

  // المعاينة هي نفس الصورة التي ستُطبع — debounce بسيط حتى لا نعيد الرسم مع كل حرف
  useEffect(() => {
    let cancelled = false;
    setPreviewBusy(true);
    const timer = window.setTimeout(() => {
      const canvas = document.createElement('canvas');
      const result = renderLabel(canvas, data, layout, { dpi: 300, logo });
      if (cancelled) return;
      setPreviewUrl(canvas.toDataURL('image/png'));
      setOverflow(result.overflow);
      setPreviewBusy(false);
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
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
    const reset = () => {
      printGuard.current = false;
      setPrintState('idle');
    };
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

  /** فحص ما قبل الطباعة: المقاس المحفوظ، الإزاحة، عرض الرأس، والعناصر خارج الإطار */
  const preflight = useMemo(() => {
    const savedSize =
      savedSettings.sizes.find((s) => s.id === savedSettings.defaultSizeId) ?? savedSettings.sizes[0] ?? null;
    return preflightPrint({
      jobWidthMm: dims.widthMm,
      jobHeightMm: dims.heightMm,
      savedWidthMm: savedSize?.widthMm ?? null,
      savedHeightMm: savedSize?.heightMm ?? null,
      savedOrientation: LABEL_ORIENTATION,
      dirty: false,
      offsetXMm: settings.printer.offsetXMm,
      offsetYMm: settings.printer.offsetYMm,
      printableWidthMm: settings.printer.printableWidthMm,
      overflow: [],
    });
  }, [dims.widthMm, dims.heightMm, savedSettings, settings.printer.offsetXMm, settings.printer.offsetYMm, settings.printer.printableWidthMm]);

  const canPrint = blocked.length === 0 && preflight.blockers.length === 0 && Boolean(previewUrl);

  // عرض الليبل > عرض الرأس صار «منع طباعة» في preflight (لا تحذير فقط)
  const warnings = useMemo(() => [...new Set(overflow)], [overflow]);


  /**
   * حفظ بيانات الليبل على المنتج نفسه. الصلاحية والملكية يتحققان على السيرفر؛
   * التحقق هنا للرسالة السريعة فقط.
   */
  const saveProductLabel = async () => {
    if (!product || productSaving) return;
    const payload = {
      product_id: product.id,
      label_ingredients: ingredients.trim() || null,
      label_pack_type: packType.trim() || null,
      label_weight: weight.trim() || null,
      barcode: barcode.trim() || null,
    };
    const checked = updateProductLabelSchema.safeParse(payload);
    if (!checked.success) {
      setMessage(checked.error.issues[0]?.message ?? 'بيانات غير صحيحة');
      return;
    }
    setProductSaving(true);
    setMessage('');
    try {
      await updateProductLabelAction(checked.data);
      setCatalog((prev) =>
        prev.map((p) =>
          p.id === product.id
            ? {
                ...p,
                label_ingredients: payload.label_ingredients,
                label_pack_type: payload.label_pack_type,
                label_weight: payload.label_weight,
                barcode: payload.barcode,
              }
            : p
        )
      );
      setToast('✅ اتحفظ — بيانات الليبل اتسجلت على المنتج');
      window.setTimeout(() => setToast(''), 2200);
    } catch (e) {
      setMessage(errorText(e, 'تعذر حفظ بيانات المنتج'));
    } finally {
      setProductSaving(false);
    }
  };

  /** فتح صفحة طباعة مستقلة — مهمة قصيرة العمر في localStorage، بلا طلب سيرفر */
  const launchPrint = useCallback(() => {
    if (!canPrint || printGuard.current) return;
    printGuard.current = true;
    setPrintState('preparing');
    setMessage('');
    try {
      const id = createPrintJob({
        kind: 'label',
        copies: copyCount,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        orientation: LABEL_ORIENTATION,
        printer: settings.printer,
        data,
        png: previewUrl || undefined,
      });
      logPrint('studio', 'print-click', {
        id,
        path: 'chrome-raster',
        copies: copyCount,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        rotate180: settings.printer.rotate180,
        printer: settings.printer.printerName || '(default)',
      });
      setLastPrintEngine({
        engine: 'raster',
        at: Date.now(),
        printer: settings.printer.printerName || '(default)',
        detail: `label · ${dims.widthMm}×${dims.heightMm}mm · ${copyCount} نسخة · ${settings.printer.rotate180 ? 'مقلوب 180°' : 'عادي'} · مسار: Chrome raster`,
      });
      setLastEngine(getLastPrintEngine());
      if (!openPrintPage(id, true)) {
        setMessage('منع المتصفح فتح تبويب جديد — سيتم فتح صفحة الطباعة في نفس التبويب.');
        window.location.href = printPageUrl(id, true);
        return;
      }
      setPrintState('sent');
      setToast('✅ أُرسل إلى طباعة الليبل');
      window.setTimeout(() => setToast(''), 2200);
      window.setTimeout(() => {
        printGuard.current = false;
        setPrintState('idle');
      }, 2500);
    } catch (e) {
      printGuard.current = false;
      setPrintState('idle');
      setMessage(e instanceof Error ? e.message : 'تعذر تجهيز مهمة الطباعة.');
    }
  }, [canPrint, copyCount, dims.widthMm, dims.heightMm, LABEL_ORIENTATION, settings.printer, data]);

  const handlePrint = useCallback(() => {
    if (preflight.blockers.length > 0) {
      setMessage('الطباعة متوقفة — صحّح الأسباب الموضحة تحت المعاينة أولًا.');
      logPrint('studio', 'preflight-blocked', { blockers: preflight.blockers });
      return;
    }
    if (!canPrint) {
      setMessage('أكمل البيانات المطلوبة قبل الطباعة.');
      return;
    }
    if (printGuard.current) return;
    if (warnings.length > 0 && !window.confirm(`فيه تحذير قبل الطباعة:\n${warnings.join('\n')}\n\nتحب تطبع برضه؟`)) {
      return;
    }
    if (!isChecklistConfirmed()) {
      pendingPrint.current = true;
      setChecklistOpen(true);
      return;
    }
    launchPrint();
  }, [canPrint, warnings, launchPrint, preflight.blockers]);

  // اختصار الكاشير: Ctrl+P / Cmd+P يفتح مسار الطباعة الصحيح بدل طباعة واجهة التطبيق
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePrint]);

  const updatePrinter = (patch: Partial<PrinterProfile>) =>
    setSettings((prev) => ({ ...prev, printer: { ...prev.printer, ...patch } }));

  const launchTestJob = async (kind: LabelJobKind, count = 1) => {
    try {
      // اللقطة تُرسم مرة واحدة هنا ثم تُعاد استخدامها في صفحة الطباعة (وتعمل أوفلاين)
      let png: string | undefined;
      if (kind === 'doctor' || kind === 'ruler' || kind === 'barcode') {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => window.setTimeout(resolve, 2500)),
        ]);
        const canvas = document.createElement('canvas');
        renderTestSheet(canvas, kind, {
          widthMm: dims.widthMm,
          heightMm: dims.heightMm,
          dpi: 300,
          dateLabel: formatLabelDate(new Date().toISOString().slice(0, 10)),
          sizeLabel: `${dims.widthMm}×${dims.heightMm} مم`,
          value: '6224000000001',
        });
        png = canvas.toDataURL('image/png');
      }
      const id = createPrintJob({
        kind,
        copies: count,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        orientation: LABEL_ORIENTATION,
        printer: settings.printer,
        value: '6224000000001',
        png,
      });
      logPrint('studio', 'test-print-click', { kind, id, path: 'chrome-raster', rotate180: settings.printer.rotate180 });
      setLastPrintEngine({
        engine: 'raster',
        at: Date.now(),
        printer: settings.printer.printerName || '(default)',
        detail: `${kind} · ${dims.widthMm}×${dims.heightMm}mm`,
      });
      setLastEngine(getLastPrintEngine());
      if (!openPrintPage(id, true)) window.location.href = printPageUrl(id, true);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'تعذر فتح شيت الاختبار.');
    }
  };

  const saveBridgeToken = () => {
    setBridgeToken(bridgeToken);
    setRawMessage(bridgeToken.trim() ? 'تم حفظ رمز الجسر على هذا الجهاز فقط.' : 'تم مسح رمز الجسر.');
  };

  const checkBridgeNow = async () => {
    setRawState('idle');
    setRawMessage('جارٍ فحص الجسر…');
    try {
      const health = await checkBridge(settings.printer.bridgeUrl);
      setRawMessage(
        `الجسر متاح — ${health.printer || 'بدون اسم طابعة'} · ${health.platform} · ${health.version}`
      );
      logPrint('studio', 'bridge-ok', health);
    } catch (e) {
      setRawMessage(e instanceof Error ? e.message : 'الجسر غير متاح.');
    }
  };

  const sendRaw = async (mode: 'test' | 'label') => {
    if (!settings.printer.rawBridgeEnabled) {
      setRawState('error');
      setRawMessage('الطباعة الخام غير مفعّلة — فعّل الجسر المحلي أولًا. طباعة المتصفح تعمل كالمعتاد.');
      return;
    }
    // اختبار الطابعة الخام يحتاج TSPL/ZPL. الليبل المباشر يُرسل دائمًا كـ TSPL BITMAP (أو ZPL لو اخترته)
    if (mode === 'test' && settings.printer.commandLanguage === 'raster') {
      setRawState('error');
      setRawMessage('اختر TSPL أو ZPL في ملف الطابعة. Raster لا يرسل أوامر خام.');
      return;
    }
    if (!settings.printer.printerName.trim()) {
      setRawState('error');
      setRawMessage('اكتب اسم الطابعة كما يظهر في Windows.');
      return;
    }
    if (mode === 'label' && !canPrint) {
      setRawState('error');
      setRawMessage(
        preflight.blockers.length > 0
          ? 'الطباعة متوقفة — صحّح الأسباب الموضحة تحت المعاينة أولًا.'
          : 'أكمل بيانات الليبل أولًا.'
      );
      return;
    }
    setRawState('sending');
    setRawMessage('');
    try {
      const language = settings.printer.commandLanguage === 'zpl' ? 'zpl' : 'tspl';
      if (mode === 'label') {
        // فحص الجسر قبل أي إرسال: لو مش شغال نرجّع المستخدم لمسار المتصفح برسالة واضحة
        const health = await checkBridge(settings.printer.bridgeUrl);
        if (health.platform.includes('dry-run')) {
          throw new Error(
            'الجسر شغّال في وضع التجربة (dry-run) — لن يُرسل أي شيء للطابعة. شغّله على Windows بدون --dry-run.'
          );
        }
      }
      let command = '';
      if (mode === 'test') {
        command = makeRawTest(dims.widthMm, dims.heightMm, settings.printer, barcode || '6224000000001');
      } else {
        const canvas = document.createElement('canvas');
        renderLabel(canvas, data, layout, { dpi: settings.printer.dpi, logo });
        const bitmap = canvasToMonochrome(canvas);
        command =
          language === 'zpl'
            ? makeZplBitmap(layout, settings.printer, bitmap, copyCount)
            : makeTsplBitmap(layout, settings.printer, bitmap, copyCount);
      }
      const job = await sendRawJob(settings.printer.bridgeUrl, bridgeToken, {
        printerName: settings.printer.printerName,
        language,
        dataBase64: commandToBase64(command),
      });
      if (job.result === 'dry-run') {
        throw new Error('الجسر سجّل المهمة في وضع التجربة فقط — لم تُرسل للطابعة.');
      }
      setRawState('ok');
      setRawMessage(
        `✅ تم إرسال الليبل مباشرة إلى ${job.printer} — ${copyCount} نسخة · ${formatBytes(job.bytes)} · ${job.id}`
      );
      setLastPrintEngine({
        engine: language === 'zpl' ? 'raw-zpl' : 'raw-tspl',
        at: Date.now(),
        printer: job.printer,
        detail: `${mode === 'label' ? 'ليبل' : 'اختبار خام'} · ${formatBytes(job.bytes)} · ${job.id} · مسار: الجسر (bridge)${settings.printer.rotate180 ? ' · مقلوب 180°' : ''}`,
      });
      setLastEngine(getLastPrintEngine());
      logPrint('studio', 'raw-sent', job);
    } catch (e) {
      setRawState('error');
      const message =
        e instanceof BridgeUnavailableError
          ? `${e.message} — الطباعة المباشرة متوقفة. اضغط «🖨 طباعة من المتصفح (احتياطي)» للطباعة بالمتصفح.`
          : e instanceof Error
            ? e.message
            : 'فشل إرسال الطباعة الخام.';
      setRawMessage(message);
      logPrint('studio', 'raw-error', message);
    }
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
    if (settings.sizes.length <= 1) return;
    setSettings((prev) => {
      const sizes = prev.sizes.filter((s) => s.id !== id);
      const defaultSizeId = sizes.some((s) => s.id === prev.defaultSizeId)
        ? prev.defaultSizeId
        : sizes[0].id;
      return { ...prev, sizes, defaultSizeId };
    });
  };

  const resetSettings = () => {
    if (!window.confirm('إرجاع إعدادات الطباعة للمقاس الافتراضي 80×60 مم والمقاس 4×5 سم؟')) return;
    setSettings({
      ...DEFAULT_PRINT_SETTINGS,
      sizes: [{ ...DEFAULT_LABEL_SIZE }, { ...SECOND_LABEL_SIZE }],
    });
    setMessage('تم إرجاع الافتراضي — اضغط «حفظ الإعدادات» لتثبيته.');
  };

  const downloadZpl = () => {
    if (!canPrint) {
      setMessage('أكمل البيانات المطلوبة قبل ZPL.');
      return;
    }
    const blob = new Blob([makeZpl(layout, settings.printer)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    download(
      `loma-${lot || 'label'}-${dims.widthMm}x${dims.heightMm}-landscape.zpl`,
      url
    );
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const sizeLabel = `${dims.widthMm} × ${dims.heightMm} مم`;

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
                  const p = catalog.find((x) => x.id === e.target.value);
                  const form = productLabelForm(p);
                  setProductId(e.target.value);
                  setPackType(form.packType);
                  setWeight(form.weight);
                  setIngredients(form.ingredients);
                  setBarcode(form.barcode);
                }}
              >
                {catalog.length === 0 && <option value="">لا توجد منتجات</option>}
                {catalog.map((p) => (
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
                maxLength={160}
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

            {product && productDirty && (
              <div className="label-product-save">
                <span className="label-dirty">● بيانات المنتج تغيّرت</span>
                {canSaveProduct ? (
                  <button
                    type="button"
                    className="label-save"
                    onClick={() => void saveProductLabel()}
                    disabled={productSaving}
                  >
                    {productSaving ? 'جارٍ الحفظ…' : '💾 حفظ بيانات المنتج'}
                  </button>
                ) : (
                  <small>حفظ بيانات المنتج للمالك فقط.</small>
                )}
              </div>
            )}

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

            <div className={`label-preview-wrap ${warnings.length ? 'has-overflow' : ''}`}>
              {previewUrl ? (
                <div
                  className="label-preview-frame"
                  style={{ width: `${dims.widthMm * zoom}mm`, height: `${dims.heightMm * zoom}mm` }}
                >
                  <img
                    className="label-preview-img"
                    src={previewUrl}
                    alt="معاينة الليبل"
                    style={{ width: '100%', height: '100%' }}
                  />
                  {/* حدود الليبل الفعلية */}
                  <span className="label-bounds" aria-hidden="true" />
                  {/* المنطقة الآمنة: 2 مم من كل حافة — المحتوى المهم لازم يكون داخلها */}
                  <span className="label-safe" aria-hidden="true" />
                  <span className="label-dims-tag" aria-hidden="true">
                    {tweenW}×{tweenH} مم
                  </span>
                </div>
              ) : (
                <div
                  className="label-skeleton"
                  role="status"
                  aria-label="جارٍ تجهيز المعاينة"
                  style={{ width: `${dims.widthMm * zoom}mm`, height: `${dims.heightMm * zoom}mm` }}
                />
              )}
              {previewBusy && (
                <span className="label-preview-busy" role="status">
                  <span className="label-spin dark" /> تحديث المعاينة
                </span>
              )}
            </div>

            {preflight.blockers.length > 0 && (
              <div className="label-alert label-alert-block" role="alert">
                <strong>⛔ الطباعة متوقفة — الأسباب:</strong>
                <ul>
                  {preflight.blockers.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="label-alert" role="alert">
                <strong>⚠️ تحذير قبل الطباعة</strong>
                <ul>
                  {warnings.map((item) => (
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
              <button
                type="button"
                className="label-print"
                onClick={() => void sendRaw('label')}
                disabled={!canPrint || rawState === 'sending'}
                aria-busy={rawState === 'sending'}
                title="يرسل الليبل مباشرة للطابعة عبر الجسر المحلي — بدون نافذة كروم"
              >
                {rawState === 'sending' ? '⏳ جارٍ الإرسال للطابعة…' : `⚡ طباعة مباشرة (${copyCount} نسخة)`}
              </button>
              <button
                className={`label-btn print-${printState}`}
                onClick={handlePrint}
                disabled={!canPrint || printState === 'preparing'}
                aria-busy={printState === 'preparing'}
                title="احتياطي: يفتح صفحة الطباعة في المتصفح (لازم قائمة التحقق)"
              >
                {printState === 'preparing' ? (
                  <>
                    <span className="label-spin" /> جارٍ تجهيز الطباعة…
                  </>
                ) : printState === 'sent' ? (
                  <>✅ أُرسل للطباعة</>
                ) : (
                  <>🖨 طباعة من المتصفح (احتياطي)</>
                )}
              </button>
              <button
                className="label-btn"
                onClick={() => {
                  if (!previewUrl) return;
                  download(`loma-${lot || 'label'}-${dims.widthMm}x${dims.heightMm}.png`, previewUrl);
                  logPrint('studio', 'png-download', { path: 'png', widthMm: dims.widthMm, heightMm: dims.heightMm });
                  setLastPrintEngine({
                    engine: 'png',
                    at: Date.now(),
                    printer: settings.printer.printerName || '(default)',
                    detail: `PNG ${dims.widthMm}×${dims.heightMm}mm · 300DPI · افتحه واطبعه بمقاس 100% بدون هوامش`,
                  });
                  setLastEngine(getLastPrintEngine());
                }}
                disabled={!previewUrl}
              >
                ⬇️ تنزيل PNG للطباعة من Windows (300DPI)
              </button>
              <button className="label-btn" onClick={downloadZpl} disabled={!canPrint}>
                ♨ تنزيل ZPL
              </button>
              <Link className="label-btn" href="/labels/print-doctor" target="_blank">
                🩺 طبيب الطباعة
              </Link>
            </div>
            {rawMessage && (
              <p className={rawState === 'error' ? 'label-warn-inline' : 'label-note'} role="status">
                {rawMessage}
              </p>
            )}
            <p className="label-foot">
              الطباعة تفتح صفحة مستقلة فيها الليبل فقط (بدون واجهة التطبيق)، وتنتظر فك تشفير الصورة
              والخطوط قبل <code>window.print()</code>. اختصار الكاشير: <kbd>Ctrl</kbd> + <kbd>P</kbd>.
              {lastEngine && (
                <> آخر محرك: <strong>{lastEngine.engine}</strong> — {lastEngine.printer}.</>
              )}
            </p>
          </section>
        </div>
      ) : (
        <section className="label-settings">
          <div className="label-settings-head">
            <div>
              <h2>⚙️ إعدادات الطباعة</h2>
              <p>
                المقاس الافتراضي <strong>80×60 مم</strong> (والثاني 4×5 سم = 40×50 مم)، وأي مقاس تضيفه هنا يُستخدم في المعاينة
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
                    {settings.sizes.length > 1 && (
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
              <h3>ملاحظات</h3>
              <ul className="label-notes">
                <li>المقاس الافتراضي 80×60 مم، ويمكن إضافة حتى 20 مقاسًا. أي مقاس تقدر تحذفه — 54×86 لم يعد مفروضًا.</li>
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
                  ↺ إرجاع الافتراضي
                </button>
              </div>
              {saveState === 'offline' && (
                <p className="label-warn-inline">
                  محفوظة محليًا — هتُزامن تلقائيًا أول ما الإنترنت يرجع.
                </p>
              )}
            </div>
          </div>

          {/* ملف الطابعة — عقد BarTender: المقاس والـDPI ولغة الأوامر والوسائط والإزاحات */}
          <div className="label-panel label-printer-panel">
            <div className="label-profile-head">
              <div>
                <h3>🖨 ملف الطابعة (Printer Profile)</h3>
                <p className="label-note" style={{ marginTop: 0 }}>
                  المقاس الفعلي يأتي من stock التعريف في Windows. لو موديل الطابعة غير معروف، اقرأه من
                  الملصق أسفل الجهاز أو من اسم التعريف، واترك لغة الأوامر <strong>Raster</strong> حتى تتأكد.
                  لا تفترض ZPL: معظم Xprinter يتكلم TSPL.
                </p>
              </div>
              <span className="label-chip">
                {settings.printer.dpi} DPI · {settings.printer.commandLanguage.toUpperCase()}
              </span>
            </div>

            <div className="label-profile-grid">
              <label>
                اسم الطابعة في Windows
                <input
                  value={settings.printer.printerName}
                  maxLength={80}
                  placeholder="مثال: Xprinter XP-365B"
                  onChange={(e) => updatePrinter({ printerName: e.target.value })}
                />
              </label>
              <label>
                الموديل (من الملصق/التعريف)
                <input
                  value={settings.printer.model}
                  maxLength={80}
                  placeholder="اكتبه كما هو على الجهاز"
                  onChange={(e) => updatePrinter({ model: e.target.value })}
                />
              </label>
              <label>
                الدقة (DPI)
                <select
                  value={settings.printer.dpi}
                  onChange={(e) => updatePrinter({ dpi: Number(e.target.value) as LabelDpi })}
                >
                  <option value={203}>203 DPI (8 dots/mm)</option>
                  <option value={300}>300 DPI (11.8 dots/mm)</option>
                </select>
              </label>
              <label>
                لغة الأوامر
                <select
                  value={settings.printer.commandLanguage}
                  onChange={(e) =>
                    updatePrinter({ commandLanguage: e.target.value as CommandLanguage })
                  }
                >
                  <option value="raster">Raster — عبر تعريف Windows (الافتراضي الآمن)</option>
                  <option value="tspl">TSPL — TSC compatible (معظم Xprinter)</option>
                  <option value="zpl">ZPL — إيموليشين فقط</option>
                </select>
              </label>
              <label>
                نوع الوسائط
                <select
                  value={settings.printer.mediaType}
                  onChange={(e) => updatePrinter({ mediaType: e.target.value as MediaType })}
                >
                  <option value="direct-thermal">Direct Thermal — ورق حراري</option>
                  <option value="thermal-transfer">Thermal Transfer — ريبون</option>
                </select>
              </label>
              <label>
                نوع الحساس
                <select
                  value={settings.printer.sensorType}
                  onChange={(e) => updatePrinter({ sensorType: e.target.value as SensorType })}
                >
                  <option value="gap">Gap — فاصل بين الليبلات</option>
                  <option value="black-mark">Black Mark — علامة سوداء</option>
                  <option value="continuous">Continuous — ورق متصل</option>
                </select>
              </label>
              <label>
                عرض رأس الطباعة (مم)
                <input
                  type="number"
                  min={10}
                  max={300}
                  step={0.5}
                  value={settings.printer.printableWidthMm}
                  onChange={(e) =>
                    updatePrinter({ printableWidthMm: Math.max(10, Math.min(300, Number(e.target.value) || 80)) })
                  }
                />
              </label>
              <label>
                فجوة الليبل Gap (مم)
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={settings.printer.gapMm}
                  onChange={(e) =>
                    updatePrinter({ gapMm: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })
                  }
                />
              </label>
              <label>
                Darkness (0–15)
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={settings.printer.darkness}
                  onChange={(e) =>
                    updatePrinter({ darkness: Math.max(0, Math.min(15, Number(e.target.value) || 0)) })
                  }
                />
              </label>
              <label>
                Speed (1–6)
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={settings.printer.speed}
                  onChange={(e) =>
                    updatePrinter({ speed: Math.max(1, Math.min(6, Number(e.target.value) || 1)) })
                  }
                />
              </label>
            </div>

            <div className="label-calibration">
              <h3>🎯 معايرة الإزاحة (0.5 مم)</h3>
              <p className="label-note">
                لو الليبل مزحوم ناحية أو البياض غير متساوٍ، حرّك الإزاحة ثم اطبع شيت T1. القيم
                تُحفظ مع إعدادات الطباعة وتُطبَّق على Raster وZPL/TSPL.
              </p>
              {(
                [
                  ['offsetXMm', 'الإزاحة X'],
                  ['offsetYMm', 'الإزاحة Y'],
                ] as const
              ).map(([key, label]) => (
                <div className="label-stepper" key={key}>
                  <span>{label}</span>
                  <button
                    type="button"
                    onClick={() =>
                      updatePrinter({
                        [key]: Math.round((settings.printer[key] - 0.5) * 2) / 2,
                      } as Partial<PrinterProfile>)
                    }
                  >
                    −0.5
                  </button>
                  <input
                    type="number"
                    step={0.5}
                    min={-20}
                    max={20}
                    value={settings.printer[key]}
                    onChange={(e) =>
                      updatePrinter({
                        [key]: Math.round((Number(e.target.value) || 0) * 2) / 2,
                      } as Partial<PrinterProfile>)
                    }
                  />
                  <span>مم</span>
                  <button
                    type="button"
                    onClick={() =>
                      updatePrinter({
                        [key]: Math.round((settings.printer[key] + 0.5) * 2) / 2,
                      } as Partial<PrinterProfile>)
                    }
                  >
                    +0.5
                  </button>
                </div>
              ))}
              <div className="label-settings-actions">
                <button type="button" className="label-btn" onClick={() => launchTestJob('doctor')}>
                  🖨 طباعة شيت المعايرة T1
                </button>
                <button type="button" className="label-btn" onClick={() => setChecklistOpen(true)}>
                  ✅ قائمة التحقق قبل الطباعة
                </button>
                <Link className="label-btn" href="/labels/print-doctor" target="_blank">
                  🩺 طبيب الطباعة والسجل
                </Link>
              </div>
            </div>

            <div className="label-panel">
              <h3>🔄 دوران الطباعة</h3>
              <label className="label-inline-check">
                <input
                  type="checkbox"
                  checked={settings.printer.rotate180}
                  onChange={(e) => updatePrinter({ rotate180: e.target.checked })}
                />
                <span>الليبل يطلع مقلوبًا 180° — فعّل هذا بدل تغيير الاتجاه في Windows</span>
              </label>
              <p className="label-note">
                يُطبَّق على صفحة الطباعة (CSS) وعلى أوامر TSPL/ZPL (DIRECTION / ^POI). التصميم نفسه لا يتغير.
                جرّب T1 بالوضعين وشوف أي واحد يطلع الإطار على حافة الليبل والمربع في الركن الصحيح.
              </p>
            </div>

            <div className="label-bridge">
              <h3>♨ محرك الأوامر الخام (اختياري)</h3>
              <label className="label-inline-check">
                <input
                  type="checkbox"
                  checked={settings.printer.rawBridgeEnabled}
                  onChange={(e) => updatePrinter({ rawBridgeEnabled: e.target.checked })}
                />
                <span>تفعيل الجسر المحلي على نفس اللابتوب</span>
              </label>
              <div className="label-two">
                <label>
                  عنوان الجسر
                  <input
                    dir="ltr"
                    value={settings.printer.bridgeUrl}
                    maxLength={120}
                    onChange={(e) => updatePrinter({ bridgeUrl: e.target.value })}
                  />
                </label>
                <label>
                  رمز الجسر (يُحفظ على الجهاز فقط)
                  <input
                    dir="ltr"
                    type="password"
                    autoComplete="off"
                    value={bridgeToken}
                    onChange={(e) => setBridgeTokenState(e.target.value)}
                    placeholder="من نافذة الجسر"
                  />
                </label>
              </div>
              <div className="label-settings-actions">
                <button type="button" className="label-btn" onClick={saveBridgeToken}>
                  💾 حفظ الرمز
                </button>
                <button type="button" className="label-btn" onClick={() => void checkBridgeNow()}>
                  🔌 فحص الجسر
                </button>
                <button
                  type="button"
                  className="label-print"
                  disabled={rawState === 'sending'}
                  onClick={() => void sendRaw('test')}
                >
                  {rawState === 'sending' ? '⏳ جارٍ الإرسال…' : '♨ اختبار خام ثابت'}
                </button>
                <button
                  type="button"
                  className="label-btn"
                  disabled={rawState === 'sending' || !canPrint}
                  onClick={() => void sendRaw('label')}
                >
                  ♨ طباعة الليبل خام
                </button>
              </div>
              {rawMessage && (
                <p className={rawState === 'error' ? 'label-warn-inline' : 'label-note'}>{rawMessage}</p>
              )}
              <p className="label-note">
                لو الجسر غير شغّال، زر الطباعة العادي (Raster) يظل يعمل ولا يفشل بصمت. أوامر TSPL
                تُرسل كـ BITMAP لليبل الكامل حتى يظهر العربي واللوجو بدون الاعتماد على خط الطابعة.
              </p>
            </div>

            <div className="label-ladder">
              <h3>🧪 سلّم الاختبار</h3>
              <ul className="label-notes">
                <li>
                  <strong>T0:</strong> أطفئ الطابعة، اضغط زر التغذية واستمر، ثم شغّلها — شيت الإعدادات
                  يثبت الهاردوير والورق.
                </li>
                <li>
                  <strong>T1:</strong> مربع أسود وإطار — يثبت منطقة الطباعة والإزاحة.
                </li>
                <li>
                  <strong>T2:</strong> مسطرة — المقاس الفعلي للليبل ±0.5 مم، و100 مم = 100 مم ±1 مم. سهم TOP أعلى الشيت يوضح الاتجاه.
                </li>
                <li>
                  <strong>T3:</strong> باركود وQR — سجّل أول عرض يُقرأ بالاسكانر.
                </li>
                <li>
                  <strong>T4:</strong> الليبل الحقيقي نسخة واحدة — من زر الطباعة أعلاه.
                </li>
                <li>
                  <strong>T5:</strong> خمس نسخ — خمس صفحات، فاصل واحد، ولا صفحة فارغة.
                </li>
              </ul>
              <div className="label-settings-actions">
                <button type="button" className="label-btn" onClick={() => launchTestJob('ruler')}>
                  📏 T2 مسطرة
                </button>
                <button type="button" className="label-btn" onClick={() => launchTestJob('barcode')}>
                  ▥ T3 باركود
                </button>
                <button type="button" className="label-btn" onClick={() => launchTestJob('doctor', 5)}>
                  5️⃣ T5 خمس نسخ
                </button>
              </div>
            </div>

            <div className="label-settings-actions">
              <button
                type="button"
                className="label-print"
                onClick={() => void persist(settings)}
                disabled={saveState === 'saving' || !dirty}
              >
                {saveState === 'saving' ? 'جارٍ الحفظ…' : '💾 حفظ إعدادات الطابعة والمعايرة'}
              </button>
              <span className="label-chip">
                ZPL {zplPageSize(layout, settings.printer.dpi).widthDots}×
                {zplPageSize(layout, settings.printer.dpi).heightDots} dots
              </span>
            </div>
          </div>
        </section>
      )}

      <PrintChecklistDialog
        open={checklistOpen}
        onClose={() => {
          setChecklistOpen(false);
          pendingPrint.current = false;
        }}
        onConfirmed={() => {
          if (pendingPrint.current) {
            pendingPrint.current = false;
            window.setTimeout(() => launchPrint(), 80);
          }
        }}
      />

      {toast && (
        <div className="label-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
