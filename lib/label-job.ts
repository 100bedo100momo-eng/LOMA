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
  };
  const parsed = labelJobSchema.parse(job);
  const store = storage();
  if (!store) throw new Error('المتصفح لا يسمح بالتخزين المحلي — تعذر تجهيز الطباعة.');
  cleanupPrintJobs(now);
  try {
    store.setItem(`${PREFIX}${parsed.id}`, JSON.stringify(parsed));
  } catch {
    throw new Error('مساحة التخزين المحلي ممتلئة — أغلق تبويبات قديمة وأعد المحاولة.');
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

/** يفتح صفحة الطباعة في تبويب جديد، ويرجع false لو منع المتصفح النافذة */
export function openPrintPage(id: string, auto = true): boolean {
  if (typeof window === 'undefined') return false;
  const url = `/labels/print?job=${encodeURIComponent(id)}${auto ? '&auto=1' : ''}`;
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
