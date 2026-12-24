/**
 * شيتات اختبار الطباعة (T1/T2/T3) — لا تعتمد على بيانات منتج.
 * كل القياسات بالمليمتر، والرسم على canvas بنفس دقة الطابعة.
 */
import QRCode from 'qrcode';
import { barcodeBars } from './label-render';
import { LABEL_COLORS } from './label';

export type TestSheetKind = 'doctor' | 'ruler' | 'barcode';

export interface TestSheetOptions {
  widthMm: number;
  heightMm: number;
  dpi: number;
  dateLabel: string;
  sizeLabel: string;
  value?: string;
}

const INK = '#111111';

function setup(canvas: HTMLCanvasElement, widthMm: number, heightMm: number, dpi: number) {
  const scale = dpi / 25.4;
  canvas.width = Math.max(1, Math.round(widthMm * scale));
  canvas.height = Math.max(1, Math.round(heightMm * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthMm, heightMm);
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineCap = 'butt';
  return ctx;
}

function font(ctx: CanvasRenderingContext2D, mm: number, weight = '700') {
  ctx.font = `${weight} ${Math.max(1.2, mm)}px "Arial", "Segoe UI", Tahoma, sans-serif`;
  ctx.textBaseline = 'alphabetic';
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  sizeMm: number,
  align: CanvasTextAlign = 'right',
  weight = '700'
) {
  font(ctx, sizeMm, weight);
  ctx.textAlign = align;
  ctx.fillStyle = INK;
  ctx.fillText(value, x, y);
}

function frame(ctx: CanvasRenderingContext2D, widthMm: number, heightMm: number) {
  const t = 1;
  ctx.lineWidth = t;
  ctx.strokeRect(t / 2, t / 2, widthMm - t, heightMm - t);
}

function cross(ctx: CanvasRenderingContext2D, x: number, y: number, size = 3) {
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.moveTo(x - size / 2, y);
  ctx.lineTo(x + size / 2, y);
  ctx.moveTo(x, y - size / 2);
  ctx.lineTo(x, y + size / 2);
  ctx.stroke();
}

/**
 * علامة الاتجاه: سهم ▲ + كلمة TOP في أعلى الشيت (وسط الحافة العلوية).
 * لو الطباعة طلعت مقلوبة 180° تعرف فورًا أن الأعلى في الأسفل.
 * لا تُرسم على الليبل الحقيقي — شيتات الاختبار فقط.
 */
function topMarker(ctx: CanvasRenderingContext2D, W: number) {
  const cx = W / 2;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.moveTo(cx, 0.9);
  ctx.lineTo(cx + 1.6, 3.0);
  ctx.lineTo(cx - 1.6, 3.0);
  ctx.closePath();
  ctx.fill();
  text(ctx, 'TOP', cx + 2.2, 2.9, 2.2, 'left', '800');
}

function drawDoctor(ctx: CanvasRenderingContext2D, o: TestSheetOptions) {
  const W = o.widthMm;
  const H = o.heightMm;
  frame(ctx, W, H);
  topMarker(ctx, W);

  // مربع أسود 20×20 مم عند الأصل (داخل الإطار)
  ctx.fillStyle = '#000000';
  ctx.fillRect(1, 1, 20, 20);

  // مسطرة أفقية أسفل الليبل: كل 1 مم، وكل 10 مم أطول مع رقم
  const baseY = H - 2.5;
  ctx.strokeStyle = INK;
  for (let mm = 0; mm <= Math.floor(W - 1); mm++) {
    const major = mm % 10 === 0;
    const mid = mm % 5 === 0;
    ctx.lineWidth = major ? 0.35 : 0.18;
    ctx.beginPath();
    ctx.moveTo(1 + mm, baseY);
    ctx.lineTo(1 + mm, baseY - (major ? 5 : mid ? 3 : 1.8));
    ctx.stroke();
    if (major) text(ctx, String(mm), 1 + mm + 0.4, baseY - 5.4, 2.1, 'left', '600');
  }

  // مسطرة رأسية على اليسار
  const baseX = 1;
  for (let mm = 0; mm <= Math.floor(H - 1); mm++) {
    const major = mm % 10 === 0;
    const mid = mm % 5 === 0;
    ctx.lineWidth = major ? 0.35 : 0.18;
    ctx.beginPath();
    ctx.moveTo(baseX, 1 + mm);
    ctx.lineTo(baseX + (major ? 5 : mid ? 3 : 1.8), 1 + mm);
    ctx.stroke();
  }

  // علامات الزوايا
  cross(ctx, 3, 3, 2.4);
  cross(ctx, W - 3, 3, 2.4);
  cross(ctx, 3, H - 3, 2.4);
  cross(ctx, W - 3, H - 3, 2.4);

  // نص الاختبار — لا يغطي المربع
  const x = Math.min(W - 3, 24);
  text(ctx, 'LOMA PRINT TEST', x, 8, Math.min(4.2, W * 0.075), 'right', '800');
  text(ctx, o.dateLabel, x, 13.4, 2.8, 'right', '600');
  text(ctx, o.sizeLabel, x, 17.8, 2.6, 'right', '600');
  text(ctx, `${o.dpi} DPI`, x, 21.8, 2.4, 'right', '400');
  if (H > 70) {
    text(ctx, 'BLACK SQUARE 20×20 mm', x, 26.4, 2.3, 'right', '400');
    text(ctx, 'FRAME 1 mm · RULER 10 mm', x, 30.2, 2.3, 'right', '400');
  }
}

function drawRuler(ctx: CanvasRenderingContext2D, o: TestSheetOptions) {
  const W = o.widthMm;
  const H = o.heightMm;
  frame(ctx, W, H);
  topMarker(ctx, W);

  const top = 6;
  for (let mm = 0; mm <= Math.floor(W - 1); mm++) {
    const major = mm % 10 === 0;
    ctx.lineWidth = major ? 0.4 : 0.18;
    ctx.beginPath();
    ctx.moveTo(1 + mm, top);
    ctx.lineTo(1 + mm, top + (major ? 6 : mm % 5 === 0 ? 3.4 : 2));
    ctx.stroke();
    if (major && mm > 0 && mm < W - 3) {
      text(ctx, String(mm), 1 + mm, top - 1.2, 2.2, 'center', '600');
    }
  }

  const left = 12;
  for (let mm = 0; mm <= Math.floor(H - left - 2); mm++) {
    const major = mm % 10 === 0;
    ctx.lineWidth = major ? 0.4 : 0.18;
    ctx.beginPath();
    ctx.moveTo(1, left + mm);
    ctx.lineTo(1 + (major ? 6 : mm % 5 === 0 ? 3.4 : 2), left + mm);
    ctx.stroke();
    if (major && mm > 0 && mm < H - left - 3) {
      text(ctx, String(mm), 8.2, left + mm + 0.9, 2.1, 'left', '600');
    }
  }

  cross(ctx, 3, 3, 2.6);
  cross(ctx, W - 3, 3, 2.6);
  cross(ctx, 3, H - 3, 2.6);
  cross(ctx, W - 3, H - 3, 2.6);

  text(ctx, 'LOMA RULER', W - 3, H - 8, Math.min(4.4, W * 0.08), 'right', '800');
  text(ctx, o.sizeLabel, W - 3, H - 4, 2.8, 'right', '600');
  text(ctx, '100 mm must measure 100 mm', W - 3, H - 16, 2.4, 'right', '400');
}

function drawBarcode(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  value: string,
  label: string
) {
  const parsed = barcodeBars(value);
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  if (!parsed) {
    frame(ctx, width, height);
    text(ctx, 'BARCODE ERROR', x + width - 1, y + height / 2, 2.5, 'right', '700');
    return;
  }
  const scaleX = width / parsed.width;
  for (const bar of parsed.bars) {
    const bx = x + (bar.x - bar.w / 2) * scaleX;
    ctx.fillRect(bx, y, Math.max(0.02, bar.w * scaleX), height);
  }
  font(ctx, Math.min(2.6, height * 0.22), '600');
  ctx.fillText(label, x + width - 1, y - 0.8);
}

function drawBarcodeSheet(ctx: CanvasRenderingContext2D, o: TestSheetOptions) {
  const W = o.widthMm;
  const H = o.heightMm;
  frame(ctx, W, H);
  topMarker(ctx, W);
  const value = o.value || '6224000000001';
  text(ctx, 'LOMA BARCODE TEST', W - 3, 7, Math.min(4.2, W * 0.075), 'right', '800');
  text(ctx, value, W - 3, 10.8, 2.6, 'right', '600');

  const avail = W - 6;
  const barsH = Math.max(7, Math.min(11, (H - 32) / 5));
  drawBarcode(ctx, 3, 14, avail, barsH, value, '1 · 0.15 mm');
  drawBarcode(ctx, 3, 27, avail, barsH, value, '2 · 0.20 mm');
  drawBarcode(ctx, 3, 40, avail, barsH, value, '3 · 0.25 mm');

  // QR 20×20 مم تقريبًا
  const qrSize = Math.min(22, W - 6, H - 52);
  const qx = 3;
  const qy = H - qrSize - 3;
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const modules = qr.modules.size;
    const data = qr.modules.data;
    const quiet = 2;
    const module = qrSize / (modules + quiet * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(qx, qy, qrSize, qrSize);
    ctx.fillStyle = INK;
    for (let row = 0; row < modules; row++) {
      for (let col = 0; col < modules; col++) {
        if (data[row * modules + col]) {
          ctx.fillRect(
            qx + (col + quiet) * module,
            qy + (row + quiet) * module,
            module + 0.01,
            module + 0.01
          );
        }
      }
    }
  } catch {
    text(ctx, 'QR ERROR', qx + qrSize, qy + qrSize, 2.5, 'right', '700');
  }
  text(ctx, `QR · ${value}`, W - 3, H - 4, 2.3, 'right', '600');
  text(ctx, o.sizeLabel, W - 3, H - 1.4, 1.9, 'right', '400');
}

export function renderTestSheet(
  canvas: HTMLCanvasElement,
  kind: TestSheetKind,
  options: TestSheetOptions
): { widthPx: number; heightPx: number } {
  const ctx = setup(canvas, options.widthMm, options.heightMm, options.dpi);
  if (!ctx) {
    canvas.width = 1;
    canvas.height = 1;
    return { widthPx: 1, heightPx: 1 };
  }
  if (kind === 'doctor') drawDoctor(ctx, options);
  else if (kind === 'ruler') drawRuler(ctx, options);
  else drawBarcodeSheet(ctx, options);
  return { widthPx: canvas.width, heightPx: canvas.height };
}

export const TEST_SHEET_LABEL: Record<TestSheetKind, string> = {
  doctor: 'T1 · مربع أسود وإطار',
  ruler: 'T2 · مسطرة 10 مم',
  barcode: 'T3 · باركود وQR',
};

export const LABEL_TEST_BG = LABEL_COLORS.cream;
