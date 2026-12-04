/**
 * تنسيقات لوما — مكان موحد للتقريب والعرض
 * كل الحسابات المالية تُقرّب لأقرب قرش، والأوزان لأقرب جرام.
 */

/** تقريب مالي إلى أقرب قرش (مكان واحد موحد) */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** تقريب وزن إلى أقرب جرام (3 كسور عشرية) */
export function roundWeight(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** عرض مبلغ بالجنيه المصري */
export function formatMoney(value: number | string | null | undefined): string {
  const n = typeof value === 'string' ? parseFloat(value) : value ?? 0;
  return `${n.toLocaleString('ar-EG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ج.م`;
}

/** عرض وزن بالكيلو */
export function formatWeight(value: number | string | null | undefined): string {
  const n = typeof value === 'string' ? parseFloat(value) : value ?? 0;
  return `${n.toLocaleString('ar-EG', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })} كجم`;
}

/** عرض رقم فاصل (للفواتير والأرقام) */
export function formatNumber(value: number | string | null | undefined): string {
  const n = typeof value === 'string' ? parseFloat(value) : value ?? 0;
  return n.toLocaleString('ar-EG');
}

/** وزن مقايس بالجرام (للطباعة: 0.35 كجم = 350 جم) */
export function toGrams(kg: number): string {
  return `${Math.round(kg * 1000)} جم`;
}

/** وزن محسوب من مبلغ وسعر الكيلو (إلى أقرب جرام) */
export function weightFromAmount(amount: number, pricePerKg: number): number {
  if (pricePerKg <= 0) return 0;
  return roundWeight(amount / pricePerKg);
}

// ===========================================================================
// التوقيت — كل عرض للوقت في لوما يمرّ من هنا
// ===========================================================================
/**
 * توقيت المحل. كل التواريخ مخزّنة في قاعدة البيانات كـ timestamptz (UTC)،
 * ويجب تحويلها عند العرض إلى توقيت القاهرة صراحةً — وإلا يعتمد التنسيق على
 * منطقة الجهاز، وعلى السيرفر (UTC) تظهر الفاتورة متأخرة ساعتين.
 */
export const STORE_TIME_ZONE = 'Africa/Cairo';

/** هل القيمة تاريخ فعلي؟ (نرفض الفارغ والنص غير الصالح قبل التنسيق) */
function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * أجزاء التاريخ/الوقت في توقيت المحل — مصدر واحد لكل التنسيقات.
 * تُرجع null لو القيمة غير صالحة.
 */
export function storeParts(value: string | Date | null | undefined): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} | null {
  const d = toDate(value);
  if (!d) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  // بعض المتصفحات تعيد الساعة "24" عند منتصف الليل
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour,
    minute: get('minute'),
    second: get('second'),
  };
}

/** تاريخ عربي بتوقيت المحل */
export function formatDate(value: string | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleDateString('ar-EG', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** تاريخ ووقت عربي بتوقيت المحل (الساعة والدقيقة) */
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleString('ar-EG', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

/** الوقت فقط بتوقيت المحل (مثال: ٦:١٠ م) */
export function formatTime(value: string | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleTimeString('ar-EG', {
    timeZone: STORE_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

/** رقمي: يوم/شهر/سنة بتوقيت المحل — للطباعة المضغوطة (مثال: 04/12/2026) */
export function formatDateShort(value: string | Date | null | undefined): string {
  const p = storeParts(value);
  if (!p) return '—';
  return `${p.day}/${p.month}/${p.year}`;
}

/** رقمي: يوم/شهر/سنة + ساعة:دقيقة بتوقيت المحل — مضغوط للجداول */
export function formatDateTimeShort(value: string | Date | null | undefined): string {
  const p = storeParts(value);
  if (!p) return '—';
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** تاريخ اليوم بالتوقيت المصري بصيغة ISO (YYYY-MM-DD) */
export function todayEgypt(): string {
  const p = storeParts(new Date());
  if (!p) return new Date().toISOString().slice(0, 10);
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * فرق توقيت القاهرة عن UTC بالدقائق عند لحظة معيّنة (ثابت 120 أو 180 صيفاً).
 * نحسبه فعلياً بدل تثبيت +02:00 لأن مصر تطبّق التوقيت الصيفي.
 */
function storeOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = get('hour') === 24 ? 0 : get('hour');
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  return Math.round((asIfUtc - instant.getTime()) / 60000);
}

/**
 * بداية يوم المحل (00:00 بتوقيت القاهرة) كلحظة ISO دقيقة.
 * تُستخدم في استعلامات «اليوم» حتى لا يتأثر الحد الفاصل بمنطقة السيرفر.
 */
export function startOfStoreDayIso(value: string | Date = new Date()): string {
  const p = storeParts(value);
  if (!p) return new Date().toISOString();
  const y = Number(p.year);
  const mo = Number(p.month);
  const da = Number(p.day);
  const wallClockAsUtc = Date.UTC(y, mo - 1, da, 0, 0, 0);
  // تمريرتان: الأولى تقدّر الإزاحة عند التقريب، والثانية تضبط لو تغيّر التوقيت الصيفي عند منتصف الليل
  let instant = wallClockAsUtc - storeOffsetMinutes(new Date(wallClockAsUtc)) * 60000;
  instant = wallClockAsUtc - storeOffsetMinutes(new Date(instant)) * 60000;
  return new Date(instant).toISOString();
}

/** نهاية يوم المحل (00:00 من اليوم التالي بتوقيت القاهرة) لتحديد نطاق اليوم */
export function endOfStoreDayIso(value: string | Date = new Date()): string {
  const start = new Date(startOfStoreDayIso(value));
  // نضيف 36 ساعة ثم نقتطع بداية اليوم التالي — يتجاوز أي تغيير في التوقيت الصيفي
  const nextDay = new Date(start.getTime() + 36 * 3600000);
  return startOfStoreDayIso(nextDay);
}

/** هل تاريخان يقعان في نفس يوم المحل؟ */
export function isSameStoreDay(a: string | Date | null | undefined, b: string | Date | null | undefined): boolean {
  const pa = storeParts(a);
  const pb = storeParts(b);
  if (!pa || !pb) return false;
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day;
}

/**
 * الفرق بين الآن والقيمة الماضية (توقيت المحل لا يؤثر على الفرق).
 * يُستخدم لعرض "آخر ظهور قبل ٥ دقائق".
 */
export function minutesSince(value: string | Date | null | undefined, now = Date.now()): number | null {
  const d = toDate(value);
  if (!d) return null;
  return Math.max(0, Math.round((now - d.getTime()) / 60000));
}
