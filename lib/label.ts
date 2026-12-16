/**
 * الليبلات — المصدر الوحيد للمقاسات والاتجاه والتخطيط وZPL.
 *
 * كل القياسات بالمليمتر. الواجهة ترسم نفس التخطيط على canvas (300DPI)
 * وتطبع الصورة نفسها، وZPL يُشتق من نفس المستطيلات — فلا تختلف المعاينة
 * عن الطباعة ولا عن الطابعة الحرارية.
 */

export const LABEL_COLORS = {
  green: '#2f6b3f',
  greenDark: '#1f4a2c',
  yellow: '#f2c94c',
  red: '#c0392b',
  cream: '#fbf7ea',
  ink: '#17251b',
  white: '#ffffff',
} as const;

export type LabelOrientation = 'portrait' | 'landscape';

export interface LabelSize {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface PrintSettings {
  version: 1;
  defaultSizeId: string;
  orientation: LabelOrientation;
  sizes: LabelSize[];
}

/** المقاس الثابت الافتراضي — 54 × 86 مم */
export const DEFAULT_LABEL_SIZE: LabelSize = {
  id: '54x86',
  name: '54×86 مم',
  widthMm: 54,
  heightMm: 86,
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  version: 1,
  defaultSizeId: DEFAULT_LABEL_SIZE.id,
  orientation: 'portrait',
  sizes: [DEFAULT_LABEL_SIZE],
};

export interface LabelData {
  productName: string;
  packType: string;
  weight: string;
  lot: string;
  productionDate: string;
  expiryDate: string;
  ingredients: string;
  barcode: string;
}

export const EMPTY_LABEL_DATA: LabelData = {
  productName: '',
  packType: 'برطمان',
  weight: '500 جم',
  lot: '',
  productionDate: '',
  expiryDate: '',
  ingredients: '',
  barcode: '',
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const round1 = (value: number) => Math.round(value * 10) / 10;

function cleanNumber(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(n) ? n : fallback;
}

function sizeName(width: number, height: number): string {
  return `${round1(width)}×${round1(height)} مم`;
}

function makeSizeId(width: number, height: number, taken: Set<string>): string {
  const base = `s${Math.round(width * 10)}x${Math.round(height * 10)}`;
  let id = base;
  let i = 2;
  while (taken.has(id)) id = `${base}-${i++}`;
  return id;
}

/**
 * تنقية إعدادات الطباعة القادمة من قاعدة البيانات أو الواجهة.
 * أي قيمة تالفة ترجع للافتراضي بدل تعطيل الشاشة.
 */
export function parsePrintSettings(raw: unknown): PrintSettings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawSizes = Array.isArray(source.sizes) ? source.sizes : [];
  const taken = new Set<string>();
  const sizes: LabelSize[] = [];

  for (const item of rawSizes.slice(0, 20)) {
    const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const width = round1(cleanNumber(rec.widthMm, 0));
    const height = round1(cleanNumber(rec.heightMm, 0));
    if (!(width >= 10 && width <= 300 && height >= 10 && height <= 300)) continue;
    let id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 40) : '';
    if (!id || taken.has(id)) id = makeSizeId(width, height, taken);
    taken.add(id);
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim().slice(0, 40)
        : sizeName(width, height);
    sizes.push({ id, name, widthMm: width, heightMm: height });
  }

  if (sizes.length === 0) sizes.push({ ...DEFAULT_LABEL_SIZE });
  if (!sizes.some((s) => s.id === DEFAULT_LABEL_SIZE.id)) {
    // keep 54×86 available even after old/broken saved settings
    const already = sizes.some(
      (s) => s.widthMm === DEFAULT_LABEL_SIZE.widthMm && s.heightMm === DEFAULT_LABEL_SIZE.heightMm
    );
    if (!already) sizes.unshift({ ...DEFAULT_LABEL_SIZE });
  }

  const requestedDefault = typeof source.defaultSizeId === 'string' ? source.defaultSizeId : '';
  const defaultSizeId = sizes.some((s) => s.id === requestedDefault)
    ? requestedDefault
    : sizes.find((s) => s.id === DEFAULT_LABEL_SIZE.id)?.id ?? sizes[0].id;

