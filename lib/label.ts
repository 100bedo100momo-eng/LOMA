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

/**
 * الاتجاه الثابت الوحيد لكل الليبلات: 60 عرض × 80 طول للمقاس 80×60 (والمقاس 4×5 = 50×40).
 * لا يُعرض للمستخدم ولا يُحفظ كاختيار؛ أي قيمة قديمة محفوظة تُتجاهل.
 */
export const LABEL_ORIENTATION: LabelOrientation = 'landscape';

export interface LabelSize {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
}

export type LabelDpi = 203 | 300;
export type CommandLanguage = 'tspl' | 'zpl' | 'raster';
export type MediaType = 'direct-thermal' | 'thermal-transfer';
export type SensorType = 'gap' | 'black-mark' | 'continuous';

/**
 * عقد الطابعة — نفس فكرة BarTender: المقاس الفعلي والـ DPI ولغة الأوامر
 * ونوع الوسائط والحساس والإزاحات جزء من إعداد الطباعة، لا افتراضات في الكود.
 */
export interface PrinterProfile {
  printerName: string;
  model: string;
  dpi: LabelDpi;
  commandLanguage: CommandLanguage;
  mediaType: MediaType;
  sensorType: SensorType;
  darkness: number;
  speed: number;
  offsetXMm: number;
  offsetYMm: number;
  gapMm: number;
  printableWidthMm: number;
  /** محرك الأوامر الخام اختياري — المتصفح يظل المحرك الأساسي */
  rawBridgeEnabled: boolean;
  /** عنوان الجسر المحلي على نفس اللابتوب (لا يوجد سر في حزمة العميل) */
  bridgeUrl: string;
  /**
   * دوران الصفحة 180° — لو الليبل طالع مقلوبًا من الطابعة. طبقة فوق التخطيط:
   * التصميم نفسه لا يتغير. يُطبَّق على صفحة الطباعة (CSS) وعلى DIRECTION/^POI في الأوامر الخام.
   */
  rotate180: boolean;
}

export interface PrintSettings {
  version: 2;
  defaultSizeId: string;
  orientation: LabelOrientation;
  sizes: LabelSize[];
  printer: PrinterProfile;
}

export const DEFAULT_PRINTER_PROFILE: PrinterProfile = {
  printerName: '',
  model: '',
  // 203dpi هو الأكثر شيوعًا في طابعات الليبل المكتبية، لكنه قابل للتغيير.
  dpi: 203,
  // لا نفترض ZPL: معظم Xprinter يتكلم TSPL. نبدأ بالـ raster الآمن.
  commandLanguage: 'raster',
  mediaType: 'direct-thermal',
  sensorType: 'gap',
  darkness: 8,
  speed: 4,
  offsetXMm: 0,
  offsetYMm: 0,
  // قيمة قابلة للضبط — تُأكَّد من فجوة الورق الفعلية عند المعايرة.
  gapMm: 2,
  printableWidthMm: 80,
  rawBridgeEnabled: false,
  bridgeUrl: 'http://127.0.0.1:17801',
  rotate180: false,
};

/** المقاس الافتراضي الجديد — 80 × 60 مم */
export const DEFAULT_LABEL_SIZE: LabelSize = {
  id: 'label-80x60',
  name: '80×60 مم',
  widthMm: 80,
  heightMm: 60,
};

/** المقاس الثاني «4×5» = 40 × 50 مم (4×5 سم) — يُضاف جنب الافتراضي */
export const SECOND_LABEL_SIZE: LabelSize = {
  id: 'label-40x50',
  name: '4×5 سم',
  widthMm: 40,
  heightMm: 50,
};

/**
 * المقاس القديم 54 × 86 — لم يعد افتراضيًا ولا يُفرض تلقائيًا.
 * يبقى متاحًا فقط إذا أضافه المستخدم بنفسه ويمكن حذفه.
 */
export const LEGACY_LABEL_SIZE_ID = '54x86';

