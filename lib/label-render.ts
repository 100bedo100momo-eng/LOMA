/**
 * رسم الليبل على canvas بالمليمتر — نفس التخطيط المستخدم في ZPL.
 * الطباعة تعتمد على هذه الصورة (PNG) لضمان خروج الخلفيات والألوان
 * كما في المعاينة، مع print-color-adjust كطبقة احتياطية.
 */
import QRCode from 'qrcode';
import * as bwipjs from 'bwip-js';
import {
  LABEL_COLORS,
  type LabelData,
  type LabelLayout,
  type LabelRect,
  type LabelTextBox,
} from './label';

const FONT = '"Arial", "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif';
const MONO = '"Courier New", "DejaVu Sans Mono", monospace';
const MIN_FONT_MM = 1.55;

export interface RenderOptions {
  dpi?: number;
  logo?: CanvasImageSource | null;
}

export interface RenderResult {
  widthPx: number;
  heightPx: number;
  dpi: number;
  overflow: string[];
}

export interface BarcodeBars {
  width: number;
  height: number;
  bars: { x: number; w: number }[];
}

const barcodeCache = new Map<string, BarcodeBars | null>();

/** Code128 من bwip-js → أعمدة قابلة للرسم مباشرة (بدون صور أو SVG في DOM) */
export function barcodeBars(value: string): BarcodeBars | null {
  const key = value || '';
  if (barcodeCache.has(key)) return barcodeCache.get(key) ?? null;
  try {
    const api = bwipjs as unknown as { toSVG: (options: Record<string, unknown>) => string };
    const svg = api.toSVG({
      bcid: 'code128',
      text: value || '0',
      scale: 2,
      height: 10,
      includetext: false,
      backgroundcolor: 'FFFFFF',
    });
    const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!vb) throw new Error('no viewBox');
    const bars: { x: number; w: number }[] = [];
    const paths = svg.matchAll(/<path[^>]*stroke-width="([\d.]+)"[^>]*d="([^"]+)"/g);
    for (const path of paths) {
      const stroke = parseFloat(path[1]);
      for (const m of path[2].matchAll(/M([\d.]+) [\d.]+L/g)) {
        bars.push({ x: parseFloat(m[1]), w: stroke });
      }
    }
    if (!bars.length) throw new Error('no bars');
    const out = { width: parseFloat(vb[1]), height: parseFloat(vb[2]), bars };
    barcodeCache.set(key, out);
    return out;
  } catch {
    barcodeCache.set(key, null);
    return null;
  }
}

function setFont(
  ctx: CanvasRenderingContext2D,
  sizeMm: number,
  weight: '400' | '600' | '700' | '800' = '400',
  mono = false
) {
  ctx.font = `${weight} ${Math.max(0.1, sizeMm)}px ${mono ? MONO : FONT}`;
}

function measure(ctx: CanvasRenderingContext2D, text: string): number {
  return ctx.measureText(text).width;
}

function withEllipsis(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (measure(ctx, text) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1) {
    chars.pop();
    const next = `${chars.join('').trimEnd()}…`;
    if (measure(ctx, next) <= maxWidth) return next;
  }
  return '…';
}

/** أفضل حجم خط/نص لسطر واحد داخل عرض محدّد */
function fitOneLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  weight: '400' | '600' | '700' | '800',
  mono = false
): { size: number; text: string; truncated: boolean } {
  let size = baseSize;
  setFont(ctx, size, weight, mono);
  while (size > MIN_FONT_MM && measure(ctx, text) > maxWidth) {
    size = Math.max(MIN_FONT_MM, size * 0.94);
    setFont(ctx, size, weight, mono);
  }
  const fitted = withEllipsis(ctx, text, maxWidth);
  return { size, text: fitted, truncated: fitted !== text };
}

function wrapAtSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  size: number,
  weight: '400' | '600' | '700' | '800',
  maxLines: number
): string[] {
  setFont(ctx, size, weight);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (measure(ctx, next) <= maxWidth || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    size: number;
    weight?: '400' | '600' | '700' | '800';
    color?: string;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    rtl?: boolean;
    mono?: boolean;
  }
) {
  setFont(ctx, options.size, options.weight ?? '400', options.mono);
  ctx.fillStyle = options.color ?? LABEL_COLORS.ink;
  ctx.textAlign = options.align ?? 'right';
  ctx.textBaseline = options.baseline ?? 'alphabetic';
  ctx.direction = options.rtl === false ? 'ltr' : 'rtl';
  ctx.fillText(text, x, y);
}