  const orientation: LabelOrientation =
    source.orientation === 'landscape' ? 'landscape' : 'portrait';

  return { version: 1, defaultSizeId, orientation, sizes };
}

/** المقاس الفعلي بعد تطبيق الاتجاه (العرض × الطول) */
export function labelDimensions(
  size: LabelSize,
  orientation: LabelOrientation
): { widthMm: number; heightMm: number } {
  return orientation === 'landscape'
    ? { widthMm: size.heightMm, heightMm: size.widthMm }
    : { widthMm: size.widthMm, heightMm: size.heightMm };
}

export function orientationLabel(orientation: LabelOrientation): string {
  return orientation === 'landscape' ? 'بالعرض' : 'بالطول';
}

/** تاريخ ISO → DD/MM/YYYY (أرقام لاتينية واضحة على الليبل) */
export function formatLabelDate(value: string): string {
  const raw = (value || '').trim();
  if (!raw) return '—';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return raw;
}

export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelTextBox extends LabelRect {
  id: string;
  text: string;
  fontMm: number;
  maxLines: number;
  align: 'right' | 'center' | 'left';
  color: string;
  weight: '400' | '600' | '700' | '800';
}

export interface LabelLayout {
  widthMm: number;
  heightMm: number;
  orientation: LabelOrientation;
  marginMm: number;
  header: LabelRect;
  logo: LabelRect;
  brand: { text: string; rect: LabelRect; fontMm: number; color: string };
  qr: LabelRect;
  strip: { rect: LabelRect; segments: { color: string; rect: LabelRect }[] };
  name: LabelTextBox;
  pack: LabelTextBox;
  lot: LabelTextBox;
  dates: { rect: LabelRect; fontMm: number; production: string; expiry: string; twoLines: boolean };
  ingredients: LabelTextBox;
  barcode: { rect: LabelRect; bars: LabelRect; digits: LabelRect; fontMm: number; value: string };
  overflow: string[];
}

/**
 * تخطيط الليبل. العناصر الثمانية المطلوبة فقط:
 * شريط LOMA، الاسم، العبوة·الوزن، LOT، التواريخ، المكوّنات، الباركود، QR.
 */
