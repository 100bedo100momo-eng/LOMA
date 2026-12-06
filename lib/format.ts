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
 * توقيت المحل. التواريخ مخزّنة في قاعدة البيانات كـ timestamptz (UTC)،
 * ويجب تحويلها عند العرض إلى توقيت القاهرة صراحةً — وإلا يعتمد التنسيق على
 * منطقة الجهاز، وعلى السيرفر (UTC) تظهر الفاتورة متأخرة ساعتين.
 */
export const STORE_TIME_ZONE = 'Africa/Cairo';

/** هل القيمة تاريخ فعلي؟ (نرفض الفارغ والنص غير الصالح قبل التنسيق) */
function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (typeof value !== 'string') return Number.isNaN(value.getTime()) ? null : value;

  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return d;

  // قاعدة البيانات تُرجع أحياناً «2026-12-04 14:32:32.55+00» (مسافة بدل T، وإزاحة بلا دقائق)
  // وهي صيغة لا يفهمها new Date في كل المتصفحات — نطبّعها أولاً.
  const normalized = value
    .trim()
    .replace(' ', 'T')
    .replace(/([+-]\d{2})$/, '$1:00')
    .replace(/(\.\d{3})\d+/, '$1');
  const fixed = new Date(normalized);
  return Number.isNaN(fixed.getTime()) ? null : fixed;
}

/**
 * أجزاء التاريخ/الوقت في توقيت المحل — مصدر واحد لكل التنسيقات الرقمية.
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

/** تاريخ ووقت عربي بتوقيت المحل (الساعة والدقيقة) — تُستخدم في الفواتير */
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

/** اليوم بالتوقيت المصري (Africa/Cairo) بصيغة YYYY-MM-DD */
export function todayEgypt(): string {
  const p = storeParts(new Date());
  return p ? `${p.year}-${p.month}-${p.day}` : new Date().toISOString().slice(0, 10);
}

/**
 * مفتاح يوم المحل «YYYY-MM-DD» لأي لحظة — بتوقيت القاهرة.
 * استخدمها بدل new Date(x).toISOString().slice(0,10) لأي فلترة بالتاريخ،
 * لأن toISOString يحوّل إلى UTC فيرجع اليوم السابق بين منتصف الليل و٢ فجراً.
 */
export function storeDateKey(value: string | Date | null | undefined = new Date()): string {
  const p = storeParts(value);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
}

/** أول الشهر الحالي بتوقيت المحل «YYYY-MM-DD» */
export function startOfStoreMonthKey(value: string | Date = new Date()): string {
  const p = storeParts(value);
  if (!p) return startOfStoreDayIso(value).slice(0, 10);
  return `${p.year}-${p.month}-01`;
}

/** رقم يوم الأسبوع بتوقيت المحل (0 = الأحد) — لا نثق بيوم جهاز المستخدم */
export function storeWeekday(value: string | Date = new Date()): number {
  const d = toDate(value);
  if (!d) return new Date().getDay();
  const name = new Intl.DateTimeFormat('en-US', { timeZone: STORE_TIME_ZONE, weekday: 'short' }).format(d);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name.slice(0, 3));
}

