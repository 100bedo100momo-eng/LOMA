/** نسخة محلية من إعدادات الطباعة — تجعل الليبل يعمل بدون شبكة بعد فتحه */
import { parsePrintSettings, type PrintSettings } from './label';

// v2 بعد إضافة ملف الطابعة. نقرأ v1 ونرحّلها تلقائيًا ونحتفظ بها للرجوع.
const STORAGE_KEY = 'loma.print-settings.v2';
const LEGACY_KEY = 'loma.print-settings.v1';

export interface CachedPrintSettings {
  settings: PrintSettings;
  savedAt: number;
  pending: boolean;
}

function parseCached(raw: string | null): CachedPrintSettings | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedPrintSettings>;
    return {
      settings: parsePrintSettings(parsed.settings),
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      pending: Boolean(parsed.pending),
    };
  } catch {
    return null;
  }
}

export function readCachedPrintSettings(): CachedPrintSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const current = parseCached(window.localStorage.getItem(STORAGE_KEY));
    if (current) return current;
    const legacy = parseCached(window.localStorage.getItem(LEGACY_KEY));
    if (!legacy) return null;
    // ترحيل صامت: v1 → v2 في نفس الجهاز
    writeCachedPrintSettings(legacy.settings, legacy.pending);
    return legacy;
  } catch {
    return null;
  }
}

export function writeCachedPrintSettings(settings: PrintSettings, pending: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const value: CachedPrintSettings = { settings, savedAt: Date.now(), pending };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // التخزين المحلي قد يكون معطلاً — الطباعة نفسها لا تعتمد عليه
  }
}
