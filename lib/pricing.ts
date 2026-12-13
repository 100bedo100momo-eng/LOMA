import type { PriceType } from './types';

/**
 * قواعد سعر الجملة — مصدر واحد للكاشير والفواتير.
 *
 * سعر الجملة مرتبط بوحدة بيع المنتج المعتمدة (unit = kg أو piece)،
 * ولا يُستخدم مع أي وحدة أخرى. القيمة الفارغة تعني «غير متاح».
 */

/** سعر الجملة الصالح لهذا المنتج/الوحدة، أو null إذا لم يُضبط بعد */
export function wholesalePriceFor(
  product: { price_wholesale?: number | null },
  unit?: string
): number | null {
  if (unit && unit !== (product as { unit?: string }).unit) return null;
  const price = Number(product.price_wholesale);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** هل يمكن اختيار سعر الجملة لهذا المنتج بوحدته المعتمدة؟ */
export function hasWholesalePrice(product: {
  price_wholesale?: number | null;
  unit?: string;
}): boolean {
  return wholesalePriceFor(product, product.unit) !== null;
}

/** السعر الفعلي للوحدة حسب نوع السعر — القطاعي دائماً متاح */
export function unitPriceFor(
  product: { price_sell: number; price_wholesale?: number | null; unit?: string },
  priceType: PriceType
): number {
  if (priceType === 'wholesale') {
    return wholesalePriceFor(product, product.unit) ?? Number(product.price_sell) ?? 0;
  }
  return Number(product.price_sell) || 0;
}

export function priceTypeLabel(priceType: PriceType | null | undefined): string {
  return priceType === 'wholesale' ? 'جملة' : 'قطاعي';
}