/** المسافة الآمنة من أي حافة قبل منع الطباعة (مم) */
export const MAX_SAFE_OFFSET_MM = 5;

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  version: 2,
  defaultSizeId: DEFAULT_LABEL_SIZE.id,
  orientation: LABEL_ORIENTATION,
  sizes: [{ ...DEFAULT_LABEL_SIZE }, { ...SECOND_LABEL_SIZE }],
  printer: DEFAULT_PRINTER_PROFILE,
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

function cleanText(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

function cleanInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(cleanNumber(value, fallback));
  return Number.isFinite(n) ? clamp(n, min, max) : fallback;
}

function cleanStep(value: unknown, fallback: number): number {
  const n = cleanNumber(value, fallback);
  return Number.isFinite(n) ? Math.round(clamp(n, -20, 20) * 2) / 2 : fallback;
}

/** تنقية ملف الطابعة مع ترحيل الإعدادات القديمة (version 1 بلا printer) */
export function parsePrinterProfile(raw: unknown): PrinterProfile {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const dpi: LabelDpi = source.dpi === 300 ? 300 : 203;
  const commandLanguage: CommandLanguage =
    source.commandLanguage === 'tspl' || source.commandLanguage === 'zpl' ? source.commandLanguage : 'raster';
  const mediaType: MediaType =
    source.mediaType === 'thermal-transfer' ? 'thermal-transfer' : 'direct-thermal';
  const sensorType: SensorType =
    source.sensorType === 'black-mark' || source.sensorType === 'continuous'
      ? source.sensorType
      : 'gap';
  const rawUrl = cleanText(source.bridgeUrl, 120, DEFAULT_PRINTER_PROFILE.bridgeUrl);
  // الجسر محلي فقط — لا نقبل عنوانًا بعيدًا حتى لا يتحول لحل طباعة سحابي.
  const bridgeUrl = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?\/?$/i.test(rawUrl)
    ? rawUrl.replace(/\/$/, '')
    : DEFAULT_PRINTER_PROFILE.bridgeUrl;
  return {
    printerName: cleanText(source.printerName, 80),
    model: cleanText(source.model, 80),
    dpi,
    commandLanguage,
    mediaType,
    sensorType,
    darkness: cleanInt(source.darkness, 0, 15, DEFAULT_PRINTER_PROFILE.darkness),
    speed: cleanInt(source.speed, 1, 6, DEFAULT_PRINTER_PROFILE.speed),
    offsetXMm: cleanStep(source.offsetXMm, 0),
    offsetYMm: cleanStep(source.offsetYMm, 0),
    gapMm: Math.round(clamp(cleanNumber(source.gapMm, DEFAULT_PRINTER_PROFILE.gapMm), 0, 10) * 10) / 10,
    // 54 هو الافتراضي القديم لعرض الرأس — يُرحَّل إلى 80 (الافتراضي الجديد)
    printableWidthMm: (() => {
      const w = Math.round(clamp(cleanNumber(source.printableWidthMm, DEFAULT_PRINTER_PROFILE.printableWidthMm), 10, 300) * 10) / 10;
      return w === 54 ? DEFAULT_PRINTER_PROFILE.printableWidthMm : w;
    })(),
    rawBridgeEnabled: source.rawBridgeEnabled === true,
    bridgeUrl,
    rotate180: source.rotate180 === true,
  };
}

