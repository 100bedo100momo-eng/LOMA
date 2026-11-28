import { notFound } from 'next/navigation';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireRole, OWNER_SELLER } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { supabaseServer } from '@/lib/supabase/server';
import { InvoiceToolbar, InvoiceBottomActions } from '@/components/InvoiceToolbar';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { Collection } from '@/lib/types';

export const metadata = { title: 'إيصال تحصيل — لوما' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const METHOD_LABEL: Record<string, string> = {
  cash: 'كاش',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستاباي',
  card: 'فيزا',
  credit: 'آجل',
};

/** إيصال حراري ٨٠ مم لفواتير التحصيل (سداد) */
export default async function CollectionReceiptPage({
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
  const autoPrint = sp.print === '1';
  const label = `إيصال ${collection.collection_no}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">{label}</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">إيصال حراري ٨٠ مم — تحصيل (سداد)</p>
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
        autoPrint={autoPrint}
        pageSize="default"
        backHref="/invoices"
        otherHref={`/invoices/collection/${collection.id}${autoPrint ? '?print=1' : ''}`}
        otherLabel="📄 فاتورة A4 / PDF"
      />

      <div className="mx-auto w-full max-w-[80mm] rounded-xl bg-white p-2 shadow-sm">
        <div className="receipt-print">
          <div className="receipt-title">لوما</div>
          <div className="receipt-sub">محل مخللات · نظام لوما</div>

          <div className="receipt-line">
            <span>رقم الإيصال:</span>
            <span>{collection.collection_no}</span>
          </div>
          <div className="receipt-line">
            <span>التاريخ:</span>
            <span>{formatDateTime(collection.created_at)}</span>
          </div>
          <div className="receipt-line">
            <span>العميل:</span>
            <span>{collection.customer_name || 'عميل نقدي'}</span>
          </div>

          <div className="receipt-section">
            <div className="receipt-line">
              <span>طريقة السداد</span>
              <span>{METHOD_LABEL[collection.method] || collection.method}</span>
            </div>
            <div className="receipt-total">
              <span>المبلغ المسدّد:</span> {formatMoney(collection.amount)}
            </div>
          </div>

          {collection.note && (
            <div className="receipt-section" style={{ fontSize: '10px' }}>
              <span>ملاحظات: </span>
              {collection.note}
            </div>
          )}

          <div className="receipt-section" style={{ marginTop: '8px' }}>
            <p style={{ fontSize: '10px', textAlign: 'center', color: '#555' }}>شكراً لتعاملكم مع لوما 🌿</p>
          </div>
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
