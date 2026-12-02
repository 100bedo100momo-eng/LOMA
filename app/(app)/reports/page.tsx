import Link from 'next/link';
import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDate, formatMoney, formatWeight } from '@/lib/format';
import { SaveReportButtons } from './SaveReportButtons';

/** التقارير — المالك فقط */
export default async function ReportsPage() {
  await requirePermission('reports');

  // مبيعات اليوم + 30 يوم
  const [todayRes, monthRes, topRes, expenseRes] = await Promise.all([
    supabaseServer.rpc('rpc_dashboard_today'),
    supabaseServer
      .from('sales')
      .select('id, type, total, discount, created_at')
      .is('deleted_at', null)
      .gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()),
    supabaseServer
      .from('sale_items')
      .select('product_id, product_name, quantity, amount, unit_price')
      .order('amount', { ascending: false })
      .limit(10),
    supabaseServer
      .from('expenses')
      .select('amount, category, note, created_at')
      .gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()),
  ]);

  // ورديات اليوم (لعرض أزرار الحفظ وربط الوردية بتقريرها)
  const todayShiftsRes = await supabaseServer.rpc('rpc_current_shift');
  const dash = todayRes.data?.[0] ?? null;
  const monthSales = monthRes.data ?? [];
  const topItems = topRes.data ?? [];
  const expenses = expenseRes.data ?? [];

  const monthSalesTotal = monthSales.filter((s) => s.type === 'sale').reduce((a, s) => a + (s.total as number), 0);
  const monthReturnsTotal = monthSales.filter((s) => s.type === 'return').reduce((a, s) => a + (s.total as number), 0);
  const monthExpenses = expenses.reduce((a, e) => a + (e.amount as number), 0);
  const netProfit = monthSalesTotal - monthReturnsTotal - monthExpenses;

  /** تجميع المصروفات حسب التصنيف — للفلترة ومتابعة صافي الربح (0015) */
  const expensesByCategory = Object.entries(
    expenses.reduce<Record<string, number>>((acc, e) => {
      const key = (e.category as string) || 'بدون تصنيف';
      acc[key] = (acc[key] ?? 0) + Number(e.amount as number);
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">التقارير</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">ملخص آخر 30 يوم — المالك فقط</p>
        </div>
        <Link href="/reports/archive" className="btn-secondary text-sm">
          🗂️ الجدول الاسترجاعي
        </Link>
      </div>

      <SaveReportButtons
        shifts={((todayShiftsRes.data ?? []) as Array<{ id: string; label: string; status: string }>)
          .filter((s) => s.status === 'closed')
          .map((s) => ({ id: s.id, label: s.label }))}
      />

      {/* المؤشرات */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي المبيعات (30 يوم)</p>
          <p className="mt-1 text-2xl font-extrabold text-green-600">{formatMoney(monthSalesTotal)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">المرتجعات (30 يوم)</p>
          <p className="mt-1 text-2xl font-extrabold text-red-600">{formatMoney(monthReturnsTotal)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">المصروفات (30 يوم)</p>
          <p className="mt-1 text-2xl font-extrabold text-amber-600">{formatMoney(monthExpenses)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-olive-500 dark:text-olive-400">صافي الربح (30 يوم)</p>
          <p className={`mt-1 text-2xl font-extrabold ${netProfit >= 0 ? 'text-olive-700 dark:text-olive-200' : 'text-red-600'}`}>
            {formatMoney(netProfit)}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* أكثر الأصناف مبيعاً */}
        <div className="card p-5">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">أكثر الأصناف مبيعاً</h2>
          {topItems.length === 0 ? (
            <p className="text-sm text-olive-400">لا توجد بيانات</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {topItems.map((item, i) => (
                <li key={i} className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                  <span className="flex items-center gap-2 text-sm font-semibold text-olive-700 dark:text-olive-200">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-olive-600 text-xs font-bold text-white">
                      {i + 1}
                    </span>
                    {(item as { product_name: string }).product_name}
                  </span>
                  <span className="text-sm text-olive-500 dark:text-olive-400">
                    {formatWeight((item as { quantity: number }).quantity)} · {formatMoney((item as { amount: number }).amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* المصروفات حسب الفئة */}
        <div className="card p-5">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المصروفات (30 يوم)</h2>
          {expenses.length === 0 ? (
            <p className="text-sm text-olive-400">لا توجد مصروفات</p>
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {expensesByCategory.map(([name, sum]) => (
                  <li key={name} className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                    <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">{name}</span>
                    <span className="text-sm font-bold text-red-600">{formatMoney(sum)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-center justify-between border-t border-olive-200 pt-2 text-sm dark:border-olive-800">
                <span className="font-bold text-olive-700 dark:text-olive-200">الإجمالي</span>
                <span className="font-extrabold text-red-600">{formatMoney(monthExpenses)}</span>
              </div>
              <Link href="/expenses" className="mt-2 block text-center text-[11px] font-bold text-olive-500 hover:underline">
                فلترة المصروفات بالتصنيف →
              </Link>
            </>
          )}
        </div>
      </div>

      {/* ملخص اليوم */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
          ملخص اليوم — {formatDate(dash?.day ?? new Date())}
        </h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-olive-500">المبيعات</p>
            <p className="text-lg font-bold text-green-600">{formatMoney(dash?.total_sales ?? 0)}</p>
          </div>
          <div>
            <p className="text-xs text-olive-500">عدد الفواتير</p>
            <p className="text-lg font-bold">{(dash?.invoice_count ?? 0) as number}</p>
          </div>
          <div>
            <p className="text-xs text-olive-500">متوسط الفاتورة</p>
            <p className="text-lg font-bold">{formatMoney(dash?.avg_invoice ?? 0)}</p>
          </div>
          <div>
            <p className="text-xs text-olive-500">الربح</p>
            <p className="text-lg font-bold text-olive-700 dark:text-olive-200">{formatMoney(dash?.profit ?? 0)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