/**
 * تنقية إعدادات الطباعة القادمة من قاعدة البيانات أو الواجهة.
 * أي قيمة تالفة ترجع للافتراضي بدل تعطيل الشاشة.
 * version 1 (بدون printer) تُرحَّل تلقائيًا إلى version 2 بنفس المقاسات والاتجاه.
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

  if (sizes.length === 0) {
    // أول مرة (لا توجد إعدادات محفوظة): الافتراضي 80×60 + 4×5
    sizes.push({ ...DEFAULT_LABEL_SIZE }, { ...SECOND_LABEL_SIZE });
  }
  // لا نعيد أي مقاس تلقائيًا: لو حذفه المستخدم يبقى محذوفًا (المقاس الافتراضي يتبدل لأول مقاس متبقٍ)

  // الإعدادات القديمة كانت تعتمد 54×86 كافتراضي — نرحّلها للافتراضي الجديد
  let requestedDefault = typeof source.defaultSizeId === 'string' ? source.defaultSizeId : '';
  if (requestedDefault === LEGACY_LABEL_SIZE_ID) {
    // الافتراضي القديم 54×86 لم يعد افتراضيًا: المقاس الافتراضي الجديد 80×60 (يُضاف لو غاب)
    requestedDefault = DEFAULT_LABEL_SIZE.id;
    if (!sizes.some((s) => s.id === DEFAULT_LABEL_SIZE.id)) sizes.unshift({ ...DEFAULT_LABEL_SIZE });
  }
  const defaultSizeId = sizes.some((s) => s.id === requestedDefault)
    ? requestedDefault
    : sizes[0].id;

  // الاتجاه ثابت: أي قيمة محفوظة قديمة (portrait/landscape) تُتجاهل
  const orientation: LabelOrientation = LABEL_ORIENTATION;

  return {
    version: 2,
    defaultSizeId,
    orientation,
    sizes,
    printer: parsePrinterProfile(source.printer),
  };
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
  /** العنوان الثابت أسفل الليبل (سطر العنوان + سطر العنوان التفصيلي) */
  originTitle: LabelTextBox;
  originAddress: LabelTextBox;
  /** الشعار الثابت أسفل LOMA في الشريط العلوي */
  slogan: LabelTextBox;
  barcode: { rect: LabelRect; bars: LabelRect; digits: LabelRect; fontMm: number; value: string };
  overflow: string[];
}

/**
 * تخطيط الليبل. العناصر الثمانية المطلوبة فقط:
 * شريط LOMA، الاسم، العبوة·الوزن، LOT، التواريخ، المكوّنات، الباركود، QR.
 */
/* ========================================================================== */
/* ثوابت ثابتة على كل ليبل — لا تُعدَّل من شاشة المنتج                          */
/* ========================================================================== */

/** أصغر خط مسموح على الليبل (مم) */
export const LABEL_MIN_FONT_MM = 1.55;

/** العنوان الثابت أسفل الليبل */
export const LABEL_ORIGIN = {
  title: 'إنتاج لوما',
  address: 'مدينة العبور - الحي الأول - سنتر الشريف - شارع البريد - خلف سنتر العبور',
} as const;

/** الشعار الثابت في الشريط العلوي تحت LOMA */
export const LABEL_SLOGAN = 'إنتاج لوما للمواد الغذائية الفاخرة';

/** تقدير عرض نص عربي بالمليمتر (تقريبي، يكفي لاختيار سطر أو سطرين) */
function estimateWidthMm(text: string, fontMm: number): number {
  return text.length * fontMm * 0.52;
}