function drawMultiline(
  ctx: CanvasRenderingContext2D,
  box: LabelTextBox,
  overflow: string[]
): void {
  const maxW = box.w;
  let size = box.fontMm;
  let lines: string[] = [];
  while (size >= MIN_FONT_MM) {
    lines = wrapAtSize(ctx, box.text, maxW, size, box.weight, box.maxLines);
    if (lines.length <= box.maxLines) break;
    size *= 0.94;
  }
  if (lines.length > box.maxLines) {
    lines = lines.slice(0, box.maxLines);
    const last = lines.length - 1;
    setFont(ctx, size, box.weight);
    lines[last] = withEllipsis(ctx, lines[last], maxW);
    overflow.push('اسم المنتج أطول من المساحة — اختصره');
  }
  setFont(ctx, size, box.weight);
  const lineH = size * 1.12;
  const right = box.x + box.w;
  lines.forEach((line, i) => {
    drawText(ctx, line, right, box.y + size * 0.82 + i * lineH, {
      size,
      weight: box.weight,
      color: box.color,
      align: 'right',
      rtl: true,
    });
  });
}

function drawSingle(
  ctx: CanvasRenderingContext2D,
  box: LabelTextBox,
  overflow: string[],
  label: string,
  draw = true
): { size: number; text: string; width: number } {
  const fit = fitOneLine(ctx, box.text, box.w, box.fontMm, box.weight);
  if (fit.truncated) overflow.push(`${label} أطول من السطر — اختصره`);
  if (draw) {
    drawText(ctx, fit.text, box.x + box.w, box.y + fit.size * 0.82, {
      size: fit.size,
      weight: box.weight,
      color: box.color,
      align: 'right',
      rtl: true,
    });
  }
  setFont(ctx, fit.size, box.weight);
  return { size: fit.size, text: fit.text, width: measure(ctx, fit.text) };
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  rect: LabelRect,
  radius: number,
  fill: string
) {
  const r = Math.min(radius, rect.w / 2, rect.h / 2);
  ctx.beginPath();
  ctx.moveTo(rect.x + r, rect.y);
  ctx.lineTo(rect.x + rect.w - r, rect.y);
  ctx.quadraticCurveTo(rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + r);
  ctx.lineTo(rect.x + rect.w, rect.y + rect.h - r);
  ctx.quadraticCurveTo(rect.x + rect.w, rect.y + rect.h, rect.x + rect.w - r, rect.y + rect.h);
  ctx.lineTo(rect.x + r, rect.y + rect.h);
  ctx.quadraticCurveTo(rect.x, rect.y + rect.h, rect.x, rect.y + rect.h - r);
  ctx.lineTo(rect.x, rect.y + r);
  ctx.quadraticCurveTo(rect.x, rect.y, rect.x + r, rect.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawLogo(
  ctx: CanvasRenderingContext2D,
  rect: LabelRect,
  image: CanvasImageSource | null | undefined
) {
  const r = Math.min(rect.w, rect.h) / 2;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (image) {
    // cover the circle with the square logo
    const side = Math.max(rect.w, rect.h);
    ctx.drawImage(image, cx - side / 2, cy - side / 2, side, side);
  } else {
    ctx.fillStyle = LABEL_COLORS.cream;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    // leaf mark fallback (same visual family as the logo)
    ctx.fillStyle = LABEL_COLORS.greenDark;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.3, cy - r * 0.08, r * 0.22, r * 0.48, -0.55, 0, Math.PI * 2);
    ctx.ellipse(cx + r * 0.3, cy - r * 0.08, r * 0.22, r * 0.48, 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = LABEL_COLORS.greenDark;
    ctx.lineWidth = Math.max(0.15, r * 0.09);
    ctx.beginPath();
    ctx.moveTo(cx, cy + r * 0.5);
    ctx.lineTo(cx, cy + r * 0.02);
    ctx.stroke();
  }
  ctx.restore();
  // fine gold ring, matching the brand mark
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = LABEL_COLORS.yellow;
  ctx.lineWidth = Math.max(0.12, r * 0.055);
  ctx.stroke();
}

function drawQr(
  ctx: CanvasRenderingContext2D,
  rect: LabelRect,
  value: string,
  overflow: string[]
) {
  const pad = Math.max(0.25, rect.w * 0.05);
  roundedRect(
    ctx,
    { x: rect.x - pad, y: rect.y - pad, w: rect.w + pad * 2, h: rect.h + pad * 2 },
    pad * 1.2,
    LABEL_COLORS.white
  );
  if (!value) {
    overflow.push('أدخل الباركود لتوليد QR');
    return;
  }
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const quiet = 2;
    const module = rect.w / (size + quiet * 2);
    ctx.fillStyle = '#111111';
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (data[row * size + col]) {
          ctx.fillRect(
            rect.x + (col + quiet) * module,
            rect.y + (row + quiet) * module,
            module + 0.01,
            module + 0.01
          );
        }
      }
    }
  } catch {
    overflow.push('تعذر توليد QR من الباركود');
  }
}

