import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDate, formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import { shiftPeriodName } from '@/lib/shifts';
import type { DailyReportSnapshot } from '@/lib/types';

type SnapshotRow = {
  id: string;
  day: string;
  label: string;
  seller_name?: string | null;
  snapshot: DailyReportSnapshot | null;
  note: string | null;
  created_at: string;
};

/** عرض تقرير محفوظ من الجدول الاسترجاعي (المالك فقط) */
export default async function ReportArchiveDetailPage({
  params,
}: {
  params: Promise<{ kind: string; id: string }>;
}) {
  await requirePermission('reports');
  const { kind, id } = await params;
  if (kind !== 'daily' && kind !== 'shift') notFound();

  const { data } =
    kind === 'daily'
      ? await supabaseServer.rpc('rpc_get_daily_report', { p_id: id, p_day: null })
      : await supabaseServer.rpc('rpc_get_shift_report', { p_id: id });

  const row = (data?.[0] ?? null) as SnapshotRow | null;
  if (!row) notFound();

  const snap: DailyReportSnapshot = row.snapshot ?? {};
  const shifts = snap.shifts ?? [];
  const topItems = snap.top_items ?? [];
  const expCats = snap.expense_categories ?? [];
  const methods = snap.payment_methods ?? [];
  const isDaily = kind === 'daily';

  const variance = Number(snap.variance_total ?? 0);
  const matched = snap.drawer_matched;
  const openShifts = Number(snap.open_shifts ?? 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">
            {isDaily ? 'تقرير اليومية' : 'تقرير الوردية'}
          </h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            {row.label}
            {row.seller_name ? ` · ${row.seller_name}` : ''} · حُفظ {formatDateTime(row.created_at)}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/reports/archive" className="btn-secondary text-sm">
            ← الجدول الاسترجاعي
          </Link>
        </div>
      </div>

      {/* بطاقة الحالة */}
      <div
        className={`card p-4 ${
          openShifts > 0
            ? 'border-sky-300 dark:border-sky-800'
            : matched === true || Math.abs(variance) < 0.01
              ? 'border-emerald-300 dark:border-emerald-800'
              : 'border-rose-300 dark:border-rose-800'
        }`}
      >
        <p className="text-xs text-olive-500 dark:text-olive-400">مطابقة الدرج للخزنة</p>
        <p className="mt-1 text-lg font-extrabold">
          {openShifts > 0 ? (
            <span className="text-sky-700 dark:text-sky-400">
              لا يزال هناك {openShifts} وردية مفتوحة — لا يمكن الجزم بمطابقة اليوم
            </span>
          ) : Math.abs(variance) < 0.01 ? (
            <span className="text-emerald-700 dark:text-emerald-400">✓ مطابق تماماً — لا عجز ولا فائض</span>
          ) : (
            <span className="text-rose-700 dark:text-rose-400">
              فرق {formatMoney(Math.abs(variance))} — {variance < 0 ? 'عجز' : 'فائض'}
            </span>
          )}
        </p>
      </div>

      {/* الأرقام */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="المبيعات" value={formatMoney(Number(snap.sales_total ?? 0))} tone="emerald" />
        <Stat label="المرتجعات" value={formatMoney(Number(snap.returns_total ?? 0))} tone="rose" />
        <Stat label="المصروفات" value={formatMoney(Number(snap.expenses_total ?? 0))} tone="amber" />
        <Stat label="الربح" value={formatMoney(Number(snap.profit ?? 0))} tone="plain" />
        <Stat label="مبيعات كاش" value={formatMoney(Number(snap.cash_sales ?? 0))} tone="plain" />
        <Stat label="التحصيلات" value={formatMoney(Number(snap.collections_total ?? 0))} tone="plain" />
        <Stat label="العجز المسجَّل" value={formatMoney(Number(snap.shortfall_total ?? 0))} tone="rose" />
        <Stat label="الفائض المسجَّل" value={formatMoney(Number(snap.surplus_total ?? 0))} tone="amber" />
      </div>

      {/* الورديات */}
      {shifts.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <h2 className="border-b border-olive-200 p-4 text-base font-bold text-olive-800 dark:border-olive-800 dark:text-olive-50">
            الورديات ({shifts.length})
          </h2>
          <table className="w-full min-w-[780px] text-sm">
            <thead className="bg-olive-50/70 text-xs text-olive-600 dark:bg-olive-900/40 dark:text-olive-300">
              <tr>
                <th className="p-3 text-right font-bold">الوردية</th>
                <th className="p-3 text-left font-bold">الفتح</th>
                <th className="p-3 text-left font-bold">المتوقع</th>
                <th className="p-3 text-left font-bold">المعدود</th>
                <th className="p-3 text-left font-bold">الفرق</th>
                <th className="p-3 text-left font-bold">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s) => {
                const diff = Number(s.difference ?? 0);
                return (
                  <tr key={s.shift_id} className="border-t border-olive-100 dark:border-olive-900/60">
                    <td className="p-3 font-semibold text-olive-800 dark:text-olive-100">
                      {s.label}
                      <span className="block text-xs font-normal text-olive-500">
                        {shiftPeriodName(s.period)}
                      </span>
                    </td>
                    <td className="p-3 text-left tabular-nums">{formatMoney(Number(s.opening_cash ?? 0))}</td>
                    <td className="p-3 text-left tabular-nums">{formatMoney(Number(s.expected_cash ?? 0))}</td>
                    <td className="p-3 text-left tabular-nums">{formatMoney(Number(s.closing_cash ?? 0))}</td>
                    <td className="p-3 text-left tabular-nums">
                      {Math.abs(diff) < 0.01 ? (
                        <span className="text-emerald-600">0.00</span>
                      ) : (
                        <span className={diff < 0 ? 'font-bold text-rose-600' : 'font-bold text-amber-600'}>
                          {diff < 0 ? 'عجز ' : 'فائض '}
                          {formatMoney(Math.abs(diff))}
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      {s.status === 'open' ? (
                        <span className="badge bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                          مفتوحة
                        </span>
                      ) : (
                        <span className="badge-green">مُسلَّمة</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* الأصناف + الفئات */}
      <div className="grid gap-4 lg:grid-cols-2">
        {topItems.length > 0 && (
          <div className="card p-5">
            <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">أكثر الأصناف مبيعاً</h2>
            <ul className="flex flex-col gap-2">
              {topItems.map((it, i) => (
                <li
                  key={i}
                  className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30"
                >
                  <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">{it.product_name}</span>
                  <span className="text-xs text-olive-500 dark:text-olive-400">
                    {formatWeight(it.quantity)} · {formatMoney(it.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {expCats.length > 0 && (
          <div className="card p-5">
            <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المصروفات حسب الفئة</h2>
            <ul className="flex flex-col gap-2">
              {expCats.map((e, i) => (
                <li
                  key={i}
                  className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30"
                >
                  <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">{e.category}</span>
                  <span className="text-sm font-bold text-rose-600">{formatMoney(e.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {methods.length > 0 && (
        <div className="card p-5">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المبيعات حسب طريقة الدفع</h2>
          <div className="flex flex-wrap gap-2">
            {methods.map((m, i) => (
              <div key={i} className="rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                <p className="text-xs text-olive-500 dark:text-olive-400">
                  {m.method === 'cash'
                    ? 'كاش'
                    : m.method === 'wallet'
                      ? 'محفظة'
                      : m.method === 'instapay'
                        ? 'إنستاباي'
                        : m.method === 'card'
                          ? 'بطاقة'
                          : 'آجل'}
                </p>
                <p className="text-sm font-bold text-olive-800 dark:text-olive-100">{formatMoney(m.amount)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {row.note && (
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">ملاحظة محفوظة</p>
          <p className="mt-1 text-sm text-olive-800 dark:text-olive-100">{row.note}</p>
        </div>
      )}

      <p className="text-center text-xs text-olive-400">
        لقطة محفوظة بتاريخ {formatDate(row.day)} — الأرقام لا تتغير بتغير بيانات لاحقة
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'emerald' | 'rose' | 'amber' | 'plain';
}) {
  const color =
    tone === 'emerald'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'rose'
        ? 'text-rose-700 dark:text-rose-400'
        : tone === 'amber'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-olive-800 dark:text-olive-100';
  return (
    <div className="card p-4">
      <p className="text-xs text-olive-500 dark:text-olive-400">{label}</p>
      <p className={`mt-1 text-xl font-extrabold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}