export function buildLabelLayout(
  widthMm: number,
  heightMm: number,
  data: LabelData,
  orientation: LabelOrientation = LABEL_ORIENTATION
): LabelLayout {
  const W = clamp(widthMm, 10, 300);
  const H = clamp(heightMm, 10, 300);
  const compact = H < 65;
  const overflow: string[] = [];

  const margin = clamp(W * 0.045, 2.2, 4);
  const headerH = compact ? clamp(H * 0.17, 8.2, 11) : clamp(H * 0.17, 10, 26);
  const stripH = clamp(H * 0.014, 0.8, 1.5);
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

  // الهيدر: LOMA في النصف العلوي، والشعار الثابت تحته في النصف السفلي
  const brandH = headerH * 0.52;
  const brandFont = Math.min(headerH * 0.3, brandW * 0.42);
  const sloganBoxH = headerH - brandH;
  const sloganFont = Math.min(sloganBoxH * 0.62, 2.6, brandW / (LABEL_SLOGAN.length * 0.52));
  if (sloganFont < LABEL_MIN_FONT_MM) {
    overflow.push('الشعار لا يتسع في شريط الليبل — اختر مقاسًا أكبر');
  }
  const slogan: LabelTextBox = {
    id: 'slogan',
    text: LABEL_SLOGAN,
    x: brandX,
    y: brandH,
    w: brandW,
    h: sloganBoxH,
    fontMm: Math.max(LABEL_MIN_FONT_MM, sloganFont),
    maxLines: 1,
    align: 'left' as const,
    color: LABEL_COLORS.white,
    weight: '600' as const,
  };

  const contentW = W - 2 * margin;
  const barcodeH = compact ? clamp(H * 0.2, 9, 13.5) : clamp(H * 0.19, 14, 30);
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
  const ingFont = compact ? clamp(W * 0.033, LABEL_MIN_FONT_MM, 2.6) : clamp(W * 0.036, 1.9, 3.6);
  // العنوان الثابت: سطر واحد إن اتسع، وإلا سطران — ولا ينزل الخط عن 1.55 مم
  const originTitleFont = clamp(W * 0.032, LABEL_MIN_FONT_MM, 2.4);
  const originAddrFont = compact
    ? LABEL_MIN_FONT_MM
    : clamp(W * 0.03, LABEL_MIN_FONT_MM, 2.2);
  const originAddrLines = estimateWidthMm(LABEL_ORIGIN.address, originAddrFont) <= contentW ? 1 : 2;
  // عدد سطور الاسم التقديري — نحجز مساحة على قدر النص بدل سطرين/ثلاثة دائمًا
  const maxNameLines = compact ? 1 : H > 110 ? 3 : 2;
  const charsPerLine = Math.max(8, Math.floor(contentW / Math.max(1.5, nameFont * 0.55)));
  const nameLines = clamp(
    Math.ceil((data.productName || 'اسم المنتج').replace(/\s+/g, ' ').length / charsPerLine),
    1,
    maxNameLines
  );
  // الشكل المضغوط (مقاس 4×5 سم) يحتاج تباعدًا أضيق كي يتسع العنوان الثابت دون أن يقص شيئًا
  const nameH = nameLines * nameFont * (compact ? 1.05 : 1.12);
  const packH = packFont * (compact ? 1.15 : 1.24);
  const lotH = lotFont * (compact ? 1.3 : 1.85);
  const dateH = dateFont * (compact ? 1.2 : 2.3);
  const ingH = ingFont * (compact ? 1.15 : 1.25);
  const originTitleH = originTitleFont * (compact ? 1.15 : 1.25);
  const originAddrH = originAddrFont * (compact ? 1.1 : 1.2) * originAddrLines;

  const yStart = headerH + stripH + (compact ? margin * 0.3 : margin * 0.7);
  const contentBottom = barcode.y - (compact ? margin * 0.25 : margin * 0.7);
  const available = contentBottom - yStart;
  const rows = 7;
  const fixed = nameH + packH + lotH + dateH + ingH + originTitleH + originAddrH;
  let gap = (available - fixed) / (rows - 1);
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
  y += ingH + gap;

  const originTitle: LabelTextBox = {
    id: 'origin-title',
    text: LABEL_ORIGIN.title,
    x: margin,
    y,
    w: contentW,
    h: originTitleH,
    fontMm: originTitleFont,
    maxLines: 1,
    align: 'right' as const,
    color: LABEL_COLORS.ink,
    weight: '800' as const,
  };
  y += originTitleH + gap;

  const originAddress: LabelTextBox = {
    id: 'origin-address',
    text: LABEL_ORIGIN.address,
    x: margin,
    y,
    w: contentW,
    h: originAddrH,
    fontMm: originAddrFont,
    maxLines: originAddrLines,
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
  check('العنوان', originTitle);
  check('عنوان المنشأ', originAddress);
  check('الباركود', barcode);
  if (originAddress.y + originAddress.h > barcode.y + 0.01) {
    overflow.push('عنوان المنشأ يتقاطع مع الباركود — المقاس ضيق');
  }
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
    brand: {
      text: 'LOMA',
      rect: { x: brandX, y: 0, w: brandW, h: brandH },
      fontMm: brandFont,
      color: LABEL_COLORS.white,
    },
    slogan,
    qr,
    strip,
    name,
    pack,
    lot,
    dates,
    ingredients,
    originTitle,
    originAddress,
    barcode: { rect: barcode, bars, digits, fontMm: digitsH, value: data.barcode },
    overflow: Array.from(new Set(overflow)),
  };
}

