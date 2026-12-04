/**
 * الورديات — تسمية الفترة (صباحية / مسائية) وحساب النقدية المتوقعة.
 * مكان موحّد مشترك بين السيرفر والواجهة حتى يظهر اسم الوردية بنفس الشكل في كل الصفحات.
 */

export type ShiftPeriod = 'morning' | 'evening';

export interface ShiftPeriodInfo {
  /** الفترة: صباحية حتى ٣ عصراً، وبعدها مسائية */
  key: ShiftPeriod;
  /** الاسم المعروض */
  label: 'الفترة الصباحية' | 'الفترة المسائية';
  /** الإيموجي */
  emoji: '☀️' | '🌙';
}

/** توقيت المحل (مصر) */
export const SHIFT_TIME_ZONE = 'Africa/Cairo';

/** بداية الفترة المسائية (الساعة ٣ عصراً بالتوقيت المحلي) */
export const EVENING_START_HOUR = 15;

function periodOfHour(hour: number): ShiftPeriodInfo {
  return hour >= EVENING_START_HOUR
    ? { key: 'evening', label: 'الفترة المسائية', emoji: '🌙' }
    : { key: 'morning', label: 'الفترة الصباحية', emoji: '☀️' };
}

/** الفترة من ساعة محلية (0..23) */
export function shiftPeriodFromHour(hour: number): ShiftPeriodInfo {
  return periodOfHour(hour);
}

/**
 * فترة الوردية من وقت فتحها.
 * يعمل بنفس النتيجة على السيرفر (Server Component) وعلى المتصفح —
 * لذلك نستخرج الساعة من النص المحلي بدل الاعتماد على منطقة الجهاز.
 */
export function shiftPeriod(date: string | Date | null | undefined): ShiftPeriodInfo {
  if (!date) return periodOfHour(9);

  if (typeof date === 'string') {
    // نص محلي بدون منطقة زمنية ("2026-11-30 18:40") — الحرفان 11 و12 هما الساعة
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(date)) {
      const local = date.match(/\d{4}-\d{2}-\d{2}[T ](\d{2})/);
      if (local) return periodOfHour(Number(local[1]));
    }
    // نص بتوقيت UTC (من قاعدة البيانات) → نُحوّله لتوقيت المحل
  }

  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return periodOfHour(9);
  try {
    // الساعة بتوقيت القاهرة دائماً — نفس النتيجة على السيرفر (UTC) وعلى الهاتف
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: SHIFT_TIME_ZONE,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const raw = Number(parts.find((p) => p.type === 'hour')?.value ?? '');
    if (!Number.isFinite(raw)) return periodOfHour(9);
    return periodOfHour(raw === 24 ? 0 : raw);
  } catch {
    return periodOfHour(d.getHours());
  }
}

/** اسم الوردية الكامل: «وردية البائع / الكاشير — الفترة المسائية» */
export function shiftLabel(
  date: string | Date | null | undefined,
  cashierName?: string | null
): string {
  const period = shiftPeriod(date);
  const name = cashierName?.trim();
  return name ? `وردية ${name} — ${period.label}` : `وردية ${period.label}`;
}

/** الاسم المختصر للفترة فقط */
export function shiftPeriodLabel(date: string | Date | null | undefined): string {
  return shiftPeriod(date).label;
}

/** الفترة من القيمة المحفوظة (period) أو من وقت الفتح إذا لم تُحفظ */
export function shiftPeriodOf(
  stored: string | null | undefined,
  date: string | Date | null | undefined
): ShiftPeriodInfo {
  if (stored === 'morning' || stored === 'evening') {
    return shiftPeriodFromHour(stored === 'evening' ? 18 : 9);
  }
  return shiftPeriod(date);
}

/** الاسم المعروض لفترة محفوظة ('morning' | 'evening') — بلا اعتماد على وقت */
export function shiftPeriodName(period: string | null | undefined): string {
  if (period === 'evening') return 'الفترة المسائية';
  if (period === 'morning') return 'الفترة الصباحية';
  return '—';
}
