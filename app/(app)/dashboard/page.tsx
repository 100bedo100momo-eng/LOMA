import { requireRole } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { StatCard } from '@/components/ui';
import { formatDate, formatMoney, formatNumber } from '@/lib/format';

export default async function DashboardPage() {
  await requireRole(['owner']);

  const [dashRes, salesRes, expensesRes, sellersRes, stockRes] = await Promise.all([
    supabaseServer.rpc('rpc_dashboard_today'),
    supabaseServer
      .from('sales')
      .select('id, invoice_no, total, payment_method, seller_id, created_at')
      .eq('type', 'sale')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(6),
    supabaseServer
      .from('expenses')
      .select('id, amount, category, note, created_at')
      .order('created_at', { ascending: false })
      .limit(5),
    supabaseServer
      .from('profiles')
      .select('id, full_name, role')
      .eq('role', 'seller')
      .eq('hidden', false)
      .eq('active', true),
    supabaseServer.rpc('rpc_reorder_suggestions'),
  ]);

  const dash = dashRes.data?.[0] ?? null;
  const todaySales = salesRes.data ?? [];
  const todayExpenses = expensesRes.data ?? [];
  const sellers = (sellersRes.data ?? []) as { id: string; full_name: string | null }[];
  const reorder = (stockRes.data ?? []) as {
    name: string;
    unit: string;
    stock: number;
    min_order: number;
    suggested: number;
  }[];

  const topItems = (dash?.top_items ?? []) as {
    product_name: string;
    quantity: string;
    amount: string;
  }[];
  const alerts = (dash?.alerts ?? []) as { product_name: string; stock: string; min_order: string }[];

  // توحيد شكل مقترحات الطلب مع التنبيهات لتوحيد عرض القائمة
  const reorderAlerts = reorder.map((r) => ({
    product_name: r.name,
    stock: String(r.stock),
    min_order: String(r.min_order),
  }));

  const sellerName = (id: string) =>
    sellers.find((s) => s.id === id)?.full_name || 'بائع';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">
          لوحة التحكم — {formatDate(dash?.day ?? new Date())}
        </h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">ملخص أداء المحل لهذا اليوم</p>
      </div>

      {/* الإحصائيات */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="إجمالي البيع" value={formatMoney(dash?.total_sales ?? 0)} tone="olive" />
        <StatCard label="الربح (بعد التكلفة)" value={formatMoney(dash?.profit ?? 0)} tone="green" />
        <StatCard label="عدد الفواتير" value={formatNumber(dash?.invoice_count ?? 0)} tone="blue" />
        <StatCard label="متوسط الفاتورة" value={formatMoney(dash?.avg_invoice ?? 0)} tone="olive" />
        <StatCard label="المصروفات اليوم" value={formatMoney(todayExpenses.reduce((s, e) => s + (e.amount as number), 0))} tone="amber" />
        <StatCard label="صنف تحت الطلب" value={formatNumber(reorder.length)} tone="red" hint="ينبغي طلب كميات" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* أكثر الأصناف مبيعاً */}
        <div className="card p-5">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
            أكثر الأصناف مبيعاً
          </h2>
          {topItems.length === 0 ? (
            <p className="text-sm text-olive-400">لا توجد مبيعات اليوم</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {topItems.map((item, i) => (
                <li
                  key={item.product_name}
                  className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-olive-700 dark:text-olive-200">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-olive-600 text-xs font-bold text-white">
                      {i + 1}
                    </span>
                    {item.product_name}
                  </span>
                  <span className="text-sm text-olive-500 dark:text-olive-400">
                    {item.quantity} كجم · {formatMoney(item.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* التنبيهات */}
        <div className="card p-5">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">التنبيهات</h2>
          {alerts.length === 0 && reorder.length === 0 ? (
            <p className="text-sm text-olive-400">كل الأصناف متوفرة بكميات كافية ✅</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {[...alerts, ...reorderAlerts.slice(0, 6)].map((a, i) => (
                <li
                  key={`${a.product_name}-${i}`}
                  className="flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-900/20"
                >
                  <span className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                    ⚠️ {a.product_name}
                  </span>
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    الرصيد {formatWeightShort(a.stock)} / الحد {formatWeightShort(a.min_order)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* الفواتير الأخيرة */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
          الفواتير الأخيرة اليوم
        </h2>
        {todaySales.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد فواتير اليوم</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">رقم الفاتورة</th>
                  <th className="py-2 pr-3 text-right font-semibold">الوقت</th>
                  <th className="py-2 pr-3 text-right font-semibold">البائع</th>
                  <th className="py-2 pr-3 text-right font-semibold">طريقة الدفع</th>
                  <th className="py-2 text-right font-semibold">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {todaySales.map((s) => (
                  <tr key={s.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{s.invoice_no}</td>
                    <td className="py-2 pr-3 text-olive-500">
                      {new Date(s.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-2 pr-3">{sellerName(s.seller_id)}</td>
                    <td className="py-2 pr-3 text-olive-500">{s.payment_method}</td>
                    <td className="py-2 text-right font-bold">{formatMoney(s.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* المصروفات الأخيرة */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المصروفات الأخيرة</h2>
        {todayExpenses.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد مصروفات</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {todayExpenses.map((e) => (
              <li key={e.id} className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">
                  {e.category} — {e.note}
                </span>
                <span className="text-sm font-bold text-red-600">{formatMoney(e.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function formatWeightShort(v: string | number | null | undefined): string {
  const n = typeof v === 'string' ? parseFloat(v) : v ?? 0;
  return `${n} كجم`;
}
