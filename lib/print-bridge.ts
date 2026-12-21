/**
 * عميل الجسر المحلي للطباعة الخام (اختياري).
 * الجسر يعمل على نفس لابتوب الطابعة، ولا يحتاج صلاحيات مدير.
 * الرمز يُخزَّن في localStorage فقط — ليس في حزمة العميل ولا في قاعدة البيانات.
 */
export const BRIDGE_TOKEN_KEY = 'loma.print-bridge.token.v1';

export interface BridgeJobLog {
  id: string;
  at: number;
  printer: string;
  language: string;
  bytes: number;
  result: 'ok' | 'error' | 'dry-run';
  detail?: string;
}

export class BridgeUnavailableError extends Error {
  constructor(message = 'الجسر المحلي غير متاح. شغّل scripts/print-bridge.mjs على اللابتوب.') {
    super(message);
    this.name = 'BridgeUnavailableError';
  }
}

export function normalizeBridgeUrl(value: string): string {
  const raw = (value || '').trim().replace(/\/+$/, '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/i.test(raw)) {
    throw new Error('عنوان الجسر لازم يكون http://127.0.0.1:PORT أو http://localhost:PORT');
  }
  return raw;
}

export function getBridgeToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(BRIDGE_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setBridgeToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (token.trim()) window.localStorage.setItem(BRIDGE_TOKEN_KEY, token.trim());
    else window.localStorage.removeItem(BRIDGE_TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function request<T>(
  url: string,
  init: RequestInit,
  timeoutMs = 8000
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
    if (!response.ok) throw new Error(payload?.error || `الجسر رفض الطلب (${response.status})`);
    return payload;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new BridgeUnavailableError('انتهت مهلة الاتصال بالجسر المحلي.');
    }
    if (e instanceof TypeError) throw new BridgeUnavailableError();
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkBridge(baseUrl: string): Promise<{
  ok: true;
  printer: string;
  platform: string;
  version: string;
}> {
  const base = normalizeBridgeUrl(baseUrl);
  return request(`${base}/health`, { method: 'GET', cache: 'no-store' }, 4000);
}

export async function getBridgeLog(baseUrl: string, token: string): Promise<BridgeJobLog[]> {
  const base = normalizeBridgeUrl(baseUrl);
  const res = await request<{ jobs: BridgeJobLog[] }>(`${base}/jobs`, {
    method: 'GET',
    cache: 'no-store',
    headers: { 'X-Loma-Bridge-Token': token },
  });
  return Array.isArray(res.jobs) ? res.jobs.slice(-50).reverse() : [];
}

export async function sendRawJob(
  baseUrl: string,
  token: string,
  input: { printerName: string; language: 'tspl' | 'zpl'; dataBase64: string }
): Promise<BridgeJobLog> {
  const base = normalizeBridgeUrl(baseUrl);
  if (!token) throw new Error('أدخل رمز الجسر (يظهر في نافذة الجسر عند التشغيل).');
  const res = await request<{ job: BridgeJobLog }>(`${base}/jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Loma-Bridge-Token': token,
    },
    body: JSON.stringify({
      printerName: input.printerName,
      language: input.language,
      dataBase64: input.dataBase64,
    }),
  });
  return res.job;
}

/** نص UTF-8 → base64 (بيئة المتصفح) */
export function commandToBase64(command: string): string {
  const bytes = new TextEncoder().encode(command);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
