import { notFound } from 'next/navigation';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireRole, OWNER_SELLER } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { supabaseServer } from '@/lib/supabase/server';
import { InvoiceToolbar, InvoiceBottomActions } from '@/components/InvoiceToolbar';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { Collection } from '@/lib/types';

export const metadata = { title: 'فاتورة تحصيل — لوما' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const METHOD_LABEL: Record<string, string> = {
  cash: 'نقدي',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستاباي',
  card: 'بطاقة',
  credit: 'آجل',
};

/** فاتورة تحصيل (سداد) بمقاس A4 — للطباعة أو التصدير PDF */
export default async function CollectionInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const profile = await requireRole(OWNER_SELLER);
  const settings = await getSettings();
  if (profile.role !== 'owner' && !settings.features.invoice_print) redirect('/forbidden');
  const { id } = await params;
  const sp = await searchParams;

  if (!UUID_RE.test(id)) notFound();

  const { data } = await supabaseServer
    .from('collections')
    .select('id, collection_no, customer_name, amount, method, note, created_by, created_at')
    .eq('id', id)
    .single();

  if (!data) notFound();

  const collection = data as unknown as Collection;
  let creatorName = '—';
  if (collection.created_by) {
    const { data: creator } = await supabaseServer
      .from('profiles')
      .select('full_name')
      .eq('id', collection.created_by)
      .single();
    creatorName = (creator?.full_name as string | null) || '—';
  }

  const label = `تحصيل ${collection.collection_no}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">{label}</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            فاتورة تحصيل بمقاس A4 — جاهزة للطباعة أو التصدير PDF
          </p>
        </div>
        <Link href="/invoices" className="text-xs font-semibold text-olive-600 hover:underline dark:text-olive-300">
          كل الفواتير
        </Link>
      </div>

      <InvoiceToolbar
        kind="collection"
        id={collection.id}
        label={label}
        canDelete={profile.role === 'owner'}
        autoPrint={sp.print === '1'}
        pageSize="a4"
        backHref="/invoices"
        otherHref={`/invoices/collection/${collection.id}/receipt${sp.print === '1' ? '?print=1' : ''}`}
        otherLabel="🧾 إيصال حراري ٨٠ مم"
      />

      <div className="overflow-x-auto">
        <div className="invoice-sheet" dir="rtl">
          <header className="inv-head">
            <div>
              <div className="inv-store">لوما</div>
              <div className="inv-store-sub">محل مخللات · نظام لوما</div>
            </div>
            <div className="inv-head-meta">
              <div className="inv-kind">فاتورة تحصيل (سداد)</div>
              <div className="inv-no">رقم الإيصال: {collection.collection_no}</div>
              <div className="inv-date">{formatDateTime(collection.created_at)}</div>
            </div>
          </header>

          <section className="inv-parties" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <div className="inv-party">
              <span className="inv-label">العميل</span>
              <span className="inv-value">{collection.customer_name || 'عميل نقدي'}</span>
            </div>
            <div className="inv-party">
              <span className="inv-label">طريقة السداد</span>
              <span className="inv-value">{METHOD_LABEL[collection.method] || collection.method}</span>
            </div>
            <div className="inv-party">
              <span className="inv-label">سجّلها</span>
              <span className="inv-value">{creatorName}</span>
            </div>
          </section>

          <table className="inv-table">
            <thead>
              <tr>
                <th style={{ width: '10%' }}>م</th>
                <th style={{ width: '55%' }}>البيان</th>
                <th style={{ width: '35%' }}>المبلغ</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="inv-center">1</td>
                <td>سداد من العميل {collection.customer_name ? `«${collection.customer_name}»` : ''}</td>
                <td className="inv-center inv-strong">{formatMoney(collection.amount)}</td>
              </tr>
            </tbody>
          </table>

          <section className="inv-foot-wrap">
            <div className="inv-notes">
              {collection.note ? (
                <>
                  <div className="inv-label">ملاحظات</div>
                  <div>{collection.note}</div>
                </>
              ) : (
                <div className="inv-muted">لا توجد ملاحظات</div>
              )}
            </div>
            <table className="inv-totals">
              <tbody>
                <tr className="inv-total-row">
                  <td>المبلغ المسدّد</td>
                  <td>{formatMoney(collection.amount)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <footer className="inv-footer">
            <div className="inv-sign">توقيع المستلم: ......................</div>
            <div className="inv-sign">توقيع العميل: ......................</div>
            <p className="inv-thanks">شكراً لتعاملكم مع لوما 🌿</p>
          </footer>
        </div>
      </div>

      <InvoiceBottomActions
        a4Href={`/invoices/collection/${collection.id}?print=1`}
        thermalHref={`/invoices/collection/${collection.id}/receipt?print=1`}
        backHref="/invoices"
      />
    </div>
  );
}
