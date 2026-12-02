import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import Link from 'next/link';
import { formatDateTime, formatMoney } from '@/lib/format';
import { SALE_STATUS_LABEL } from '@/lib/types';
import type { Collection } from '@/lib/types';
import { DeleteInvoiceButton } from '@/components/InvoiceToolbar';

const METHOD_LABEL: Record<string, string> = {
  cash: 'نقدي',
  wallet: 'محفظة',
  instapay: 'إنستاباي',
  card: 'بطاقة',
  credit: 'آجل',
};

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; q?: string }>;
}) {
  await requirePermission('invoices');

  const params = await searchParams;
  const type = params.type || 'sale';
  const q = (params.q || '').trim();

  let query = supabaseServer
    .from('sales')
    .select(
      'id, invoice_no, type, total, subtotal, discount, paid_amount, payment_method, customer_name, seller_id, created_at, deleted_at, status'
    )
    .is('deleted_at', null);

  if (type !== 'all') query = query.eq('type', type);
  query = query.order('created_at', { ascending: false }).limit(200);

  const { data: sales } = await query;
  const { data: sellers } = await supabaseServer
    .from('profiles')
    .select('id, full_name')
    .eq('role', 'seller');

  const { data: collectionsData } = await supabaseServer
    .from('collections')
    .select('id, collection_no, customer_name, amount, method, created_at')
    .order('created_at', { ascending: false })
    .limit(50);

  const collections = (collectionsData ?? []) as unknown as Collection[];

  const sellerName = (id: string) =>
    (sellers as { id: string; full_name: string | null }[] | null)?.find((s) => s.id === id)?.full_name || '—';

  const filtered = (sales ?? []).filter(
    (s) => !q || s.invoice_no.toLowerCase().includes(q.toLowerCase()) || (s.customer_name || '').includes(q)
  );

  const totals = filtered.reduce<Record<string, number>>(
    (acc, s) => {
      acc[s.type] = (acc[s.type] ?? 0) + (s.total as number);
      acc.count = (acc.count ?? 0) + 1;
      return acc;
    },
    { sale: 0, return: 0, count: 0 }
  );

  const typeLabel: Record<string, string> = { sale: 'بيع', return: 'مرتجع', discount: 'خصم' };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الفواتير</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">سجل كامل للبيع والمرتجع مع الفلاتر</p>
        </div>
        <Link href="/invoices/new" className="btn-primary">
          + فاتورة جديدة
        </Link>
      </div>

      {/* الإجماليات */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي الفواتير</p>
          <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{totals.count}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">مبيعات</p>
          <p className="mt-1 text-xl font-extrabold text-green-600">{formatMoney(totals.sale)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">مرتجعات</p>
          <p className="mt-1 text-xl font-extrabold text-red-600">{formatMoney(totals.return)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">صافي اليوم (جميع الفواتير)</p>
          <p className="mt-1 text-xl font-extrabold text-olive-700 dark:text-olive-200">
            {formatMoney(totals.sale - totals.return)}
          </p>
        </div>
      </div>

      {/* الفلاتر */}
      <form method="get" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="type" value={type} />
        <div className="flex gap-1 rounded-xl bg-olive-100 p-1 dark:bg-olive-900/40">
          {[
            ['sale', 'بيع'],
            ['return', 'مرتجع'],
            ['all', 'الكل'],
          ].map(([v, l]) => (
            <Link
              key={v}
              href={`/invoices?type=${v}`}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                type === v
                  ? 'bg-olive-600 text-white'
                  : 'text-olive-600 hover:bg-olive-200/60 dark:text-olive-300'
              }`}
            >
              {l}
            </Link>
          ))}
        </div>
        <input
          name="q"
          defaultValue={q}
          className="input !py-1.5 w-full sm:w-56"
          placeholder="بحث برقم الفاتورة أو العميل…"
        />
      </form>

      {/* الجدول */}
      <div className="card p-5">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد فواتير</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">رقم الفاتورة</th>
                  <th className="py-2 pr-3 text-right font-semibold">النوع</th>
                  <th className="py-2 pr-3 text-right font-semibold">العميل</th>
                  <th className="py-2 pr-3 text-right font-semibold">البائع</th>
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 pr-3 text-right font-semibold">الإجمالي</th>
                  <th className="py-2 text-center font-semibold">الحالة</th>
                  <th className="py-2 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{s.invoice_no}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`badge ${
                          s.type === 'sale'
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                            : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                        }`}
                      >
                        {typeLabel[s.type] || s.type}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{s.customer_name || '—'}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{sellerName(s.seller_id)}</td>
                    <td className="py-2 pr-3 text-olive-500">{formatDateTime(s.created_at)}</td>
                    <td className={`py-2 pl-3 text-right font-bold ${s.type === 'sale' ? 'text-green-600' : 'text-red-600'}`}>
                      {s.type === 'sale' ? '+' : '-'}
                      {formatMoney(s.total)}
                    </td>
                    <td className="py-2 text-center">
                      <span className={`badge ${
                        s.status === 'returned'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                          : s.status === 'partially_returned'
                            ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300'
                            : s.status === 'voided'
                              ? 'bg-olive-200 text-olive-600 dark:bg-olive-800 dark:text-olive-300'
                              : 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                      }`}>
                        {SALE_STATUS_LABEL[s.status] ?? s.status}
                      </span>
                    </td>
                    <td className="py-2">
                      <div className="flex items-center justify-center gap-1">
                        <Link
                          href={`/invoices/${s.id}`}
                          className="rounded-lg border border-olive-200 px-2.5 py-1 text-xs font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
                        >
                          📄 PDF
                        </Link>
                        <Link
                          href={`/invoices/${s.id}/receipt`}
                          className="rounded-lg border border-olive-200 px-2.5 py-1 text-xs font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
                        >
                          🧾
                        </Link>
                        <DeleteInvoiceButton kind="sale" id={s.id} label={`فاتورة #${s.invoice_no}`} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* فواتير التحصيل */}
      <div className="card p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">فواتير التحصيل (سداد)</h2>
          <Link href="/invoices/new" className="text-xs font-semibold text-olive-600 hover:underline dark:text-olive-300">
            تسجيل تحصيل +
          </Link>
        </div>
        {collections.length === 0 ? (
          <p className="py-6 text-center text-sm text-olive-400">لا توجد فواتير تحصيل</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الرقم</th>
                  <th className="py-2 pr-3 text-right font-semibold">العميل</th>
                  <th className="py-2 pr-3 text-right font-semibold">الطريقة</th>
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 pl-3 text-right font-semibold">المبلغ</th>
                  <th className="py-2 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {collections.map((c) => (
                  <tr key={c.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{c.collection_no}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{c.customer_name || '—'}</td>
                    <td className="py-2 pr-3 text-olive-500">{METHOD_LABEL[c.method] || c.method}</td>
                    <td className="py-2 pr-3 text-olive-500">{formatDateTime(c.created_at)}</td>
                    <td className="py-2 pl-3 text-right font-bold text-green-600">+{formatMoney(c.amount)}</td>
                    <td className="py-2">
                      <div className="flex items-center justify-center gap-1">
                        <Link
                          href={`/invoices/collection/${c.id}`}
                          className="rounded-lg border border-olive-200 px-2.5 py-1 text-xs font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
                        >
                          📄 PDF
                        </Link>
                        <Link
                          href={`/invoices/collection/${c.id}/receipt`}
                          className="rounded-lg border border-olive-200 px-2.5 py-1 text-xs font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
                        >
                          🧾
                        </Link>
                        <DeleteInvoiceButton
                          kind="collection"
                          id={c.id}
                          label={`تحصيل ${c.collection_no}`}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
