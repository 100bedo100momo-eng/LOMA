/** نسخة محلية من إعدادات الطباعة — تجعل الليبل يعمل بدون شبكة بعد فتحه */
import { parsePrintSettings, type PrintSettings } from './label';

const STORAGE_KEY = 'loma.print-settings.v1';

export interface CachedPrintSettings {
  settings: PrintSettings;
  savedAt: number;
  pending: boolean;
}

export function readCachedPrintSettings(): CachedPrintSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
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

export function writeCachedPrintSettings(settings: PrintSettings, pending: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const value: CachedPrintSettings = { settings, savedAt: Date.now(), pending };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // التخزين المحلي قد يكون معطلاً — الطباعة نفسها لا تعتمد عليه
  }
}
