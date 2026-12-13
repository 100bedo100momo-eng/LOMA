'use client';

import { formatMoney, formatDateTime, formatWeight, toGrams } from '@/lib/format';
import type { Sale, SaleItem } from '@/lib/types';

/**
 * تنسيق إيصال حراري ٨٠ مم — يُطبع عبر window.print.
 * يحتوي: اسم المحل «لوما»، التاريخ، الأصناف بالوزن والسعر، الإجمالي،
 * طريقة الدفع، اسم البائع، ورقم فاتورة تسلسلي.
 */
export function Receipt({
  sale,
  items,
  sellerName,
  storeName = 'لوما',
}: {
  sale: Sale;
  items: SaleItem[];
  sellerName: string;
  storeName?: string;
}) {
  return (
    <div className="receipt-print">
      <div className="receipt-title">{storeName}</div>
      <div className="receipt-sub">محل مخللات · نظام لوما</div>

      <div className="receipt-line">
        <span>رقم الفاتورة:</span>
        <span>{sale.invoice_no}</span>
      </div>
      <div className="receipt-line">
        <span>التاريخ:</span>
        <span>{formatDateTime(sale.created_at)}</span>
      </div>
      {sale.customer_name && (
        <div className="receipt-line">
          <span>العميل:</span>
          <span>{sale.customer_name}</span>
        </div>
      )}

      <div className="receipt-section">
        <div className="receipt-line">
          <span>الصنف</span>
          <span>السعر</span>
        </div>
        {items.map((item) => (
          <div key={item.id} className="receipt-line" style={{ marginTop: '2px' }}>
            <span>
              {item.product_name}
              <br />
              <span style={{ fontSize: '10px' }}>
                {formatWeight(item.quantity)}
                {item.amount_mode && ' (بالجنيه)'}
                {item.price_type === 'wholesale' && ' · جملة'}
              </span>
            </span>
            <span>
              {formatMoney(item.unit_price)}
              <br />
              <span style={{ fontSize: '10px' }}>{formatMoney(item.amount)}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="receipt-section">
        <div className="receipt-line">
          <span>المجموع</span>
          <span>{formatMoney(sale.subtotal)}</span>
        </div>
        {sale.discount > 0 && (
          <div className="receipt-line">
            <span>الخصم</span>
            <span>-{formatMoney(sale.discount)}</span>
          </div>
        )}
        <div className="receipt-total">
          <span>الإجمالي:</span> {formatMoney(sale.total)}
        </div>
        <div className="receipt-line" style={{ marginTop: '4px' }}>
          <span>المدفوع:</span>
          <span>{formatMoney(sale.paid_amount)}</span>
        </div>
        {sale.change_amount > 0 && (
          <div className="receipt-line">
            <span>الباقي:</span>
            <span>{formatMoney(sale.change_amount)}</span>
          </div>
        )}
        <div className="receipt-line">
          <span>طريقة الدفع:</span>
          <span>{paymentLabel(sale.payment_method)}</span>
        </div>
        {sale.payments && (sale.payments as { method: string; amount: number }[]).length > 0 && (
          <div style={{ marginTop: '3px', fontSize: '10px' }}>
            {(sale.payments as { method: string; amount: number }[]).map((p) => (
              <div key={p.method} className="receipt-line">
                <span>{paymentLabel(p.method)}</span>
                <span>{formatMoney(p.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="receipt-section" style={{ marginTop: '8px' }}>
        <div className="receipt-line">
          <span>البائع:</span>
          <span>{sellerName}</span>
        </div>
        <p style={{ fontSize: '10px', textAlign: 'center', marginTop: '8px', color: '#555' }}>
          شكراً لثقتكم — نتمنى وجبة شهي
        </p>
        <p style={{ fontSize: '9px', textAlign: 'center', color: '#888' }}>
          الوزن الإجمالي: {toGrams(items.reduce((s, i) => s + i.quantity, 0))}
        </p>
      </div>
    </div>
  );
}

export function paymentLabel(method: string): string {
  switch (method) {
    case 'cash':
      return 'كاش';
    case 'wallet':
      return 'محفظة إلكترونية';
    case 'instapay':
      return 'إنستاباي';
    case 'card':
      return 'فيزا';
    case 'credit':
      return 'آجل (عميل)';
    default:
      return method;
  }
}
