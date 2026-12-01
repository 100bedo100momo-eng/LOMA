import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDateTime, formatMoney } from '@/lib/format';
import { shiftPeriodOf } from '@/lib/shifts';

/** صف وردية كما هو في قاعدة البيانات (مع اسم من فتحها) */
interface ShiftRow {
  id: string;
  seller_id: string;
  status: 'open' | 'closed';
  opening_cash: number;
  period: 'morning' | 'evening' | null;
  closing_cash: number | null;
  expected_cash: number | null;
  difference: number | null;
  opened_at: string;
  closed_at: string | null;
}

export default async function ShiftsPage() {
  await requirePermission('shifts');

  const [res, sellersRes, salesRes] = await Promise.all([
    supabaseServer
      .from('shifts')
      .select('id, seller_id, status, opening_cash, period, closing_cash, expected_cash, difference, opened_at, closed_at')
      .order('opened_at', { ascending: false })
      .limit(100),
    supabaseServer.from('profiles').select('id, full_name'),
    supabaseServer
      .from('sales')
      .select('shift_id, total, type')
      .is('deleted_at', null)
      .not('shift_id', 'is', null),
  ]);

  const shifts = (res.data ?? []) as ShiftRow[];
  const sellers = sellersRes.data ?? [];
  const sellerName = (id: string) =>
    (sellers as { id: string; full_name: string | null }[] | null)?.find((s) => s.id === id)?.full_name || null;

  // إجمالي مبيعات كل وردية = مجموع فواتيرها المرتبطة بـ shift_id (لا يوجد عمود جاهز)
  const salesByShift = new Map<string, number>();
  for (const sale of (salesRes.data ?? []) as { shift_id: string; total: number; type: string }[]) {
    if (sale.type !== 'sale') continue;
    salesByShift.set(sale.shift_id, (salesByShift.get(sale.shift_id) ?? 0) + Number(sale.total ?? 0));
  }
  const shiftSales = (id: string) => salesByShift.get(id) ?? 0;

  const openCount = shifts.filter((s) => s.status === 'open').length;
  const totalSales = shifts.reduce((sum, sh) => sum + shiftSales(sh.id), 0);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الورديات</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          كل وردية باسم الكاشير الذي فتحها وفترتها (صباحية / مسائية)، وتقفيلها مع الفرق المتوقع مقابل المعدود
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">ورديات مفتوحة</p>
          <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{openCount}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي الورديات</p>
          <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{shifts.length}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي المبيعات بالورديات</p>
          <p className="mt-1 text-xl font-extrabold text-green-600">{formatMoney(totalSales)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">العجز / الفائض</p>
          <p className="mt-1 text-xl font-extrabold">
            <span className="text-red-600">
              {formatMoney(
                shifts.reduce((s, sh) => s + (sh.difference != null && sh.difference < 0 ? -sh.difference : 0), 0)
              )}
            </span>
            <span className="mx-1 text-olive-300">/</span>
            <span className="text-amber-600">
              {formatMoney(
                shifts.reduce((s, sh) => s + (sh.difference != null && sh.difference > 0 ? sh.difference : 0), 0)
              )}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-olive-400">عجز / فائض</p>
        </div>
      </div>

      <div className="card p-5">
        {shifts.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد ورديات</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الوردية</th>
                  <th className="py-2 pr-3 text-right font-semibold">الكاشير / البائع</th>
                  <th className="py-2 pr-3 text-right font-semibold">الفترة</th>
                  <th className="py-2 pr-3 text-right font-semibold">فتح</th>
                  <th className="py-2 pr-3 text-right font-semibold">نقدية الافتتاح</th>
                  <th className="py-2 pr-3 text-right font-semibold">المبيعات</th>
                  <th className="py-2 pr-3 text-right font-semibold">المتوقع</th>
                  <th className="py-2 pr-3 text-right font-semibold">المعدود</th>
                  <th className="py-2 pr-3 text-right font-semibold">الفرق</th>
                  <th className="py-2 text-right font-semibold">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {shifts.map((sh) => {
                  const period = shiftPeriodOf(sh.period, sh.opened_at);
                  const name = sellerName(sh.seller_id);
                  return (
                    <tr key={sh.id} className="border-b border-olive-100 dark:border-olive-900/50">
                      <td className="whitespace-nowrap py-2 pr-3 font-semibold">
                        {`وردية ${name || 'الكاشير'} — ${period.label}`}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">{name || '—'}</td>
                      <td className="whitespace-nowrap py-2 pr-3">
                        <span className={sh.status === 'open' ? 'badge-green' : 'badge-yellow'}>
                          {period.emoji} {period.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-olive-500">{formatDateTime(sh.opened_at)}</td>
                      <td className="py-2 pr-3">{formatMoney(sh.opening_cash)}</td>
                      <td className="py-2 pr-3 font-semibold text-olive-700 dark:text-olive-200">
                        {formatMoney(shiftSales(sh.id))}
                      </td>
                      <td className="py-2 pr-3">{sh.expected_cash != null ? formatMoney(sh.expected_cash) : '—'}</td>
                      <td className="py-2 pr-3">{sh.closing_cash != null ? formatMoney(sh.closing_cash) : '—'}</td>
                      <td className="py-2 pr-3">
                        {sh.difference == null ? (
                          '—'
                        ) : Math.abs(sh.difference) < 0.01 ? (
                          <span className="font-bold text-green-600">مطابق ✓</span>
                        ) : sh.difference > 0 ? (
                          <span className="badge-yellow font-bold">
                            فائض {formatMoney(sh.difference)}
                          </span>
                        ) : (
                          <span className="badge-red font-bold">
                            عجز {formatMoney(Math.abs(sh.difference))}
                          </span>
                        )}
                      </td>
                      <td className="py-2">
                        {sh.status === 'open' ? (
                          <span className="badge-green">مفتوحة</span>
                        ) : (
                          <span className="badge-yellow">متقفلة</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
