import type { MonochromeBitmap } from './label';

/**
 * تحويل canvas الليبل إلى صورة 1-بت بنفس دقة الطابعة.
 * 1 = أسود، MSB أولًا، وأي بكسل أغمق من الحد يُعد أسود (بدون رمادي).
 */
export function canvasToMonochrome(canvas: HTMLCanvasElement, threshold = 160): MonochromeBitmap {
  const widthPx = canvas.width;
  const heightPx = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('تعذر قراءة صورة الليبل للطباعة الخام.');
  const image = ctx.getImageData(0, 0, widthPx, heightPx).data;
  const widthBytes = Math.ceil(widthPx / 8);
  const bytes = new Uint8Array(widthBytes * heightPx);
  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < widthPx; x++) {
      const i = (y * widthPx + x) * 4;
      const alpha = image[i + 3];
      if (alpha === 0) continue;
      const luma = image[i] * 0.299 + image[i + 1] * 0.587 + image[i + 2] * 0.114;
      if (luma < threshold) {
        bytes[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return { widthPx, heightPx, bytes };
}

export function monochromeToBase64(bitmap: MonochromeBitmap): string {
  let binary = '';
  for (let i = 0; i < bitmap.bytes.length; i++) binary += String.fromCharCode(bitmap.bytes[i]);
  return typeof btoa === 'function' ? btoa(binary) : '';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  if (typeof btoa === 'function') return btoa(binary);
  return '';
}