function drawBarcode(
  ctx: CanvasRenderingContext2D,
  layout: LabelLayout,
  overflow: string[]
) {
  const { rect, bars, digits, value, fontMm } = layout.barcode;
  ctx.fillStyle = LABEL_COLORS.white;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  if (!value) {
    overflow.push('أدخل الباركود');
    drawText(ctx, '—', rect.x + rect.w / 2, digits.y + digits.h * 0.8, {
      size: fontMm,
      align: 'center',
      color: LABEL_COLORS.ink,
    });
    return;
  }
  const parsed = barcodeBars(value);
  if (!parsed) {
    overflow.push('تعذر توليد الباركود — تأكد أن الرقم صحيح');
    return;
  }
  const padX = Math.min(0.6, bars.w * 0.015);
  const padY = Math.min(0.4, bars.h * 0.04);
  const availW = bars.w - padX * 2;
  const availH = bars.h - padY * 2;
  // الباركود يكبر مع المقاس: نملأ العرض والارتفاع معًا (اتساع أفقي لا يغيّر
  // نسب أعمدة Code128، لذلك يظل مقروءًا بالاسكانر ويكون أكبر ما يمكن).
  const scaleX = availW / parsed.width;
  const scaleY = availH / parsed.height;
  const ox = bars.x + padX;
  const oy = bars.y + padY;
  ctx.fillStyle = '#000000';
  for (const bar of parsed.bars) {
    const x = ox + (bar.x - bar.w / 2) * scaleX;
    ctx.fillRect(x, oy, Math.max(0.03, bar.w * scaleX), availH);
  }
  const fit = fitOneLine(ctx, value, digits.w, fontMm, '700', true);
  if (fit.truncated) overflow.push('رقم الباركود أطول من المساحة');
  drawText(ctx, fit.text, digits.x + digits.w / 2, digits.y + fit.size * 0.86, {
    size: fit.size,
    weight: '700',
    align: 'center',
    rtl: false,
    mono: true,
    color: LABEL_COLORS.ink,
  });
}

/**
 * رسم الليبل كاملًا. canvas يجب أن يكون عنصر canvas حقيقيًا (متصفح)
 * أو canvas متوافقًا في Node للاختبارات.
 */
