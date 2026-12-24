'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  buildLabelLayout,
  makeRawTest,
  orientationLabel,
  parsePrintSettings,
  labelDimensions,
  type PrintSettings,
} from '@/lib/label';
import { renderTestSheet } from '@/lib/label-tests';
import { createPrintJob, openPrintPage, printPageUrl, type LabelJobKind } from '@/lib/label-job';
import { clearPrintLog, logPrint, readPrintLog, subscribePrintLog, type PrintLogEntry } from '@/lib/print-log';
import { PrintChecklistDialog } from '@/components/PrintChecklistDialog';
import {
  BridgeUnavailableError,
  checkBridge,
  commandToBase64,
  formatBytes,
  getBridgeLog,
  getBridgeToken,
  sendRawJob,
  setBridgeToken,
  type BridgeJobLog,
} from '@/lib/print-bridge';
import { getLastPrintEngine, setLastPrintEngine, type LastPrintEngine } from '@/lib/print-engine';
import { readCachedPrintSettings } from '@/lib/print-cache';

const TEST_VALUE = '6224000000001';

export function PrintDoctor({ initialSettings }: { initialSettings: PrintSettings }) {
  const [settings] = useState<PrintSettings>(() => {
    const cached = readCachedPrintSettings();
    return parsePrintSettings(cached?.settings ?? initialSettings);
  });
  const [copies, setCopies] = useState(1);
  const [preview, setPreview] = useState('');
  const [sizeInfo, setSizeInfo] = useState<{ widthPx: number; heightPx: number; dpi: number } | null>(
    null
  );
  const [renderError, setRenderError] = useState('');
  const [logs, setLogs] = useState<PrintLogEntry[]>([]);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [token, setToken] = useState('');
  const [bridgeState, setBridgeState] = useState<'unknown' | 'checking' | 'ok' | 'down'>('unknown');
  const [bridgeMessage, setBridgeMessage] = useState('');
  const [bridgeLogs, setBridgeLogs] = useState<BridgeJobLog[]>([]);
  const [rawState, setRawState] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle');
  const [rawMessage, setRawMessage] = useState('');
  const [lastEngine, setLastEngineState] = useState<LastPrintEngine | null>(null);

  const selectedSize =
    settings.sizes.find((s) => s.id === settings.defaultSizeId) ?? settings.sizes[0];
  const dims = labelDimensions(selectedSize, settings.orientation);
  const sizeLabel = `${dims.widthMm} × ${dims.heightMm} مم · ${orientationLabel(settings.orientation)}`;

  const refreshLogs = useCallback(() => setLogs(readPrintLog().slice(-120).reverse()), []);
  const refreshEngine = useCallback(() => setLastEngineState(getLastPrintEngine()), []);

  useEffect(() => {
    setToken(getBridgeToken());
    refreshLogs();
    refreshEngine();
    const unsub = subscribePrintLog(refreshLogs);
    const onStorage = () => {
      refreshEngine();
      refreshLogs();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshLogs, refreshEngine]);

  // شيت المعاينة — T1 الافتراضي، بنفس دقة الطباعة 300
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        await document.fonts.ready;
        if (cancelled) return;
        const canvas = document.createElement('canvas');
        const result = renderTestSheet(canvas, 'doctor', {
          widthMm: dims.widthMm,
          heightMm: dims.heightMm,
          dpi: 300,
          dateLabel: new Date().toLocaleDateString('en-GB'),
          sizeLabel: `${dims.widthMm}×${dims.heightMm} مم`,
          value: TEST_VALUE,
        });
        if (cancelled) return;
        setPreview(canvas.toDataURL('image/png'));
        setSizeInfo({ ...result, dpi: 300 });
        setRenderError('');
        logPrint('doctor', 'preview-rendered', result);
      } catch (e) {
        if (cancelled) return;
        setRenderError(e instanceof Error ? e.message : 'تعذر رسم شيت الاختبار.');
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dims.widthMm, dims.heightMm]);

  const openJob = async (kind: LabelJobKind, count = copies) => {
    try {
      // لقطة PNG مرسومة هنا — تُعاد استخدامها كما هي وتعمل أوفلاين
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
          dateLabel: new Date().toLocaleDateString('en-GB'),
          sizeLabel: `${dims.widthMm}×${dims.heightMm} مم`,
          value: TEST_VALUE,
        });
        png = canvas.toDataURL('image/png');
      }
      const id = createPrintJob({
        kind,
        copies: count,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        orientation: settings.orientation,
        printer: settings.printer,
        value: TEST_VALUE,
        png,
      });
      logPrint('doctor', 'print-click', { kind, id, copies: count });
      setLastPrintEngine({
        engine: 'raster',
        at: Date.now(),
        printer: settings.printer.printerName || '(default)',
        detail: `${kind} · ${dims.widthMm}×${dims.heightMm}mm`,
      });
      refreshEngine();
      if (!openPrintPage(id, true)) {
        window.location.href = printPageUrl(id, true);
      }
    } catch (e) {
      setRenderError(e instanceof Error ? e.message : 'تعذر تجهيز مهمة الطباعة.');
    }
  };

  const checkBridgeNow = async () => {
    setBridgeState('checking');
    setBridgeMessage('');
    try {
      const health = await checkBridge(settings.printer.bridgeUrl);
      setBridgeState('ok');
      setBridgeMessage(
        `${health.printer || 'بدون اسم طابعة'} · ${health.platform} · إصدار ${health.version}`
      );
      logPrint('doctor', 'bridge-ok', health);
      if (token) {
        const jobs = await getBridgeLog(settings.printer.bridgeUrl, token);
        setBridgeLogs(jobs);
      }
    } catch (e) {
      setBridgeState('down');
      setBridgeMessage(e instanceof Error ? e.message : 'الجسر غير متاح.');
      logPrint('doctor', 'bridge-down', e instanceof Error ? e.message : String(e));
    }
  };

  const sendRaw = async () => {
    if (!settings.printer.rawBridgeEnabled) {
      setRawState('error');
      setRawMessage('الطباعة الخام غير مفعّلة — فعّل «الجسر المحلي» في إعدادات الطباعة أولًا.');
      return;
    }
    if (settings.printer.commandLanguage === 'raster') {
      setRawState('error');
      setRawMessage('اختر لغة أوامر TSPL أو ZPL في ملف الطابعة. الافتراضي raster لا يرسل أوامر خام.');
      return;
    }
    if (!settings.printer.printerName.trim()) {
      setRawState('error');
      setRawMessage('اكتب اسم الطابعة في ملف الطابعة (نفس اسمها في Windows).');
      return;
    }
    setRawState('sending');
    setRawMessage('');
    try {
      const command = makeRawTest(dims.widthMm, dims.heightMm, settings.printer, TEST_VALUE);
      const language = settings.printer.commandLanguage === 'zpl' ? 'zpl' : 'tspl';
      const job = await sendRawJob(settings.printer.bridgeUrl, token, {
        printerName: settings.printer.printerName,
        language,
        dataBase64: commandToBase64(command),
      });
      setRawState('ok');
      setRawMessage(
        `تم إرسال ${formatBytes(job.bytes)} إلى ${job.printer} — النتيجة: ${job.result} · ${job.id}`
      );
      setLastPrintEngine({
        engine: language === 'zpl' ? 'raw-zpl' : 'raw-tspl',
        at: Date.now(),
        printer: job.printer,
        detail: `raw test · ${formatBytes(job.bytes)} · ${job.id}`,
      });
      refreshEngine();
      logPrint('doctor', 'raw-sent', job);
      await checkBridgeNow();
    } catch (e) {
      setRawState('error');
      const message =
        e instanceof BridgeUnavailableError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'فشل إرسال الطباعة الخام.';
      setRawMessage(message);
      logPrint('doctor', 'raw-error', message);
    }
  };

  const saveToken = () => {
    setBridgeToken(token);
    setRawMessage(token ? 'تم حفظ رمز الجسر على هذا الجهاز فقط.' : 'تم مسح رمز الجسر.');
  };

  const sizePx = sizeInfo ? `${sizeInfo.widthPx} × ${sizeInfo.heightPx} px @ ${sizeInfo.dpi} DPI` : '—';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '—';
  const dataKind = preview.startsWith('data:') ? 'data URL' : preview.startsWith('blob:') ? 'blob URL' : '—';

  return (
    <div className="labels-standalone" dir="rtl">
      <div className="labels-topbar">
        <div>
          <span className="label-brand">LOMA / PRINT DOCTOR</span>
          <h1>طبيب الطباعة — تشخيص مسار الليبل</h1>
          <p>
            شيت ثابت، سجل زمني كامل، ونسخة HTML بدون صورة. استخدمه قبل أي طباعة إنتاج.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Link href="/qr-studio">← استوديو الليبلات</Link>
          <Link href="/qr-studio?tab=settings">⚙️ إعدادات الطباعة</Link>
          <button type="button" className="doctor-btn" onClick={() => setChecklistOpen(true)}>
            ✅ قائمة التحقق
          </button>
        </div>
      </div>

      <div className="doctor-grid">
        <div>
          <div className="doctor-panel">
            <h2>1) ما الذي سيُطبع؟</h2>
            <ul className="doctor-kv">
              <li>
                <span>المقاس</span>
                <b>{sizeLabel}</b>
              </li>
              <li>
                <span>حجم PNG</span>
                <b>{sizePx}</b>
              </li>
              <li>
                <span>Device pixel ratio</span>
                <b>{typeof window !== 'undefined' ? window.devicePixelRatio : '—'}</b>
              </li>
              <li>
                <span>نوع الصورة</span>
                <b>{dataKind}</b>
              </li>
              <li>
                <span>الطابعة</span>
                <b>{settings.printer.printerName || '(غير محددة)'}</b>
              </li>
              <li>
                <span>الموديل / DPI</span>
                <b>{settings.printer.model || '(غير معروف)'} · {settings.printer.dpi} DPI</b>
              </li>
              <li>
                <span>لغة الأوامر</span>
                <b>{settings.printer.commandLanguage.toUpperCase()}</b>
              </li>
              <li>
                <span>الوسائط / الحساس</span>
                <b>
                  {settings.printer.mediaType === 'direct-thermal' ? 'Direct Thermal' : 'Thermal Transfer'} ·{' '}
                  {settings.printer.sensorType}
                </b>
              </li>
              <li>
                <span>الإزاحة X / Y</span>
                <b>
                  {settings.printer.offsetXMm.toFixed(1)} / {settings.printer.offsetYMm.toFixed(1)} mm
                </b>
              </li>
              <li>
                <span>دوران 180°</span>
                <b>{settings.printer.rotate180 ? 'مفعّل (DIRECTION 1 / ^POI / CSS)' : 'معطّل'}</b>
              </li>
            </ul>
            <p className="doctor-note">
              User agent: <span dir="ltr">{ua}</span>
            </p>
            {renderError && <p className="doctor-note" style={{ color: '#a33828' }}>{renderError}</p>}
          </div>

          <div className="doctor-panel" style={{ marginTop: 12 }}>
            <h2>2) اطبع شيت الاختبار</h2>
            <p className="doctor-note">
              T1: مربع أسود 20×20، إطار 1 مم، مساطر، وعلامات زوايا. لو خرج ناقصًا أو مزحومًا،
              المشكلة في المقاس/الإزاحة أو تعريف الطابعة وليست في تصميم الليبل.
            </p>
            <div className="doctor-actions">
              <button type="button" className="doctor-btn primary" onClick={() => openJob('doctor')}>
                🖨 T1 — صورة الاختبار
              </button>
              <button type="button" className="doctor-btn" onClick={() => openJob('html')}>
                🖨 HTML فقط (بدون صورة)
              </button>
              <button type="button" className="doctor-btn" onClick={() => openJob('ruler')}>
                📏 T2 — المسطرة
              </button>
              <button type="button" className="doctor-btn" onClick={() => openJob('barcode')}>
                ▥ T3 — باركود وQR
              </button>
            </div>
            <div className="doctor-actions">
              <label style={{ fontSize: 11, color: '#58705c' }}>
                نسخ:{' '}
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={copies}
                  onChange={(e) => setCopies(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                  style={{ width: 60, padding: 6, border: '1px solid #dce4d9', borderRadius: 7 }}
                />
              </label>
              <button type="button" className="doctor-btn" onClick={() => openJob('doctor', 5)}>
                5️⃣ T5 — خمس نسخ من T1
              </button>
            </div>
            <p className="doctor-note">
              T4 (الليبل الحقيقي) من <Link href="/qr-studio">استوديو الليبلات</Link>. T0 (الاختبار الذاتي)
              من زر التغذية في الطابعة وهي مطفية — هذا هو الحكم على الهاردوير.
            </p>
          </div>

          <div className="doctor-panel" style={{ marginTop: 12 }}>
            <h2>3) الطباعة الخام (اختياري)</h2>
            <p className="doctor-note">
              جسر محلي على نفس اللابتوب. لو غير مفعّل أو غير شغّال، تظل طباعة المتصفح (Raster) تعمل
              كالمحرك الأساسي.
            </p>
            <ul className="doctor-kv">
              <li>
                <span>الجسر</span>
                <b>{settings.printer.rawBridgeEnabled ? 'مفعّل' : 'غير مفعّل'}</b>
              </li>
              <li>
                <span>العنوان</span>
                <b dir="ltr">{settings.printer.bridgeUrl}</b>
              </li>
              <li>
                <span>الحالة</span>
                <b>
                  {bridgeState === 'checking'
                    ? 'جارٍ الفحص…'
                    : bridgeState === 'ok'
                      ? 'متصل'
                      : bridgeState === 'down'
                        ? 'غير متاح'
                        : 'لم يُفحص'}
                </b>
              </li>
            </ul>
            <div className="doctor-input-row">
              <input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="رمز الجسر (يظهر في نافذة الجسر)"
                type="password"
                autoComplete="off"
              />
              <button type="button" className="doctor-btn" onClick={saveToken}>
                حفظ
              </button>
            </div>
            <div className="doctor-actions">
              <button type="button" className="doctor-btn" onClick={() => void checkBridgeNow()}>
                🔌 فحص الجسر
              </button>
              <button
                type="button"
                className="doctor-btn primary"
                onClick={() => void sendRaw()}
                disabled={rawState === 'sending'}
              >
                {rawState === 'sending' ? '⏳ جارٍ الإرسال…' : '♨ إرسال اختبار خام'}
              </button>
            </div>
            {bridgeMessage && <p className="doctor-note">{bridgeMessage}</p>}
            {rawMessage && (
              <p className="doctor-note" style={{ color: rawState === 'error' ? '#a33828' : '#33583a' }}>
                {rawMessage}
              </p>
            )}
            {bridgeLogs.length > 0 && (
              <ul className="doctor-log" style={{ maxHeight: 160, marginTop: 8 }}>
                {bridgeLogs.map((job) => (
                  <li key={job.id}>
                    <time>{new Date(job.at).toLocaleTimeString('ar-EG')}</time> · {job.language} ·{' '}
                    {formatBytes(job.bytes)} · {job.result} · {job.printer}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div>
          <div className="doctor-panel">
            <h2>معاينة T1 {sizeLabel}</h2>
            <div className="doctor-preview">
              {preview ? (
                <img
                  src={preview}
                  alt="شيت اختبار الطباعة"
                  style={{ width: `${dims.widthMm}mm`, height: `${dims.heightMm}mm` }}
                />
              ) : (
                <p style={{ color: '#7d8c7d', fontSize: 12 }}>جارٍ رسم شيت الاختبار…</p>
              )}
            </div>
            <p className="doctor-note">
              الشيت يُرسم بنفس محرك الليبل وبنفس المقاس. في الطباعة يجب أن يقيس {dims.widthMm}×{dims.heightMm} مم بفارق
              ±0.5 مم، و100 مم من المسطرة = 100 مم ±1 مم. سهم TOP يوضح الاتجاه (لو مقلوب فعّل «دوران 180°»).
            </p>
          </div>

          <div className="doctor-panel" style={{ marginTop: 12 }}>
            <h2>آخر محرك طباعة</h2>
            {lastEngine ? (
              <p className="doctor-note">
                <span className="doctor-badge">{lastEngine.engine}</span>{' '}
                {new Date(lastEngine.at).toLocaleString('ar-EG')} · {lastEngine.printer}
                {lastEngine.detail ? ` · ${lastEngine.detail}` : ''}
              </p>
            ) : (
              <p className="doctor-note">لم تُسجَّل طباعة بعد على هذا المتصفح.</p>
            )}
          </div>

          <div className="doctor-panel" style={{ marginTop: 12 }}>
            <h2>سجل التشخيص (يبقى بعد نافذة الطباعة)</h2>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span className="doctor-badge">{logs.length} حدث</span>
              <button
                type="button"
                className="doctor-btn"
                onClick={() => {
                  clearPrintLog();
                  refreshLogs();
                }}
              >
                مسح السجل
              </button>
            </div>
            <ul className="doctor-log" style={{ marginTop: 8 }}>
              {logs.length === 0 && <li>لا يوجد سجل بعد — اضغط أحد أزرار الطباعة.</li>}
              {logs.map((entry) => (
                <li key={entry.id}>
                  <time>{new Date(entry.at).toISOString().slice(11, 23)}</time> [{entry.scope}]{' '}
                  {entry.event}
                  {entry.detail ? ` — ${entry.detail}` : ''}
                </li>
              ))}
            </ul>
          </div>

          <div className="doctor-panel" style={{ marginTop: 12 }}>
            <h2>سلّم الاختبار</h2>
            <ul className="ladder">
              <li>
                <strong>T0 — الاختبار الذاتي</strong>
                أطفئ الطابعة، اضغط زر التغذية واستمر، ثم شغّلها. خرج شيت إعدادات = الهاردوير
                والورق سليمان.
              </li>
              <li>
                <strong>T1 — مربع وإطار</strong>
                يثبت منطقة الطباعة والإزاحة وأن التعريف لا يكبّر.
              </li>
              <li>
                <strong>T2 — مسطرة</strong>
                يقيس المقاس الفعلي للشيت ±0.5 مم، و100 مم مسطرة = 100 مم ±1 مم.
              </li>
              <li>
                <strong>T3 — باركود</strong>
                نفس الرقم بثلاثة عروض + QR؛ سجّل أول عرض يُقرأ بالاسكانر.
              </li>
              <li>
                <strong>T4 — الليبل الحقيقي</strong>
                نسخة واحدة من الاستوديو، وافحص كل عنصر وعدم القطع.
              </li>
              <li>
                <strong>T5 — خمس نسخ</strong>
                خمس صفحات، فاصل واحد بين كل ليبل، ولا صفحة فارغة.
              </li>
            </ul>
          </div>
        </div>
      </div>

      <PrintChecklistDialog
        open={checklistOpen}
        onClose={() => setChecklistOpen(false)}
        title="قائمة تحقق الطباعة — طبيب الطباعة"
      />
    </div>
  );
}