/** إزاحة مفتاح يوم «YYYY-MM-DD» بعدد أيام — على تقويم القاهرة لا المتصفح */
export function shiftStoreDateKey(key: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return key;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(base + days * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** أجزاء ساعة الحائط بالقاهرة لحظة معيّنة — لملء حقول datetime-local */
export function storeWallClockParts(value: string | Date | null | undefined): { date: string; time: string } | null {
  const d = toDate(value);
  if (!d) return null;
  const p = storeParts(d);
  if (!p) return null;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/**
 * تحويل «YYYY-MM-DDTHH:mm» (ساعة حائط القاهرة) إلى لحظة حقيقية.
 * يستخدم دالتَي الإزاحة مرتين ليضبط نفسه لو وقع على تغيير التوقيت الصيفي.
 */
export function fromStoreWallClock(local: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const wallClockAsUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0);
  let instant = wallClockAsUtc - storeOffsetMinutes(new Date(wallClockAsUtc)) * 60000;
  instant = wallClockAsUtc - storeOffsetMinutes(new Date(instant)) * 60000;
  const d = new Date(instant);
  return Number.isNaN(d.getTime()) ? null : d;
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

/**
 * فرق توقيت المحل عن UTC بالدقائق عند لحظة معيّنة (120 شتاءً أو 180 صيفاً).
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

/** بداية يوم المحل (00:00 بتوقيت القاهرة) كلحظة ISO دقيقة — للاستعلامات */
export function startOfStoreDayIso(value: string | Date = new Date()): string {
  const p = storeParts(value);
  if (!p) return new Date().toISOString();
  const wallClockAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 0, 0, 0);
  // تمريرتان: الأولى تقدّر الإزاحة، والثانية تضبط لو تغيّر التوقيت الصيفي عند منتصف الليل
  let instant = wallClockAsUtc - storeOffsetMinutes(new Date(wallClockAsUtc)) * 60000;
  instant = wallClockAsUtc - storeOffsetMinutes(new Date(instant)) * 60000;
  return new Date(instant).toISOString();
}

/** نهاية يوم المحل (00:00 من اليوم التالي بتوقيت القاهرة) */
export function endOfStoreDayIso(value: string | Date = new Date()): string {
  const start = new Date(startOfStoreDayIso(value));
  // إضافة 36 ساعة ثم اقتطاع بداية اليوم التالي — يتجاوز أي تغيير في التوقيت الصيفي
  return startOfStoreDayIso(new Date(start.getTime() + 36 * 3600000));
}

/** هل تاريخان في نفس يوم المحل؟ */
export function isSameStoreDay(
  a: string | Date | null | undefined,
  b: string | Date | null | undefined
): boolean {
  const pa = storeParts(a);
  const pb = storeParts(b);
  if (!pa || !pb) return false;
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day;
}

/** عدد الدقائق منذ لحظة سابقة — لعرض «آخر ظهور قبل ٥ دقائق» */
export function minutesSince(
  value: string | Date | null | undefined,
  now: number = Date.now()
): number | null {
  const d = toDate(value);
  if (!d) return null;
  return Math.max(0, Math.round((now - d.getTime()) / 60000));
}

/** الساعة العربية (ساعة:دقيقة ص/م) بتوقيت المحل — للتوقيتات المسجّلة */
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

/** الساعة الحيّة مع الثواني — تُستخدم في زر الحضور/الانصراف */
export function formatClock(value: Date | string | null | undefined): string {
  const d = toDate(value);
  if (!d) return '—';
  return d.toLocaleTimeString('ar-EG', {
    timeZone: STORE_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

/**
 * مدة مقروءة بالعربية: «24 ساعة و30 دقيقة».
 * تُستخدم في تقرير الساعات لفترة (0025) حيث الدقة بالدقيقة مطلوبة،
 * بخلاف formatHours الذي يعرض عدداً عشرياً للاستخدام المحاسبي.
 *
 * @param value ساعات عشرية (24.5) — أو ثوانٍ إن مرّرت unit='seconds'
 * @param unit  وحدة المدخل: 'hours' (افتراضي) أو 'seconds'
 */
export function formatDuration(
  value: number | string | null | undefined,
  unit: 'hours' | 'seconds' = 'hours'
): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';

  const totalMinutes = unit === 'seconds' ? Math.round(n / 60) : Math.round(n * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  const ar = (x: number) => x.toLocaleString('ar-EG');
  if (hours === 0 && minutes === 0) return '٠ دقيقة';
  if (hours === 0) return `${ar(minutes)} دقيقة`;
  if (minutes === 0) return `${ar(hours)} ساعة`;
  return `${ar(hours)} ساعة و${ar(minutes)} دقيقة`;
}

/**
 * نفس formatDuration لكن بصيغة عشرية للعرض المحاسبي: «24.50 ساعة».
 */
export function formatDecimalHours(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2)} ساعة`;
}

/** عدد ساعات مقروء (٥٫٢٥ س) */
export function formatHours(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('ar-EG', { maximumFractionDigits: 2 })} س`;
}

/** اسم اليوم بالعربي من تاريخ ISO — بتوقيت المحل (منتصف الليل لا يغيّر اليوم) */
export function formatWeekday(value: string | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '';
  return d.toLocaleDateString('ar-EG', { timeZone: STORE_TIME_ZONE, weekday: 'long' });
}
