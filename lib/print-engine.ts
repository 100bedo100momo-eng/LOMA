/** آخر محرك طباعة استُخدم — يظهر للمشغّل بوضوح (raster أو raw) */
export interface LastPrintEngine {
  /** raster = Chrome (صفحة الطباعة) · raw-* = الجسر المحلي (TSPL/ZPL) · png = ملف للطباعة من Windows */
  engine: 'raster' | 'raw-tspl' | 'raw-zpl' | 'png';
  at: number;
  printer: string;
  detail?: string;
}

const KEY = 'loma.print.last-engine.v1';

export function setLastPrintEngine(value: LastPrintEngine): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // ignore
  }
}

export function getLastPrintEngine(): LastPrintEngine | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastPrintEngine;
    if (!parsed || typeof parsed.at !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}
