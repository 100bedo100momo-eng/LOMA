import Link from 'next/link';
import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDate, formatMoney, formatWeight } from '@/lib/format';
import { shiftPeriodName } from '@/lib/shifts';
import type { DailyReportRow, DailyReportSnapshot, ShiftReportRow } from '@/lib/types';

/**
 * جدول استرجاعي — تقارير اليومية والوردية المحفوظة (المالك فقط).
 * كل صف لقطة أرقام وقت الحفظ، تُفتح للعرض الكامل من /reports/archive/[kind]/[id].
 */
export default async function ReportArchivePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; from?: string; to?: string }>;
}) {
  await requirePermission('reports');
  const params = await searchParams;
  const tab = params.tab === 'shift' ? 'shift' : 'daily';
  const from = params.from || null;
  const to = params.to || null;

  const [dailyRes, shiftRes, vaultRes] = await Promise.all([
    supabaseServer.rpc('rpc_list_daily_reports', { p_from: from, p_to: to, p_limit: 120 }),
    supabaseServer.rpc('rpc_list_shift_reports', {
      p_from: from,
      p_to: to,
      p_seller_id: null,
      p_limit: 200,
    }),
    supabaseServer.rpc('rpc_vault_balance'),
  ]);

  const daily = (dailyRes.data ?? []) as DailyReportRow[];
  const shifts = (shiftRes.data ?? []) as ShiftReportRow[];
  const vault = (vaultRes.data?.[0] ?? null) as { cash_balance: number; entries_count: number } | null;

  const totalShortfall = daily.reduce((a, r) => a + Number(r.shortfall_total ?? 0), 0);
  const totalSurplus = daily.reduce((a, r) => a + Number(r.surplus_total ?? 0), 0);

  const qs = (next: string) => {
    const p = new URLSearchParams();
    p.set('tab', next);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return `/reports/archive?${p.toString()}`;
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الجدول الاسترجاعي</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            تقارير اليومية والوردية المحفوظة — لقطات ثابتة لا تتغير مع تعديل البيانات
          </p>
        </div>
        <Link href="/reports" className="btn-secondary text-sm">
          ← التقارير
        </Link>
      </div>

      {/* الخزنة */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">رصيد الخزنة الحالي</p>
          <p className="mt-1 text-2xl font-extrabold text-olive-900 tabular-nums dark:text-white">
            {formatMoney(Number(vault?.cash_balance ?? 0))}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">حركات الخزنة</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-olive-800 dark:text-olive-100">
            {Number(vault?.entries_count ?? 0)}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي العجز المسجَّل</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-rose-600">
            {formatMoney(totalShortfall)}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي الفائض المسجَّل</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-amber-600">
            {formatMoney(totalSurplus)}
          </p>
        </div>
      </div>

      {/* التبويبات والفترة */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Link
            href={qs('daily')}
            className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
              tab === 'daily'
                ? 'bg-olive-600 text-white shadow'
                : 'border border-olive-300 bg-white text-olive-700 hover:bg-olive-50 dark:border-olive-800 dark:bg-olive-950/60 dark:text-olive-200'
            }`}
          >
            يوميات ({daily.length})
          </Link>
          <Link
            href={qs('shift')}
            className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
              tab === 'shift'
                ? 'bg-olive-600 text-white shadow'
                : 'border border-olive-300 bg-white text-olive-700 hover:bg-olive-50 dark:border-olive-800 dark:bg-olive-950/60 dark:text-olive-200'
            }`}
          >
            ورديات ({shifts.length})
          </Link>
        </div>

        <form action="/reports/archive" method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value={tab} />
          <div>
            <label className="mb-1 block text-xs text-olive-500" htmlFor="from">
              من
            </label>
            <input id="from" type="date" name="from" defaultValue={from ?? ''} className="input py-1.5 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-olive-500" htmlFor="to">
              إلى
            </label>
            <input id="to" type="date" name="to" defaultValue={to ?? ''} className="input py-1.5 text-sm" />
          </div>
          <button type="submit" className="btn-secondary text-sm">
            تصفية
          </button>
        </form>
      </div>

      {/* الجدول */}
      {tab === 'daily' ? (
        <div className="card overflow-x-auto p-0">
          {daily.length === 0 ? (
            <p className="p-6 text-sm text-olive-400">لا توجد يوميات محفوظة بعد — تُحفظ تلقائياً عند إغلاق آخر وردية</p>
          ) : (
            <table className="w-full min-w-[860px] text-sm">
              <thead className="border-b border-olive-200 bg-olive-50/70 text-xs text-olive-600 dark:border-olive-800 dark:bg-olive-900/40 dark:text-olive-300">
                <tr>
                  <th className="p-3 text-right font-bold">اليوم</th>
                  <th className="p-3 text-left font-bold">المبيعات</th>
                  <th className="p-3 text-left font-bold">المرتجع</th>
                  <th className="p-3 text-left font-bold">المصروف</th>
                  <th className="p-3 text-left font-bold">الربح</th>
                  <th className="p-3 text-left font-bold">عجز</th>
                  <th className="p-3 text-left font-bold">فائض</th>
                  <th className="p-3 text-left font-bold">رصيد الخزنة</th>
                  <th className="p-3 text-left font-bold">الحالة</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {daily.map((r) => {
                  const snap = r.snapshot as unknown as DailyReportSnapshot | undefined;
                  const matched = snap?.drawer_matched;
                  const open = Number(snap?.open_shifts ?? 0);
                  return (
                    <tr key={r.id} className="border-b border-olive-100 last:border-0 dark:border-olive-900/60">
                      <td className="p-3 font-bold text-olive-800 dark:text-olive-100">
                        {formatDate(r.day)}
                      </td>
                      <td className="p-3 text-left tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatMoney(Number(r.sales_total))}
                      </td>
                      <td className="p-3 text-left tabular-nums text-rose-700 dark:text-rose-400">
                        {formatMoney(Number(r.returns_total))}
                      </td>
                      <td className="p-3 text-left tabular-nums text-amber-700 dark:text-amber-400">
                        {formatMoney(Number(r.expenses_total))}
                      </td>
                      <td className="p-3 text-left font-bold tabular-nums">
                        {formatMoney(Number(r.profit))}
                      </td>
                      <td className="p-3 text-left tabular-nums">
                        {Number(r.shortfall_total) > 0 ? (
                          <span className="badge bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                            {formatMoney(Number(r.shortfall_total))}
                          </span>
                        ) : (
                          <span className="text-olive-300">—</span>
                        )}
                      </td>
                      <td className="p-3 text-left tabular-nums">
                        {Number(r.surplus_total) > 0 ? (
                          <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                            {formatMoney(Number(r.surplus_total))}
                          </span>
                        ) : (
                          <span className="text-olive-300">—</span>
                        )}
                      </td>
                      <td className="p-3 text-left font-semibold tabular-nums">
                        {formatMoney(Number(r.vault_balance))}
                      </td>
                      <td className="p-3">
                        {open > 0 ? (
                          <span className="badge bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                            {open} وردية مفتوحة
                          </span>
                        ) : matched ? (
                          <span className="badge-green">مطابق للخزنة</span>
                        ) : (
                          <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                            بفرق
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-left">
                        <Link href={`/reports/archive/daily/${r.id}`} className="text-sm font-bold text-olive-700 underline dark:text-olive-300">
                          عرض
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="card overflow-x-auto p-0">
          {shifts.length === 0 ? (
            <p className="p-6 text-sm text-olive-400">لا توجد تقارير ورديات محفوظة بعد</p>
          ) : (
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b border-olive-200 bg-olive-50/70 text-xs text-olive-600 dark:border-olive-800 dark:bg-olive-900/40 dark:text-olive-300">
                <tr>
                  <th className="p-3 text-right font-bold">الوردية</th>
                  <th className="p-3 text-right font-bold">اليوم</th>
                  <th className="p-3 text-left font-bold">المتوقع</th>
                  <th className="p-3 text-left font-bold">المعدود</th>
                  <th className="p-3 text-left font-bold">عجز</th>
                  <th className="p-3 text-left font-bold">فائض</th>
                  <th className="p-3 text-left font-bold">فواتير</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {shifts.map((r) => (
                  <tr key={r.id} className="border-b border-olive-100 last:border-0 dark:border-olive-900/60">
                    <td className="p-3">
                      <p className="font-bold text-olive-800 dark:text-olive-100">{r.label}</p>
                      <p className="text-xs text-olive-500">
                        {r.period ? shiftPeriodName(r.period) : '—'}
                        {r.seller_name ? ` · ${r.seller_name}` : ''}
                      </p>
                    </td>
                    <td className="p-3 text-xs text-olive-600 dark:text-olive-300">{formatDate(r.day)}</td>
                    <td className="p-3 text-left font-semibold tabular-nums">{formatMoney(Number(r.expected_cash))}</td>
                    <td className="p-3 text-left font-semibold tabular-nums">{formatMoney(Number(r.closing_cash))}</td>
                    <td className="p-3 text-left tabular-nums">
                      {Number(r.shortfall) > 0 ? (
                        <span className="badge bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                          {formatMoney(Number(r.shortfall))}
                        </span>
                      ) : (
                        <span className="text-olive-300">—</span>
                      )}
                    </td>
                    <td className="p-3 text-left tabular-nums">
                      {Number(r.surplus) > 0 ? (
                        <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                          {formatMoney(Number(r.surplus))}
                        </span>
                      ) : (
                        <span className="text-olive-300">—</span>
                      )}
                    </td>
                    <td className="p-3 text-left tabular-nums">{r.invoice_count}</td>
                    <td className="p-3 text-left">
                      <Link href={`/reports/archive/shift/${r.id}`} className="text-sm font-bold text-olive-700 underline dark:text-olive-300">
                        عرض
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <p className="text-xs text-olive-400">
        💡 تُحفظ لقطة تقرير الوردية ولقطة اليومية تلقائياً عند تسليم الوردية، ويمكن للمالك الحفظ اليدوي من
        صفحة التقارير.
      </p>
    </div>
  );
}
