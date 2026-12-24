'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { buildLabelLayout, formatLabelDate } from '@/lib/label';
import { loadLabelLogo, renderLabel } from '@/lib/label-render';
import { renderTestSheet, type TestSheetKind } from '@/lib/label-tests';
import { readPrintJob, type LabelJobKind } from '@/lib/label-job';
import { logPrint } from '@/lib/print-log';
import type { LabelJobParsed } from '@/lib/label-schema';

type Status = 'loading' | 'preparing' | 'ready' | 'printing' | 'sent' | 'error';

interface RenderInfo {
  widthPx: number;
  heightPx: number;
  dpi: number;
  overflow: string[];
}

const KIND_TITLE: Record<LabelJobKind, string> = {
  label: 'ليبل منتج',
  doctor: 'شيت اختبار T1 — مربع وإطار',
  ruler: 'شيت اختبار T2 — مسطرة',
  barcode: 'شيت اختبار T3 — باركود وQR',
  html: 'شيت HTML بدون صورة',
};

function raf2(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

export function PrintDocument({ jobId, auto }: { jobId: string; auto: boolean }) {
  const [job, setJob] = useState<LabelJobParsed | null>(null);
  const [loadError, setLoadError] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [info, setInfo] = useState<RenderInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState('');
  const [sentAt, setSentAt] = useState(0);
  const printingRef = useRef(false);
  const autoDone = useRef(false);

  // 1) قراءة المهمة من التخزين المحلي — لا طلب سيرفر، تعمل أوفلاين
  useEffect(() => {
    document.body.classList.add('labels-print-body');
    logPrint('print-route', 'open', { jobId, auto });
    if (!jobId) {
      setLoadError('لا توجد مهمة طباعة. ابدأ من استوديو الليبلات.');
      setStatus('error');
      return;
    }
    const found = readPrintJob(jobId);
    if (!found) {
      setLoadError('انتهت صلاحية مهمة الطباعة أو أن الرابط غير صالح. أعد الطباعة من الاستوديو.');
      setStatus('error');
      logPrint('print-route', 'job-missing', jobId);
      return;
    }
    setJob(found);
    setStatus('preparing');
    logPrint('print-route', 'job-read', {
      kind: found.kind,
      copies: found.copies,
      widthMm: found.widthMm,
      heightMm: found.heightMm,
      printer: found.printer.printerName || '(غير محدد)',
    });
    return () => {
      document.body.classList.remove('labels-print-body');
    };
  }, [jobId, auto]);

  // 2) @page من stylesheet على مستوى المستند — يُضاف آخر head ليتغلب على @page 80mm العام
  useEffect(() => {
    if (!job) return;
    const id = 'loma-label-page-style';
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = `@page { size: ${job.widthMm}mm ${job.heightMm}mm; margin: 0; }`;
    logPrint('print-route', 'page-rule', el.textContent);
    return () => {
      el?.remove();
    };
  }, [job]);

  // 3) رسم الصور/الشيت بأبعاد المليمتر ونفس دقة المعاينة (300DPI)
  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    setReady(false);
    setPages([]);
    setInfo(null);
    setError('');
    setStatus('preparing');

    (async () => {
      await withTimeout(document.fonts.ready, 2500);
      if (cancelled) return;
      if (job.kind === 'html') {
        setPages(Array.from({ length: job.copies }, () => ''));
        setInfo({ widthPx: 0, heightPx: 0, dpi: 300, overflow: [] });
        logPrint('print-route', 'html-rendered', { copies: job.copies });
        return;
      }

      // لقطة جاهزة من الاستوديو — نفس الصورة بالضبط، بلا إعادة رسم
      if (job.png) {
        const probe = new Image();
        probe.src = job.png;
        try {
          if (typeof probe.decode === 'function') await probe.decode();
        } catch {
          // الخطوة التالية تتحقق من naturalWidth
        }
        if (cancelled) return;
        if (probe.naturalWidth === 0) throw new Error('لقطة الطباعة فارغة (naturalWidth=0).');
        setInfo({ widthPx: probe.naturalWidth, heightPx: probe.naturalHeight, dpi: 300, overflow: [] });
        setPages(Array.from({ length: job.copies }, () => job.png as string));
        logPrint('print-route', 'image-reused', {
          kind: job.kind,
          widthPx: probe.naturalWidth,
          heightPx: probe.naturalHeight,
          copies: job.copies,
          bytes: (job.png as string).length,
        });
        return;
      }

      const canvas = document.createElement('canvas');
      if (job.kind === 'label') {
        if (!job.data) throw new Error('بيانات الليبل غير موجودة.');
        const layout = buildLabelLayout(job.widthMm, job.heightMm, job.data, job.orientation);
        const logo = await loadLabelLogo();
        if (cancelled) return;
        const result = renderLabel(canvas, job.data, layout, { dpi: 300, logo });
        const src = canvas.toDataURL('image/png');
        if (cancelled) return;
        setInfo({
          widthPx: result.widthPx,
          heightPx: result.heightPx,
          dpi: result.dpi,
          overflow: result.overflow,
        });
        setPages(Array.from({ length: job.copies }, () => src));
        logPrint('print-route', 'image-rendered', {
          kind: job.kind,
          widthPx: result.widthPx,
          heightPx: result.heightPx,
          copies: job.copies,
          bytes: src.length,
          overflow: result.overflow,
        });
      } else {
        const kind = job.kind as TestSheetKind;
        const result = renderTestSheet(canvas, kind, {
          widthMm: job.widthMm,
          heightMm: job.heightMm,
          dpi: 300,
          dateLabel: formatLabelDate(new Date(job.createdAt).toISOString().slice(0, 10)),
          sizeLabel: `${job.widthMm}×${job.heightMm} مم`,
          value: job.value,
        });
        const src = canvas.toDataURL('image/png');
        if (cancelled) return;
        setInfo({ ...result, dpi: 300, overflow: [] });
        setPages(Array.from({ length: job.copies }, () => src));
        logPrint('print-route', 'test-rendered', {
          kind,
          widthPx: result.widthPx,
          heightPx: result.heightPx,
          bytes: src.length,
        });
      }
    })().catch((e: unknown) => {
      if (cancelled) return;
      const message = e instanceof Error ? e.message : 'تعذر تجهيز صورة الطباعة.';
      setError(message);
      setStatus('error');
      logPrint('print-route', 'render-error', message);
    });

    return () => {
      cancelled = true;
    };
  }, [job]);

  // 4) لا نطبع قبل فك تشفير كل صورة + خطوط جاهزة + إطارين رسم
  useEffect(() => {
    if (!job || pages.length === 0 || info === null) return;
    let cancelled = false;
    setReady(false);
    setStatus('preparing');

    (async () => {
      await raf2();
      if (cancelled) return;
      const imgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('#label-print-root img')
      );
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        if (!img.complete) {
          await new Promise<void>((resolve, reject) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => reject(new Error(`فشل تحميل الصفحة ${i + 1}`)), {
              once: true,
            });
          });
        }
        if (img.naturalWidth === 0) throw new Error(`الصفحة ${i + 1} فارغة (naturalWidth=0)`);
        if (typeof img.decode === 'function') await img.decode();
      }
      await withTimeout(document.fonts.ready, 2500);
      if (cancelled) return;
      setReady(true);
      setStatus('ready');
      logPrint('print-route', 'ready', {
        images: imgs.length,
        decoded: true,
        fonts: true,
        dpr: window.devicePixelRatio,
      });
    })().catch((e: unknown) => {
      if (cancelled) return;
      const message = e instanceof Error ? e.message : 'تعذر التأكد من جاهزية الصور.';
      setError(message);
      setStatus('error');
      logPrint('print-route', 'ready-error', message);
    });

    return () => {
      cancelled = true;
    };
  }, [job, pages, info]);

  // 5) نافذة الطباعة: قبل/بعد — تُسجل في السجل المحلي الذي يبقى بعد الإغلاق
  useEffect(() => {
    const before = () => {
      logPrint('print-route', 'beforeprint');
      setStatus('sent');
      setSentAt(Date.now());
    };
    const after = () => {
      logPrint('print-route', 'afterprint');
      printingRef.current = false;
      setStatus('sent');
      setSentAt(Date.now());
      window.setTimeout(() => {
        setStatus((s) => (s === 'sent' ? 'ready' : s));
      }, 2000);
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const doPrint = useCallback(() => {
    if (!ready || printingRef.current) {
      logPrint('print-route', 'print-blocked', { ready, inFlight: printingRef.current });
      return;
    }
    printingRef.current = true;
    setStatus('printing');
    setError('');
    logPrint('print-route', 'print-called', {
      images: pages.length,
      widthMm: job?.widthMm,
      heightMm: job?.heightMm,
      dpi: info?.dpi,
      printer: job?.printer.printerName || '(default)',
    });
    try {
      // بعد await decode + fonts + rAF: النداء متزامن، والنافذة تظهر فورًا
      window.print();
      logPrint('print-route', 'print-returned');
      setStatus('sent');
      setSentAt(Date.now());
    } catch (e) {
      const message = e instanceof Error ? e.message : 'فشل نداء الطباعة.';
      setError(message);
      setStatus('error');
      logPrint('print-route', 'print-error', message);
      printingRef.current = false;
    } finally {
      // احتياط لو المتصفح لم يطلق afterprint
      window.setTimeout(() => {
        printingRef.current = false;
      }, 1500);
    }
  }, [ready, pages.length, job, info]);

  // 6) الطباعة التلقائية عند فتح الصفحة من زر الطباعة — مرة واحدة فقط
  useEffect(() => {
    if (!auto || !ready || autoDone.current) return;
    autoDone.current = true;
    logPrint('print-route', 'auto-print');
    const timer = window.setTimeout(() => doPrint(), 180);
    return () => window.clearTimeout(timer);
  }, [auto, ready, doPrint]);

  const dimsStyle = useMemo(
    () =>
      ({
        '--loma-label-w': job ? `${job.widthMm}mm` : '80mm',
        '--loma-label-h': job ? `${job.heightMm}mm` : '60mm',
        '--loma-offset-x': job ? `${job.printer.offsetXMm}mm` : '0mm',
        '--loma-offset-y': job ? `${job.printer.offsetYMm}mm` : '0mm',
      }) as CSSProperties,
    [job]
  );

  const statusText =
    status === 'loading' || status === 'preparing'
      ? '⏳ جارٍ تجهيز الصور والتأكد من فك تشفيرها…'
      : status === 'ready'
        ? '✅ جاهز للطباعة — الصور مفكوكة والخطوط جاهزة.'
        : status === 'printing'
          ? '🖨 أُرسل الطلب… إذا لم تظهر نافذة الطباعة، اضغط «طباعة» مرة أخرى.'
          : status === 'sent'
            ? `✅ أُرسل إلى الطابعة${sentAt ? ` (${new Date(sentAt).toLocaleTimeString('ar-EG')})` : ''}`
            : '❌ تعذر التجهيز';

  if (loadError) {
    return (
      <main dir="rtl" className="print-shell" style={dimsStyle}>
        <div className="print-status error" role="alert">
          {loadError}
        </div>
        <p className="print-hint">
          <Link href="/qr-studio">العودة إلى استوديو الليبلات</Link>
        </p>
      </main>
    );
  }

  return (
    <main dir="rtl" className="print-shell" style={dimsStyle}>
      <div className="print-toolbar">
        <div>
          <strong>{job ? KIND_TITLE[job.kind] : 'تجهيز الطباعة…'}</strong>
          <small>
            {job
              ? `${job.widthMm} × ${job.heightMm} مم · ${job.orientation === 'landscape' ? 'بالعرض' : 'بالطول'} · ${job.copies} نسخة`
              : ' '}
            {info ? ` · ${info.widthPx}×${info.heightPx}px · ${info.dpi}DPI` : ''}
          </small>
          <small>المحرك: Raster عبر تعريف Windows (Chrome) — وليس ZPL/TSPL.</small>
        </div>
        <div className="print-toolbar-actions">
          <button type="button" className="print-button" onClick={doPrint} disabled={!ready || status === 'printing'}>
            {status === 'printing' ? '⏳ جارٍ الإرسال…' : '🖨 طباعة'}
          </button>
          <button type="button" className="print-button secondary" onClick={() => window.close()}>
            إغلاق
          </button>
        </div>
      </div>

      <div
        className={`print-status ${status === 'error' ? 'error' : status === 'sent' ? 'sent' : ''}`}
        role="status"
      >
        {statusText}
        {error && <div style={{ marginTop: 4 }}>{error}</div>}
      </div>

      {job?.kind === 'label' && info?.overflow && info.overflow.length > 0 && (
        <div className="print-status error" role="alert">
          ⚠️ تحذير: {info.overflow.join(' · ')}
        </div>
      )}

      <div className="print-stage" id="label-print-root">
        {pages.map((src, i) =>
          job?.kind === 'html' ? (
            <div className="print-page html-test" data-rotate={job.printer.rotate180 ? '180' : undefined} key={i}>
              <div className="html-square" />
              <div className="html-text">
                LOMA HTML TEST
                <small>
                  {job.widthMm} × {job.heightMm} mm · {job.copies} copies
                </small>
                <small>20×20 mm square · 1 mm frame · no canvas image</small>
              </div>
            </div>
          ) : (
            <div className="print-page" data-rotate={job?.printer.rotate180 ? '180' : undefined} key={i}>
              <img src={src} alt="" />
            </div>
          )
        )}
      </div>

      <p className="print-hint">
        الطابعة = طابعة الليبل · Paper size = {job ? `${job.widthMm}×${job.heightMm} مم` : '—'} · Scale = 100% · Margins = None · Headers and footers = off.
        <br />
        لو ظهرت الصفحة فارغة أو مقاس A4، غيّر مقاس الورق في تعريف الطابعة (الدرايفر).
      </p>
    </main>
  );
}
