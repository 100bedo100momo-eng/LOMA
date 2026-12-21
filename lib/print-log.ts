/** سجل تشخيص الطباعة — يبقى بعد إغلاق نافذة الطباعة ويُقرأ من صفحة الطبيب */
export interface PrintLogEntry {
  id: string;
  at: number;
  scope: string;
  event: string;
  detail?: string;
}

const KEY = 'loma.print-log.v1';
const MAX = 300;
const EVENT = 'loma-print-log';

function readAll(): PrintLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is PrintLogEntry =>
          Boolean(e) &&
          typeof (e as PrintLogEntry).id === 'string' &&
          typeof (e as PrintLogEntry).at === 'number' &&
          typeof (e as PrintLogEntry).event === 'string'
      )
      .slice(-MAX);
  } catch {
    return [];
  }
}

export function logPrint(scope: string, event: string, detail?: unknown): PrintLogEntry {
  const entry: PrintLogEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    scope,
    event,
    detail:
      detail === undefined
        ? undefined
        : typeof detail === 'string'
          ? detail
          : (() => {
              try {
                return JSON.stringify(detail);
              } catch {
                return String(detail);
              }
            })(),
  };
  if (typeof window !== 'undefined') {
    try {
      const list = [...readAll(), entry].slice(-MAX);
      window.localStorage.setItem(KEY, JSON.stringify(list));
      window.dispatchEvent(new CustomEvent(EVENT));
    } catch {
      // السجل تشخيصي فقط — لا نعطّل الطباعة بسببه
    }
    // console.log مقصود: المشغّل يستطيع فتح DevTools ورؤية نفس التسلسل
    console.log(`[label-print ${new Date(entry.at).toISOString()}] ${scope}: ${event}`, detail ?? '');
  }
  return entry;
}

export function readPrintLog(): PrintLogEntry[] {
  return readAll();
}

export function clearPrintLog(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(KEY);
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    // ignore
  }
}

export function subscribePrintLog(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
