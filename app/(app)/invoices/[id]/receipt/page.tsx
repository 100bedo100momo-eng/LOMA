import { notFound } from 'next/navigation';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireRole, OWNER_SELLER } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { supabaseServer } from '@/lib/supabase/server';
import { Receipt } from '@/components/Receipt';
import { InvoiceToolbar, InvoiceBottomActions } from '@/components/InvoiceToolbar';
import type { Sale, SaleItem } from '@/lib/types';

export const metadata = { title: 'إيصال حراري — لوما' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** إيصال حراري ٨٠ مم — نفس إيصال الكاشير (تصدير من أنواع الكاشير) */
export default async function InvoiceReceiptPage({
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

  const { data } = await supabaseServer.rpc('rpc_get_sale_for_receipt', { p_sale_id: id });
  const raw = (Array.isArray(data) ? data[0] : data) as
    | { sale?: { sale?: Sale; items?: SaleItem[] | null } }
    | null
    | undefined;
  const payload = raw?.sale;
  const sale = payload?.sale;
  const items = payload?.items ?? [];

  if (!sale?.id) notFound();

  const { data: seller } = await supabaseServer
    .from('profiles')
    .select('full_name')
    .eq('id', sale.seller_id)
    .single();

  const sellerName = (seller?.full_name as string | null) || '—';
  const label = `إيصال فاتورة #${sale.invoice_no}`;
  const autoPrint = sp.print === '1';

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">{label}</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            إيصال حراري ٨٠ مم — نفس إيصال الكاشير
          </p>
        </div>
        <Link href="/invoices" className="text-xs font-semibold text-olive-600 hover:underline dark:text-olive-300">
          كل الفواتير
        </Link>
      </div>

      <InvoiceToolbar
        kind="sale"
        id={sale.id}
        label={`فاتورة #${sale.invoice_no}`}
        canDelete={profile.role === 'owner'}
        autoPrint={autoPrint}
        pageSize="default"
        backHref="/invoices"
        otherHref={`/invoices/${sale.id}${autoPrint ? '?print=1' : ''}`}
        otherLabel="📄 فاتورة A4 / PDF"
      />

      <div className="mx-auto w-full max-w-[80mm] rounded-xl bg-white p-2 shadow-sm">
        <Receipt sale={sale} items={items} sellerName={sellerName} />
      </div>

      <InvoiceBottomActions
        a4Href={`/invoices/${sale.id}?print=1`}
        thermalHref={`/invoices/${sale.id}/receipt?print=1`}
        backHref="/invoices"
      />
    </div>
  );
}