export function buildLabelLayout(
  widthMm: number,
  heightMm: number,
  data: LabelData,
  orientation: LabelOrientation = 'portrait'
): LabelLayout {
  const W = clamp(widthMm, 10, 300);
  const H = clamp(heightMm, 10, 300);
  const compact = H < 65;
  const overflow: string[] = [];

  const margin = clamp(W * 0.045, 2.2, 4);
  const headerH = compact ? clamp(H * 0.17, 8.2, 11) : clamp(H * 0.17, 10, 26);
  const stripH = clamp(H * 0.014, 0.8, 1.5);
  const qrPad = Math.max(0.5, headerH * 0.055);
  const qrSize = Math.min(headerH * 0.84, W * 0.24);
  const qr: LabelRect = {
    x: W - margin - qrSize,
    y: (headerH - qrSize) / 2,
    w: qrSize,
    h: qrSize,
  };
  const logoD = Math.min(headerH * 0.58, Math.max(4, qr.x - margin - 12));
  const logo: LabelRect = { x: margin, y: (headerH - logoD) / 2, w: logoD, h: logoD };
  const brandX = logo.x + logo.w + Math.max(0.8, margin * 0.35);
  const brandW = Math.max(1, qr.x - margin * 0.3 - brandX);
  const brandFont = Math.min(headerH * 0.38, brandW * 0.42);

  const contentW = W - 2 * margin;
  const barcodeH = compact ? clamp(H * 0.21, 10.5, 13.5) : clamp(H * 0.19, 14, 30);
  const barcode: LabelRect = {
    x: margin,
    y: H - margin - barcodeH,
    w: contentW,
    h: barcodeH,
  };

  const nameFont = compact
    ? clamp(W * 0.062, 3.2, 5.8)
    : clamp(W * 0.087, 3.6, 9.5);
  const packFont = compact ? clamp(W * 0.043, 2.2, 3.3) : clamp(W * 0.051, 2.5, 5.2);
  const lotFont = compact ? clamp(W * 0.043, 2.2, 3.3) : clamp(W * 0.047, 2.4, 4.8);
  const dateFont = compact ? clamp(W * 0.038, 2, 3) : clamp(W * 0.041, 2.1, 4.2);
  const ingFont = compact ? clamp(W * 0.033, 1.8, 2.6) : clamp(W * 0.036, 1.9, 3.6);
  // عدد سطور الاسم التقديري — نحجز مساحة على قدر النص بدل سطرين/ثلاثة دائمًا
  const maxNameLines = compact ? 1 : H > 110 ? 3 : 2;
  const charsPerLine = Math.max(8, Math.floor(contentW / Math.max(1.5, nameFont * 0.55)));
  const nameLines = clamp(
    Math.ceil((data.productName || 'اسم المنتج').replace(/\s+/g, ' ').length / charsPerLine),
    1,
    maxNameLines
  );
  const nameH = nameLines * nameFont * 1.12;
  const packH = packFont * 1.24;
  const lotH = lotFont * (compact ? 1.5 : 1.85);
  const dateH = dateFont * (compact ? 1.2 : 2.3);
  const ingH = ingFont * 1.3;

  const yStart = headerH + stripH + (compact ? margin * 0.45 : margin * 0.7);
  const contentBottom = barcode.y - (compact ? margin * 0.35 : margin * 0.7);
  const available = contentBottom - yStart;
  const fixed = nameH + packH + lotH + dateH + ingH + (compact ? 3 : 4) * margin * 0.3;
  let gap = (available - fixed) / (compact ? 3 : 4);
  if (gap < 0) {
    overflow.push('المحتوى المطلوب أكبر من مقاس الليبل — أضف مقاسًا أكبر أو اختصر النصوص');
    gap = 0;
  }
  gap = Math.min(gap, compact ? 1.6 : Math.max(4, H * 0.1));

  let y = yStart;
  const name = {
    id: 'name',
    text: data.productName || 'اسم المنتج',
    x: margin,
    y,
    w: contentW,
    h: nameH,
    fontMm: nameFont,
    maxLines: nameLines,
    align: 'right' as const,
    color: LABEL_COLORS.ink,
    weight: '800' as const,
  };
  y += nameH + gap;

  const pack = {
    id: 'pack',
    text: [data.packType, data.weight].filter(Boolean).join(' · ') || 'برطمان · 500 جم',
    x: margin,
    y,
    w: contentW,
    h: packH,
    fontMm: packFont,
    maxLines: 1,
    align: 'right' as const,
    color: LABEL_COLORS.ink,
    weight: '600' as const,
  };
  y += packH + gap;

  const lot = {
    id: 'lot',
    text: data.lot ? `LOT ${data.lot}` : 'LOT —',
    x: margin,
    y,
    w: contentW,
    h: lotH,
    fontMm: lotFont,
    maxLines: 1,
    align: 'right' as const,
    color: LABEL_COLORS.ink,
    weight: '800' as const,
  };
  y += lotH + gap;

  const dates = {
    rect: { x: margin, y, w: contentW, h: dateH },
    fontMm: dateFont,
    production: formatLabelDate(data.productionDate),
    expiry: formatLabelDate(data.expiryDate),
    twoLines: !compact,
  };
  y += dateH + gap;

  const ingredients = {
    id: 'ingredients',
    text: data.ingredients || '—',
    x: margin,
    y,
    w: contentW,
    h: ingH,
    fontMm: ingFont,
    maxLines: 1,
    align: 'right' as const,
    color: LABEL_COLORS.ink,
    weight: '400' as const,
  };

  const digitsH = clamp(W * 0.05, 2.4, 3.8);
  const bars: LabelRect = {
    x: barcode.x,
    y: barcode.y,
    w: barcode.w,
    h: Math.max(1, barcode.h - digitsH - Math.max(0.6, barcode.h * 0.06)),
  };
  const digits: LabelRect = {
    x: barcode.x,
    y: barcode.y + barcode.h - digitsH,
    w: barcode.w,
    h: digitsH,
  };

  const check = (id: string, rect: LabelRect) => {
    if (
      rect.x < -0.01 ||
      rect.y < -0.01 ||
      rect.x + rect.w > W + 0.01 ||
      rect.y + rect.h > H + 0.01
    ) {
      overflow.push(`العنصر «${id}» خارج الإطار — قد يُقطع`);
    }
  };
  check('شريط LOMA', { x: 0, y: 0, w: W, h: headerH });
  check('QR', qr);
  check('اسم المنتج', name);
  check('العبوة والوزن', pack);
  check('التشغيلة', lot);
  check('التواريخ', dates.rect);
  check('المكونات', ingredients);
  check('الباركود', barcode);
  if (ingredients.y + ingredients.h > barcode.y + 0.01) {
    overflow.push('المكونات تتقاطع مع الباركود — المقاس ضيق');
  }
  if (qrSize < 6.5) overflow.push('QR صغير جدًا لهذا المقاس');
  if (barcodeH < 8.5) overflow.push('الباركود صغير جدًا لهذا المقاس');

  const stripRect: LabelRect = { x: 0, y: headerH, w: W, h: stripH };
  const segW = W / 3;
  const strip = {
    rect: stripRect,
    segments: [
      { color: LABEL_COLORS.greenDark, rect: { x: 0, y: stripRect.y, w: segW, h: stripH } },
      { color: LABEL_COLORS.yellow, rect: { x: segW, y: stripRect.y, w: segW, h: stripH } },
      { color: LABEL_COLORS.red, rect: { x: segW * 2, y: stripRect.y, w: segW, h: stripH } },
    ],
  };

  return {
    widthMm: W,
    heightMm: H,
    orientation,
    marginMm: margin,
    header: { x: 0, y: 0, w: W, h: headerH },
    logo,
    brand: { text: 'LOMA', rect: { x: brandX, y: 0, w: brandW, h: headerH }, fontMm: brandFont, color: LABEL_COLORS.white },
    qr,
    strip,
    name,
    pack,
    lot,
    dates,
    ingredients,
    barcode: { rect: barcode, bars, digits, fontMm: digitsH, value: data.barcode },
    overflow: Array.from(new Set(overflow)),
  };
}