export function renderLabel(
  canvas: HTMLCanvasElement,
  data: LabelData,
  layout: LabelLayout,
  options: RenderOptions = {}
): RenderResult {
  const dpi = options.dpi ?? 300;
  const scale = dpi / 25.4;
  const widthPx = Math.max(1, Math.round(layout.widthMm * scale));
  const heightPx = Math.max(1, Math.round(layout.heightMm * scale));
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { widthPx, heightPx, dpi, overflow: ['تعذر تجهيز المعاينة'] };
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, layout.widthMm, layout.heightMm);
  ctx.fillStyle = LABEL_COLORS.white;
  ctx.fillRect(0, 0, layout.widthMm, layout.heightMm);

  const overflow = [...layout.overflow];

  // 1) الشريط الأخضر + اللوجو + LOMA
  ctx.fillStyle = LABEL_COLORS.green;
  ctx.fillRect(layout.header.x, layout.header.y, layout.header.w, layout.header.h);
  drawLogo(ctx, layout.logo, options.logo);
  {
    // LOMA في النصف العلوي من الهيدر، والشعار الثابت تحته
    const fit = fitOneLine(ctx, layout.brand.text, layout.brand.rect.w, layout.brand.fontMm, '800');
    drawText(
      ctx,
      fit.text,
      layout.brand.rect.x,
      layout.brand.rect.y + layout.brand.rect.h / 2 + fit.size * 0.36,
      { size: fit.size, weight: '800', color: LABEL_COLORS.white, align: 'left', rtl: false }
    );
  }
  {
    const sl = layout.slogan;
    const fit = fitOneLine(ctx, sl.text, sl.w, sl.fontMm, sl.weight);
    if (fit.truncated) overflow.push('الشعار أطول من الشريط — اختر مقاسًا أكبر');
    drawText(ctx, fit.text, sl.x, sl.y + sl.h / 2 + fit.size * 0.36, {
      size: fit.size,
      weight: sl.weight,
      color: sl.color,
      align: 'left',
      rtl: true,
    });
  }
  // QR داخل الهيدر على خلفية بيضاء
  drawQr(ctx, layout.qr, data.barcode || layout.barcode.value, overflow);

  // 2) شريط أخضر/أصفر/أحمر
  for (const seg of layout.strip.segments) {
    ctx.fillStyle = seg.color;
    ctx.fillRect(seg.rect.x, seg.rect.y, seg.rect.w, seg.rect.h);
  }

  // 3) الاسم
  drawMultiline(ctx, layout.name, overflow);

  // 4) العبوة · الوزن
  drawSingle(ctx, layout.pack, overflow, 'العبوة والوزن');

  // 5) LOT على شريحة صفراء
  {
    const lot = drawSingle(ctx, layout.lot, overflow, 'رقم التشغيلة', false);
    const padX = Math.max(0.7, layout.lot.fontMm * 0.35);
    const chipW = Math.min(layout.lot.w, lot.width + padX * 2);
    const chipH = Math.min(layout.lot.h, lot.size * 1.55);
    const chipX = layout.lot.x + layout.lot.w - chipW;
    const chipY = layout.lot.y + (layout.lot.h - chipH) / 2;
    roundedRect(ctx, { x: chipX, y: chipY, w: chipW, h: chipH }, Math.min(1, chipH / 3), LABEL_COLORS.yellow);
    drawText(ctx, lot.text, chipX + chipW - padX, chipY + chipH / 2 + lot.size * 0.35, {
      size: lot.size,
      weight: '800',
      align: 'right',
      rtl: true,
      color: LABEL_COLORS.greenDark,
    });
  }

  // 6) الإنتاج والانتهاء (الانتهاء أحمر)
  {
    const { rect, fontMm, production, expiry, twoLines } = layout.dates;
    if (twoLines) {
      const fitP = fitOneLine(ctx, `إنتاج ${production}`, rect.w, fontMm, '600');
      drawText(ctx, fitP.text, rect.x + rect.w, rect.y + fitP.size * 0.82, {
        size: fitP.size,
        weight: '600',
        align: 'right',
        rtl: true,
      });
      const fitE = fitOneLine(ctx, `انتهاء ${expiry}`, rect.w, fontMm, '700');
      drawText(ctx, fitE.text, rect.x + rect.w, rect.y + fitP.size * 1.2 + fitE.size * 0.82, {
        size: fitE.size,
        weight: '700',
        align: 'right',
        rtl: true,
        color: LABEL_COLORS.red,
      });
    } else {
      let size = fontMm;
      let prod = `إنتاج ${production}`;
      let exp = `انتهاء ${expiry}`;
      let gap = size * 0.55;
      while (size > MIN_FONT_MM) {
        setFont(ctx, size, '600');
        const wp = measure(ctx, prod);
        const we = measure(ctx, exp);
        if (wp + we + gap <= rect.w) break;
        size *= 0.94;
        gap = size * 0.55;
      }
      setFont(ctx, size, '600');
      const wp = measure(ctx, prod);
      const we = measure(ctx, exp);
      const right = rect.x + rect.w;
      if (wp + we + gap > rect.w) overflow.push('التواريخ أطول من السطر');
      drawText(ctx, prod, right, rect.y + size * 0.82, {
        size,
        weight: '600',
        align: 'right',
        rtl: true,
      });
      drawText(ctx, exp, right - wp - gap, rect.y + size * 0.82, {
        size,
        weight: '700',
        align: 'right',
        rtl: true,
        color: LABEL_COLORS.red,
      });
    }
  }

  // 7) المكونات في سطر واحد
  drawSingle(ctx, layout.ingredients, overflow, 'المكونات');

  // 7b) العنوان الثابت أسفل الليبل: اسم المنشأ + العنوان التفصيلي (سطر أو سطران)
  drawSingle(ctx, layout.originTitle, overflow, 'العنوان');
  drawMultiline(ctx, layout.originAddress, overflow);

  // 8) الباركود + الأرقام
  drawBarcode(ctx, layout, overflow);

  return {
    widthPx,
    heightPx,
    dpi,
    overflow: Array.from(new Set(overflow)),
  };
}

/** تحميل لوجو لوما مرة واحدة (للمتصفح فقط) */
let logoPromise: Promise<HTMLImageElement | null> | null = null;
export function loadLabelLogo(): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (!logoPromise) {
    logoPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = '/logo.jpg';
    });
  }
  return logoPromise;
}
