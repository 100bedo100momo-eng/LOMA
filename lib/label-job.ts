/**
 * مهمة طباعة قصيرة العمر بين الاستوديو وصفحة الطباعة.
 * تُحفظ في localStorage بمفتاح يتضمن معرّفًا عشوائيًا، وتُقرأ في تبويب جديد
 * (window.open) بدون أي طلب سيرفر — لذلك تعمل أوفلاين بعد فتح الاستوديو.
 */
import { labelJobSchema, type LabelJobParsed } from './label-schema';
import type { LabelData, LabelOrientation, PrinterProfile } from './label';

const PREFIX = 'loma.label.job.v1.';
const TTL_MS = 30 * 60 * 1000;
const MAX_JOBS = 12;

export type LabelJobKind = 'label' | 'doctor' | 'ruler' | 'barcode' | 'html';

export interface CreateLabelJobInput {
  kind: LabelJobKind;
  copies: number;
  widthMm: number;
  heightMm: number;
  orientation: LabelOrientation;
  printer: PrinterProfile;
  data?: LabelData;
  value?: string;
  /** لقطة PNG جاهزة (data URL) — تُعاد استخدامها كما هي وتسمح بالطباعة أوفلاين */
  png?: string;
}

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function jobKeys(store: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(PREFIX)) keys.push(key);
  }
  return keys;
}

/** ينظف المهام المنتهية والقديمة — لا يمس أي مفتاح آخر */
export function cleanupPrintJobs(now = Date.now()): void {
  const store = storage();
  if (!store) return;
  const valid: { key: string; createdAt: number }[] = [];
  for (const key of jobKeys(store)) {
    try {
      const raw = JSON.parse(store.getItem(key) || 'null') as { createdAt?: number; expiresAt?: number };
      if (!raw || typeof raw.createdAt !== 'number' || (raw.expiresAt ?? 0) <= now) {
        store.removeItem(key);
      } else {
        valid.push({ key, createdAt: raw.createdAt });
      }
    } catch {
      store.removeItem(key);
    }
  }
  valid
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(MAX_JOBS)
    .forEach(({ key }) => store.removeItem(key));
}

export function createPrintJob(input: CreateLabelJobInput): string {
  const now = Date.now();
  const job: LabelJobParsed = {
    version: 1,
    id: newId(),
    kind: input.kind,
    createdAt: now,
    expiresAt: now + TTL_MS,
    copies: Math.min(50, Math.max(1, Math.round(input.copies))),
    widthMm: input.widthMm,
    heightMm: input.heightMm,
    orientation: input.orientation,
    data: input.data,
    value: input.value?.slice(0, 40),
    printer: input.printer,
    png: input.png?.startsWith('data:image/png;base64,') ? input.png : undefined,
  };
  const parsed = labelJobSchema.parse(job);
  const store = storage();
  if (!store) throw new Error('المتصفح لا يسمح بالتخزين المحلي — تعذر تجهيز الطباعة.');
  cleanupPrintJobs(now);
  try {
    store.setItem(`${PREFIX}${parsed.id}`, JSON.stringify(parsed));
  } catch {
    // مساحة التخزين ضيقة — أعد المحاولة بدون اللقطة (الطباعة من المسار تظل تعمل)
    try {
      const lean = { ...parsed, png: undefined };
      delete (lean as { png?: string }).png;
      store.setItem(`${PREFIX}${parsed.id}`, JSON.stringify(lean));
    } catch {
      throw new Error('مساحة التخزين المحلي ممتلئة — أغلق تبويبات قديمة وأعد المحاولة.');
    }
  }
  return parsed.id;
}