/* ========================================================================== */
/* ZPL — نفس المقاس والاتجاه ونفس المستطيلات                                  */
/* ========================================================================== */

const ZPL_DOTS_PER_MM = 8; // 203 dpi

function zplEscape(value: string): string {
  return String(value || '')
    .replace(/[\^~\\]/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function zplText(
  x: number,
  y: number,
  fontDots: number,
  text: string,
  opts: { reverse?: boolean; widthDots?: number; lines?: number; align?: 'L' | 'C' | 'R' } = {}
): string {
  const font = Math.max(8, Math.round(fontDots));
  const box = opts.widthDots
    ? `^FB${Math.round(opts.widthDots)},${opts.lines ?? 1},0,${opts.align ?? 'R'},0`
    : '';
  return `^FO${Math.round(x)},${Math.round(y)}^A0N,${font},${font}${opts.reverse ? '^FR' : ''}${box}^FD${zplEscape(text)}^FS`;
}

/**
 * ZPL بنفس مقاس الليبل واتجاهه. الطابعات الحرارية أحادية اللون، لذلك
 * الأشرطة الملوّنة تظهر كتدرّج رمادي/أسود — المقاس والمحتوى والباركود
 * وQR هي نفسها في المعاينة والطباعة.
 */
export function makeZpl(layout: LabelLayout): string {
  const dpm = ZPL_DOTS_PER_MM;
  const W = Math.round(layout.widthMm * dpm);
  const H = Math.round(layout.heightMm * dpm);
  const parts: string[] = [
    '^XA',
    '^CI28',
    `^PW${W}`,
    `^LL${H}`,
    '^LH0,0',
    // الشريط الأخضر (أسود على الطابعة الحرارية)
    `^FO0,0^GB${W},${Math.round(layout.header.h * dpm)},${Math.round(layout.header.h * dpm)}^FS`,
    zplText(
      layout.brand.rect.x * dpm,
      layout.header.h * dpm * 0.28,
      layout.brand.fontMm * dpm,
      layout.brand.text,
      { reverse: true }
    ),
    // خلفية بيضاء لـ QR فوق الشريط الأسود — وإلا اختلطت الوحدات
    `^FO${Math.round(layout.qr.x * dpm) - 4},${Math.round(layout.qr.y * dpm) - 4}^GB${Math.round(layout.qr.w * dpm) + 8},${Math.round(layout.qr.h * dpm) + 8},${Math.round(layout.qr.h * dpm) + 8},W^FS`,
    // QR داخل الهيدر
    `^FO${Math.round(layout.qr.x * dpm)},${Math.round(layout.qr.y * dpm)}^BQN,2,${layout.qr.w * dpm >= 95 ? 3 : 2}^FDLA,${zplEscape(layout.barcode.value)}^FS`,
    // الاسم (قد يلتف على سطرين)
    zplText(layout.name.x * dpm, layout.name.y * dpm, layout.name.fontMm * dpm, layout.name.text, {
      widthDots: layout.name.w * dpm,
      lines: layout.name.maxLines,
      align: 'R',
    }),
    zplText(layout.pack.x * dpm, layout.pack.y * dpm, layout.pack.fontMm * dpm, layout.pack.text, {
      widthDots: layout.pack.w * dpm,
      align: 'R',
    }),
    zplText(layout.lot.x * dpm, layout.lot.y * dpm, layout.lot.fontMm * dpm, layout.lot.text, {
      widthDots: layout.lot.w * dpm,
      align: 'R',
    }),
  ];

  if (layout.dates.twoLines) {
    parts.push(
      zplText(
        layout.dates.rect.x * dpm,
        layout.dates.rect.y * dpm,
        layout.dates.fontMm * dpm,
        `إنتاج ${layout.dates.production}`,
        { widthDots: layout.dates.rect.w * dpm, align: 'R' }
      ),
      zplText(
        layout.dates.rect.x * dpm,
        (layout.dates.rect.y + layout.dates.fontMm * 1.2) * dpm,
        layout.dates.fontMm * dpm,
        `انتهاء ${layout.dates.expiry}`,
        { widthDots: layout.dates.rect.w * dpm, align: 'R' }
      )
    );
  } else {
    parts.push(
      zplText(
        layout.dates.rect.x * dpm,
        layout.dates.rect.y * dpm,
        layout.dates.fontMm * dpm,
        `إنتاج ${layout.dates.production} · انتهاء ${layout.dates.expiry}`,
        { widthDots: layout.dates.rect.w * dpm, align: 'R' }
      )
    );
  }

  parts.push(
    zplText(
      layout.ingredients.x * dpm,
      layout.ingredients.y * dpm,
      layout.ingredients.fontMm * dpm,
      layout.ingredients.text,
      { widthDots: layout.ingredients.w * dpm, align: 'R' }
    )
  );

  const moduleWidth = clamp(Math.floor((layout.barcode.bars.w * dpm) / 150), 1, 3);
  const barHeight = Math.round(layout.barcode.bars.h * dpm);
  parts.push(
    `^FO${Math.round(layout.barcode.bars.x * dpm)},${Math.round(layout.barcode.bars.y * dpm)}^BY${moduleWidth},2.5,${barHeight}^BCN,${barHeight},N,N,N^FD${zplEscape(layout.barcode.value)}^FS`,
    // الأرقام تحت الباركود كسطر مستقل واضح
    zplText(
      layout.barcode.digits.x * dpm,
      layout.barcode.digits.y * dpm,
      layout.barcode.digits.h * dpm * 0.82,
      layout.barcode.value,
      { widthDots: layout.barcode.digits.w * dpm, align: 'C' }
    )
  );
  parts.push('^XZ');
  return parts.join('\n');
}

/** أبعاد صفحة ZPL بالـ dots — للاختبار والعرض */
export function zplPageSize(layout: LabelLayout): { widthDots: number; heightDots: number } {
  return {
    widthDots: Math.round(layout.widthMm * ZPL_DOTS_PER_MM),
    heightDots: Math.round(layout.heightMm * ZPL_DOTS_PER_MM),
  };
}