/* ========================================================================== */
/* ZPL — نفس المقاس والاتجاه ونفس المستطيلات                                  */
/* ========================================================================== */

export function dotsForMm(mm: number, dpi: number): number {
  // ceil: طول الصفحة يجب أن يغطي الليبل كاملًا ولا يقصّ آخره.
  // عند 203DPI يعطي 8 dots/mm بالضبط (54×86 = 432×688)، وعند 300DPI = 638×1016.
  return Math.ceil(mm * (dpi / 25.4));
}

export function labelDotSize(
  layout: Pick<LabelLayout, 'widthMm' | 'heightMm'>,
  dpi: number
): { widthDots: number; heightDots: number; dotsPerMm: number } {
  const dotsPerMm = dpi / 25.4;
  return {
    widthDots: Math.max(1, Math.ceil(layout.widthMm * dotsPerMm)),
    heightDots: Math.max(1, Math.ceil(layout.heightMm * dotsPerMm)),
    dotsPerMm,
  };
}

function zplEscape(value: string): string {
  return String(value || '')
    .replace(/[\^~\\]/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function tsplEscape(value: string): string {
  return String(value || '')
    .replace(/["\\]/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

/** أرقام فقط لأوامر الباركود — لا نسمح لأي نص المستخدم أن يصبح أمرًا */
function commandValue(value: string): string {
  return String(value || '').replace(/[^0-9A-Za-z._-]/g, '').slice(0, 40);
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
 * ZPL بنفس مقاس الليبل واتجاهه ودقة الطابعة في الملف الشخصي.
 * الطابعات الحرارية أحادية اللون، لذلك الأشرطة الملوّنة تظهر كتدرّج رمادي/أسود.
 */
export function makeZpl(
  layout: LabelLayout,
  profile: Pick<PrinterProfile, 'dpi' | 'offsetXMm' | 'offsetYMm' | 'rotate180'> = DEFAULT_PRINTER_PROFILE
): string {
  const dpm = profile.dpi / 25.4;
  const W = dotsForMm(layout.widthMm, profile.dpi);
  const H = dotsForMm(layout.heightMm, profile.dpi);
  const ox = dotsForMm(profile.offsetXMm, profile.dpi);
  const oy = dotsForMm(profile.offsetYMm, profile.dpi);
  const parts: string[] = [
    '^XA',
    // ^POI = طباعة مقلوبة 180° (الطباعة من الأسفل للأعلى) — لا تغيّر التخطيط
    ...(profile.rotate180 ? ['^POI'] : []),
    '^CI28',
    `^PW${W}`,
    `^LL${H}`,
    `^LH${ox},${oy}`,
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
    // الشعار على الشريط الأسود (عكس الألوان مثل LOMA)
    zplText(layout.slogan.x * dpm, layout.slogan.y * dpm, layout.slogan.fontMm * dpm, layout.slogan.text, {
      reverse: true,
    }),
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
    ),
    // العنوان الثابت أسفل الليبل
    zplText(
      layout.originTitle.x * dpm,
      layout.originTitle.y * dpm,
      layout.originTitle.fontMm * dpm,
      layout.originTitle.text,
      { widthDots: layout.originTitle.w * dpm, align: 'R' }
    ),
    zplText(
      layout.originAddress.x * dpm,
      layout.originAddress.y * dpm,
      layout.originAddress.fontMm * dpm,
      layout.originAddress.text,
      { widthDots: layout.originAddress.w * dpm, lines: layout.originAddress.maxLines, align: 'R' }
    )
  );

  const moduleWidth = clamp(Math.floor((layout.barcode.bars.w * dpm) / 150), 1, 3);
  const barHeight = Math.round(layout.barcode.bars.h * dpm);
  parts.push(
    `^FO${Math.round(layout.barcode.bars.x * dpm)},${Math.round(layout.barcode.bars.y * dpm)}^BY${moduleWidth},2.5,${barHeight}^BCN,${barHeight},N,N,N^FD${zplEscape(layout.barcode.value)}^FS`,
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

/** أبعاد صفحة ZPL بالـ dots — مشتقة من dpi الملف الشخصي وليست ثابتة على 203 */
export function zplPageSize(
  layout: Pick<LabelLayout, 'widthMm' | 'heightMm'>,
  dpi: number = DEFAULT_PRINTER_PROFILE.dpi
): { widthDots: number; heightDots: number } {
  const size = labelDotSize(layout, dpi);
  return { widthDots: size.widthDots, heightDots: size.heightDots };
}

/**
 * TSPL أصلي للعناصر اللاتينية والباركود/QR (اختبارات الجسر).
 * الليبل العربي الكامل يُرسل كـ BITMAP من نفس canvas حتى لا نعتمد على خط عربي
 * غير مضمون في firmware الطابعة.
 */
export function makeTspl(
  layout: LabelLayout,
  profile: Pick<
    PrinterProfile,
    'dpi' | 'darkness' | 'speed' | 'gapMm' | 'sensorType' | 'offsetXMm' | 'offsetYMm'
  > & { rotate180?: boolean } = DEFAULT_PRINTER_PROFILE,
  copies = 1
): string {
  const d = (mm: number) => dotsForMm(mm, profile.dpi);
  const W = layout.widthMm.toFixed(1);
  const H = layout.heightMm.toFixed(1);
  const gap = profile.sensorType === 'continuous' ? 0 : profile.gapMm;
  const value = commandValue(layout.barcode.value) || '0';
  const qrCell = Math.max(2, Math.min(10, Math.round((layout.qr.w * profile.dpi) / 25.4 / 25)));
  const barHeight = Math.max(20, d(layout.barcode.bars.h));
  const lines: string[] = [
    `SIZE ${W} mm,${H} mm`,
    `GAP ${gap.toFixed(1)} mm,0 mm`,
    `DIRECTION ${profile.rotate180 ? 1 : 0}`,
    `REFERENCE ${d(profile.offsetXMm)},${d(profile.offsetYMm)}`,
    `DENSITY ${Math.round(profile.darkness)}`,
    `SPEED ${Math.round(profile.speed)}`,
    'CLS',
    `TEXT ${d(layout.brand.rect.x)},${d(layout.header.h * 0.25)},"0",0,1,1,"LOMA"`,
  ];
  if (layout.barcode.value) {
    lines.push(
      `BARCODE ${d(layout.barcode.bars.x)},${d(layout.barcode.bars.y)},"128",${barHeight},+0,0,2,4,"${value}"`,
      `TEXT ${d(layout.barcode.digits.x)},${d(layout.barcode.bars.y + layout.barcode.bars.h + 0.5)},"0",0,1,1,"${value}"`
    );
  }
  if (value) {
    lines.push(`QRCODE ${d(layout.qr.x)},${d(layout.qr.y)},L,${qrCell},A,0,"${value}"`);
  }
  lines.push(`PRINT ${Math.max(1, Math.min(50, copies))},1`);
  return lines.join('\n');
}

export interface MonochromeBitmap {
  widthPx: number;
  heightPx: number;
  /** بكسلات 1-بت، MSB أولًا، 1 = أسود */
  bytes: Uint8Array;
}

/**
 * TSPL BITMAP لليبل كاملًا — نفس canvas ونفس المستطيلات، بدقة الملف الشخصي.
 * هذه هي الطريقة الآمنة للعربي واللوجو على طابعات TSPL.
 */
export function makeTsplBitmap(
  layout: LabelLayout,
  profile: Pick<
    PrinterProfile,
    'dpi' | 'darkness' | 'speed' | 'gapMm' | 'sensorType' | 'offsetXMm' | 'offsetYMm'
  > & { rotate180?: boolean },
  bitmap: MonochromeBitmap,
  copies = 1
): string {
  const widthBytes = Math.ceil(bitmap.widthPx / 8);
  const expected = widthBytes * bitmap.heightPx;
  if (bitmap.bytes.length !== expected) {
    throw new Error(`bitmap size mismatch: ${bitmap.bytes.length} != ${expected}`);
  }
  const gap = profile.sensorType === 'continuous' ? 0 : profile.gapMm;
  const hex = Array.from(bitmap.bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [
    `SIZE ${layout.widthMm.toFixed(1)} mm,${layout.heightMm.toFixed(1)} mm`,
    `GAP ${gap.toFixed(1)} mm,0 mm`,
    `DIRECTION ${(profile as { rotate180?: boolean }).rotate180 ? 1 : 0}`,
    // الإزاحة مطبّقة هنا أيضًا (كانت 0,0 فتتجاهل معايرة الإزاحة في مسار الجسر)
    `REFERENCE ${dotsForMm(profile.offsetXMm, profile.dpi)},${dotsForMm(profile.offsetYMm, profile.dpi)}`,
    `DENSITY ${Math.round(profile.darkness)}`,
    `SPEED ${Math.round(profile.speed)}`,
    'CLS',
    `BITMAP 0,0,${widthBytes},${bitmap.heightPx},0,${hex}`,
    `PRINT ${Math.max(1, Math.min(50, copies))},1`,
  ].join('\n');
}

/** ZPL GFA bitmap — نفس فكرة TSPL BITMAP لكن لمن يختار ZPL */
export function makeZplBitmap(
  layout: LabelLayout,
  profile: Pick<PrinterProfile, 'dpi' | 'offsetXMm' | 'offsetYMm' | 'rotate180'>,
  bitmap: MonochromeBitmap,
  copies = 1
): string {
  const widthBytes = Math.ceil(bitmap.widthPx / 8);
  const expected = widthBytes * bitmap.heightPx;
  if (bitmap.bytes.length !== expected) {
    throw new Error(`bitmap size mismatch: ${bitmap.bytes.length} != ${expected}`);
  }
  const hex = Array.from(bitmap.bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [
    '^XA',
    ...(profile.rotate180 ? ['^POI'] : []),
    '^CI28',
    `^PW${labelDotSize(layout, profile.dpi).widthDots}`,
    `^LL${labelDotSize(layout, profile.dpi).heightDots}`,
    `^LH${dotsForMm(profile.offsetXMm, profile.dpi)},${dotsForMm(profile.offsetYMm, profile.dpi)}`,
    `^FO0,0^GFA,${expected},${widthBytes},${bitmap.heightPx},${hex}^FS`,
    `^PQ${Math.max(1, Math.min(50, copies))}`,
    '^XZ',
  ].join('\n');
}

/**
 * شيت خام ثابت للاختبار: إطار + مربع أسود + باركود + LOMA RAW TEST.
 * لا يمر عبر المتصفح ولا يعتمد على صورة، فيكشف فورًا أي خطأ في تدفق الأوامر.
 */
export function makeRawTest(
  widthMm: number,
  heightMm: number,
  profile: Pick<
    PrinterProfile,
    'dpi' | 'commandLanguage' | 'darkness' | 'speed' | 'gapMm' | 'sensorType' | 'offsetXMm' | 'offsetYMm' | 'rotate180'
  >,
  value = '6224000000001'
): string {
  const d = (mm: number) => dotsForMm(mm, profile.dpi);
  const W = d(widthMm);
  const H = d(heightMm);
  const safe = commandValue(value) || '0';
  if (profile.commandLanguage === 'zpl') {
    return [
      '^XA',
      ...(profile.rotate180 ? ['^POI'] : []),
      '^CI28',
      `^PW${W}`,
      `^LL${H}`,
      `^LH${d(profile.offsetXMm)},${d(profile.offsetYMm)}`,
      `^FO0,0^GB${W},${H},${d(1)}^FS`,
      `^FO${d(2)},${d(2)}^GB${d(20)},${d(20)},${d(20)}^FS`,
      `^FO${d(2)},${d(28)}^A0N,${Math.max(12, d(4))},${Math.max(12, d(4))}^FDLOMA RAW TEST^FS`,
      `^FO${d(2)},${d(38)}^BY2,2,${Math.max(30, d(14))}^BCN,${Math.max(30, d(14))},N,N,N^FD${zplEscape(safe)}^FS`,
      `^FO${d(2)},${Math.max(d(10), H - d(16))}^A0N,${Math.max(12, d(4))},${Math.max(12, d(4))}^FD${zplEscape(safe)}^FS`,
      '^XZ',
    ].join('\n');
  }
  const gap = profile.sensorType === 'continuous' ? 0 : profile.gapMm;
  return [
    `SIZE ${widthMm.toFixed(1)} mm,${heightMm.toFixed(1)} mm`,
    `GAP ${gap.toFixed(1)} mm,0 mm`,
    `DIRECTION ${profile.rotate180 ? 1 : 0}`,
    `REFERENCE ${d(profile.offsetXMm)},${d(profile.offsetYMm)}`,
    `DENSITY ${Math.round(profile.darkness)}`,
    `SPEED ${Math.round(profile.speed)}`,
    'CLS',
    `BOX 0,0,${W - 1},${H - 1},${Math.max(1, d(1))}`,
    `BAR ${d(2)},${d(2)},${d(20)},${d(20)}`,
    `TEXT ${d(2)},${d(28)},"0",0,1,1,"LOMA RAW TEST"`,
    `BARCODE ${d(2)},${d(38)},"128",${Math.max(30, d(14))},+0,0,2,4,"${safe}"`,
    `TEXT ${d(2)},${Math.max(d(10), H - d(16))},"0",0,1,1,"${safe}"`,
    'PRINT 1,1',
  ].join('\n');
}

/* ========================================================================== */
/* فحص ما قبل الطباعة — يمنع الطباعة بدل ما الليبل يطلع مقطوع                  */
/* ========================================================================== */

export interface PreflightInput {
  /** المقاس الذي ستُرسل به المهمة (بعد الاتجاه) */
  jobWidthMm: number;
  jobHeightMm: number;
  /** المقاس المحفوظ المختار (قبل الاتجاه) — null لو لا يوجد */
  savedWidthMm: number | null;
  savedHeightMm: number | null;
  savedOrientation: LabelOrientation;
  /** هل فيه تعديلات غير محفوظة على الإعدادات؟ */
  dirty: boolean;
  offsetXMm: number;
  offsetYMm: number;
  printableWidthMm: number;
  /** عناصر خارج الإطار أو مقاس لا يكفي المحتوى */
  overflow: string[];
}

export interface PreflightResult {
  blockers: string[];
  warnings: string[];
}

export function preflightPrint(input: PreflightInput): PreflightResult {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const EPS = 0.05;

  if (input.dirty) {
    blockers.push('فيه إعدادات غير محفوظة — اضغط «حفظ الإعدادات» قبل الطباعة حتى يتطابق المقاس المطبوع مع المحفوظ');
  }
  if (input.savedWidthMm !== null && input.savedHeightMm !== null) {
    const saved = labelDimensions(
      { id: 'saved', name: '', widthMm: input.savedWidthMm, heightMm: input.savedHeightMm },
      input.savedOrientation
    );
    if (Math.abs(saved.widthMm - input.jobWidthMm) > EPS || Math.abs(saved.heightMm - input.jobHeightMm) > EPS) {
      blockers.push(
        `مقاس المهمة ${input.jobWidthMm}×${input.jobHeightMm} مم لا يطابق المقاس المحفوظ ${saved.widthMm}×${saved.heightMm} مم`
      );
    }
  }
  for (const [axis, value] of [
    ['X', input.offsetXMm],
    ['Y', input.offsetYMm],
  ] as const) {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_SAFE_OFFSET_MM) {
      blockers.push(
        `الإزاحة ${axis} = ${value} مم خارج الحد الآمن (±${MAX_SAFE_OFFSET_MM} مم) — رجّعها لقيمة صغيرة أو صفر من «معايرة الإزاحة»`
      );
    }
  }
  if (input.jobWidthMm > input.printableWidthMm + EPS) {
    blockers.push(
      `عرض الليبل ${input.jobWidthMm} مم أكبر من عرض رأس الطباعة (${input.printableWidthMm} مم) — الليبل هيتقص. عدّل «عرض رأس الطباعة» في ملف الطابعة أو اختر مقاسًا أصغر`
    );
  }
  for (const item of input.overflow) {
    blockers.push(item);
  }
  return { blockers, warnings };
}
