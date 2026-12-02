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

/** تاريخ عربي */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  return d.toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** تاريخ ووقت عربي */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  return d.toLocaleString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** اليوم بالتوقيت المصري (Africa/Cairo) */
export function todayEgypt(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' });
}

/** الساعة العربية (ساعة:دقيقة ص/م) بالتوقيت المصري — للتوقيتات المسجّلة */
export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('ar-EG', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

/** الساعة الحيّة مع الثواني — تُستخدم في زر الحضور/الانصراف */
export function formatClock(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('ar-EG', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

/** عدد ساعات مقروء (٥٫٢٥ س) */
export function formatHours(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('ar-EG', { maximumFractionDigits: 2 })} س`;
}

/** اسم اليوم بالعربي من تاريخ ISO */
export function formatWeekday(value: string | Date | null | undefined): string {
  if (!value) return '';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ar-EG', { weekday: 'long' });
}
