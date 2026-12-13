import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import type { Sale, SaleItem } from '@/lib/types';

const PAY_LABEL: Record<string, string> = {
  cash: 'نقدي',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستاباي',
  card: 'بطاقة',
  credit: 'آجل (على الحساب)',
};

/**
 * فاتورة بحجم A4 طبيعي (210×297 مم) — تُطبع / تُصدَّر PDF عبر window.print.
 * التنسيق الفعلي للحجم في app/globals.css تحت «فاتورة A4».
 */
export function InvoiceSheet({
  sale,
  items,
  sellerName,
  storeName = 'لوما',
  voided = false,
}: {
  sale: Sale;
  items: SaleItem[];
  sellerName: string;
  storeName?: string;
  voided?: boolean;
}) {
  const isReturn = sale.type === 'return';
  const title = isReturn ? 'إشعار مرتجع' : 'فاتورة استخراج (بيع)';
  const totalQty = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
  const total = Number(sale.total ?? 0);
  const paid = Number(sale.paid_amount ?? 0);
  const remaining = Math.max(
    0,
    Math.round((Math.abs(total) - paid + Number.EPSILON) * 100) / 100
  );

  return (
    <div className="invoice-sheet" dir="rtl">
      {voided && <div className="inv-voided">ملغاة / محذوفة</div>}

      <header className="inv-head">
        <div>
          <div className="inv-store">{storeName}</div>
          <div className="inv-store-sub">محل مخللات · نظام لوما</div>
        </div>
        <div className="inv-head-meta">
          <div className="inv-kind">{title}</div>
          <div className="inv-no">رقم الفاتورة: {sale.invoice_no}</div>
          <div className="inv-date">{formatDateTime(sale.created_at)}</div>
        </div>
      </header>

      <section className="inv-parties">
        <div className="inv-party">
          <span className="inv-label">العميل</span>
          <span className="inv-value">{sale.customer_name || 'عميل نقدي'}</span>
        </div>
        <div className="inv-party">
          <span className="inv-label">البائع</span>
          <span className="inv-value">{sellerName}</span>
        </div>
        <div className="inv-party">
          <span className="inv-label">طريقة الدفع</span>
          <span className="inv-value">{PAY_LABEL[sale.payment_method] || sale.payment_method}</span>
        </div>
        <div className="inv-party">
          <span className="inv-label">النوع</span>
          <span className="inv-value">
            {isReturn ? 'مرتجع' : sale.is_credit ? 'بيع آجل' : 'بيع نقدي'}
          </span>
        </div>
      </section>

      <table className="inv-table">
        <thead>
          <tr>
            <th style={{ width: '8%' }}>م</th>
            <th style={{ width: '36%' }}>الصنف</th>
            <th style={{ width: '11%' }}>الوحدة</th>
            <th style={{ width: '12%' }}>الكمية</th>
            <th style={{ width: '11%' }}>نوع السعر</th>
            <th style={{ width: '11%' }}>السعر</th>
            <th style={{ width: '11%' }}>الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id}>
              <td className="inv-center">{idx + 1}</td>
              <td>{item.product_name}</td>
              <td className="inv-center">{item.unit === 'piece' ? 'قطعة' : 'كجم'}</td>
              <td className="inv-center">
                {item.unit === 'piece' ? item.quantity : formatWeight(item.quantity)}
              </td>
              <td className="inv-center">
                {item.price_type === 'wholesale' ? 'جملة' : 'قطاعي'}
              </td>
              <td className="inv-center">{formatMoney(item.unit_price)}</td>
              <td className="inv-center inv-strong">{formatMoney(item.amount)}</td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={7} className="inv-center inv-muted">
                لا توجد أصناف مسجّلة لهذه الفاتورة
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <section className="inv-foot-wrap">
        <div className="inv-notes">
          <div className="inv-label">إجمالي الأصناف</div>
          <div>{items.length} صنف · الكمية الإجمالية {formatWeight(totalQty)}</div>
          {sale.note && (
            <>
              <div className="inv-label" style={{ marginTop: '8px' }}>
                ملاحظات
              </div>
              <div>{sale.note}</div>
            </>
          )}
        </div>

        <table className="inv-totals">
          <tbody>
            <tr>
              <td>المجموع</td>
              <td>{formatMoney(sale.subtotal)}</td>
            </tr>
            {Number(sale.discount) > 0 && (
              <tr>
                <td>الخصم</td>
                <td>-{formatMoney(sale.discount)}</td>
              </tr>
            )}
            <tr className="inv-total-row">
              <td>الإجمالي</td>
              <td>{formatMoney(Math.abs(total))}</td>
            </tr>
            <tr>
              <td>المدفوع</td>
              <td>{formatMoney(paid)}</td>
            </tr>
            {remaining > 0 && (
              <tr>
                <td>المتبقي</td>
                <td>{formatMoney(remaining)}</td>
              </tr>
            )}
            {Number(sale.change_amount) > 0 && (
              <tr>
                <td>الباقي للعميل</td>
                <td>{formatMoney(sale.change_amount)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <footer className="inv-footer">
        <div className="inv-sign">توقيع البائع: ......................</div>
        <div className="inv-sign">توقيع العميل: ......................</div>
        <p className="inv-thanks">شكراً لتعاملكم مع لوما 🌿</p>
      </footer>
    </div>
  );
}