export function readPrintJob(id: string): LabelJobParsed | null {
  if (!/^[a-z0-9-]{8,64}$/i.test(id)) return null;
  const store = storage();
  if (!store) return null;
  const raw = store.getItem(`${PREFIX}${id}`);
  if (!raw) return null;
  try {
    const parsed = labelJobSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (parsed.data.expiresAt <= Date.now()) {
      store.removeItem(`${PREFIX}${id}`);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function removePrintJob(id: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(`${PREFIX}${id}`);
  } catch {
    // ignore
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * مستند طباعة مستقل يعمل بدون شبكة: يُبنى كـ Blob ويُفتح مباشرة.
 * نفس قواعد صفحة /labels/print — صفحات بالمليمتر الفعلي، وبوابة جاهزية
 * (img.decode + fonts.ready) قبل window.print()، وسجل بنفس مفتاح سجل الطبيب.
 */
export function buildPrintBlobHtml(job: LabelJobParsed): string {
  const w = job.widthMm;
  const h = job.heightMm;
  const ox = Math.round(job.printer.offsetXMm * 10) / 10;
  const oy = Math.round(job.printer.offsetYMm * 10) / 10;
  const copies = Math.max(1, Math.min(50, job.copies));
  const pages = Array.from({ length: copies }, () =>
    job.kind === 'html'
      ? `<div class="print-page html-test"><div class="html-square"></div><div class="html-text">LOMA HTML TEST<small>${w} × ${h} mm · ${copies} copies</small><small>20×20 mm square · 1 mm frame · no canvas image</small></div></div>`
      : `<div class="print-page"><img src="${escapeHtml(job.png || '')}" alt=""></div>`
  ).join('');
  const css = [
    `@page { size: ${w}mm ${h}mm; margin: 0; }`,
    'html, body { margin: 0; padding: 0; background: #fff; }',
    '.print-page { position: relative; width: ' + w + 'mm; height: ' + h + 'mm; overflow: hidden; background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; break-inside: avoid; page-break-inside: avoid; }',
    // دوران 180° اختياري (printer.rotate180) — مركز الصفحة، بدون تغيير المقاس
    ...(job.printer.rotate180 ? [`.print-page { transform: rotate(180deg); transform-origin: center center; }`] : []),
    '.print-page img { display: block; width: 100%; height: 100%; object-fit: fill; transform: translate(' + ox + 'mm,' + oy + 'mm); print-color-adjust: exact; -webkit-print-color-adjust: exact; }',
    '.print-page.html-test { box-sizing: border-box; border: 1mm solid #111; }',
    '.html-square { position: absolute; top: 0; left: 0; width: 20mm; height: 20mm; background: #111; }',
    '.html-text { position: absolute; top: 24mm; left: 24mm; right: 2mm; color: #111; font-family: Arial, sans-serif; font-size: 4mm; font-weight: 800; line-height: 1.25; direction: ltr; text-align: right; }',
    '.html-text small { display: block; font-size: 2.6mm; font-weight: 600; }',
    '.no-print { padding: 12px; font-family: Arial, sans-serif; direction: rtl; color: #315137; font-size: 13px; }',
    '@media print { .no-print { display: none !important; } .print-page:not(:last-child) { break-after: page; page-break-after: always; } }',
  ].join('\n');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>LOMA print</title><style>${css}</style></head><body><div class="no-print" id="st">⏳ جارٍ التجهيز (بدون شبكة)…</div>${pages}<script>${PRINT_GATE_JS}</script></body></html>`;
}

/** بوابة الجاهزية داخل مستند الـ Blob — بدون أي اعتماد على الشبكة */
const PRINT_GATE_JS = [
  '(function () {',
  "  function log(ev, d) { try { var k = 'loma.print-log.v1'; var l = JSON.parse(localStorage.getItem(k) || '[]'); if (!Array.isArray(l)) l = []; l.push({ id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), at: Date.now(), scope: 'print-offline', event: ev, detail: d ? JSON.stringify(d) : undefined }); localStorage.setItem(k, JSON.stringify(l.slice(-300))); console.log('[label-print offline]', ev, d || ''); } catch (e) {} }",
  '  var guard = false;',
  '  function raf2(f) { requestAnimationFrame(function () { requestAnimationFrame(f); }); }',
  '  function ready(cb) {',
  '    raf2(function () {',
  "      var imgs = [].slice.call(document.querySelectorAll('.print-page img'));",
  '      Promise.all(imgs.map(function (img, i) {',
  '        return new Promise(function (res, rej) {',
  '          if (!img.complete) { img.addEventListener(',
  "            'load', function () { res(img); }, { once: true }); img.addEventListener('error', function () { rej(new Error('image ' + (i + 1) + ' failed')); }, { once: true });",
  '          } else { res(img); }',
  '        }).then(function (img) {',
  "          if (img.naturalWidth === 0) throw new Error('image ' + (i + 1) + ' empty');",
  "          return img.decode ? img.decode().catch(function () {}) : null;",
  '        });',
  '      })).then(function () {',
  '        if (document.fonts && document.fonts.ready) return Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 2500); })]);',
  "      }).then(function () { log('ready', { images: imgs.length }); cb(); })",
  "        .catch(function (e) { log('ready-error', e && e.message ? e.message : String(e)); var st = document.getElementById('st'); if (st) st.textContent = '❌ تعذر تجهيز الصور: ' + (e && e.message ? e.message : ''); });",
  '    });',
  '  }',
  '  function doPrint() {',
  '    if (guard) return; guard = true;',
  "    log('print-called', { pages: document.querySelectorAll('.print-page').length });",
  "    try { window.print(); log('print-returned'); } catch (e) { log('print-error', e && e.message); guard = false; }",
  '    setTimeout(function () { guard = false; }, 1500);',
  '  }',
  "  window.addEventListener('beforeprint', function () { log('beforeprint'); });",
  "  window.addEventListener('afterprint', function () { log('afterprint'); });",
  "  ready(function () { var st = document.getElementById('st'); if (st) st.textContent = '✅ جاهز — نافذة الطباعة ستظهر الآن'; setTimeout(doPrint, 180); });",
  '})();',
].join('\n');

/** يفتح صفحة الطباعة في تبويب جديد، ويرجع false لو منع المتصفح النافذة */
export function openPrintPage(id: string, auto = true): boolean {
  if (typeof window === 'undefined') return false;
  const job = readPrintJob(id);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let url = `/labels/print?job=${encodeURIComponent(id)}${auto ? '&auto=1' : ''}`;
  let blobUrl: string | null = null;
  // أوفلاين: المسار يحتاج شبكة لتحميله — نفتح مستند Blob مكافئًا بنفس القواعد
  if (offline && job && (job.png || job.kind === 'html')) {
    try {
      blobUrl = URL.createObjectURL(new Blob([buildPrintBlobHtml(job)], { type: 'text/html; charset=utf-8' }));
      url = blobUrl;
    } catch {
      blobUrl = null;
    }
  }
  try {
    // localStorage هو ناقل المهمة، لذا لا نحتاج opener؛ نفتح تبويبًا ونفصل المرجع.
    const win = window.open(url, '_blank');
    if (win) {
      try {
        win.opener = null;
      } catch {
        // بعض المتصفحات تمنع تعديل opener — لا يهم
      }
      win.focus();
      if (blobUrl) window.setTimeout(() => URL.revokeObjectURL(blobUrl as string), 60_000);
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

export function printPageUrl(id: string, auto = true): string {
  return `/labels/print?job=${encodeURIComponent(id)}${auto ? '&auto=1' : ''}`;
}
