import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { Notice } from '@/components/ui';
import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';

/** صفحة «توصيلات اليوم» — للكاشير (بائع) والمالك */
export default async function DeliveriesPage() {
  await requirePermission('deliveries');

  const [res, salesRes] = await Promise.all([
    supabaseServer.rpc('rpc_reorder_suggestions'),
    supabaseServer
      .from('sales')
      .select('id, invoice_no, total, payment_method, customer_name, created_at')
      .eq('type', 'sale')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const suggestions = (res.data ?? []) as {
    name: string;
    unit: string;
    stock: number;
    min_order: number;
    suggested: number;
  }[];

  const todaySales = salesRes.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">توصيلات اليوم</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          المشتريات الواردة اليوم ومقترحات الطلب للصنف اللي يخلص
        </p>
      </div>

      {/* مقترحات الطلب */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
          مقترحات الطلب (الصنف اللي قرب يخلص)
        </h2>
        {suggestions.length === 0 ? (
          <Notice type="success">كل الأصناف متوفرة — لا حاجة للطلب الآن</Notice>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الصنف</th>
                  <th className="py-2 pr-3 text-right font-semibold">الرصيد</th>
                  <th className="py-2 pr-3 text-right font-semibold">حد الطلب</th>
                  <th className="py-2 text-right font-semibold">الكمية المقترحة</th>
                </tr>
              </thead>
              <tbody>
                {suggestions.map((s) => (
                  <tr key={s.name} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{s.name}</td>
                    <td className="py-2 pr-3 text-amber-600">{formatWeight(s.stock)}</td>
                    <td className="py-2 pr-3 text-olive-500">{formatWeight(s.min_order)}</td>
                    <td className="py-2 text-right font-bold text-olive-700 dark:text-olive-200">
                      {formatWeight(s.suggested)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-olive-400">
          ⚠️ مقترح الطلب للعرض فقط — إنشاء شراء فعلي يتطلب دور المالك في صفحة المشتريات.
        </p>
      </div>

      {/* مبيعات اليوم */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">مبيعات اليوم (أحدث 10)</h2>
        {todaySales.length === 0 ? (
          <p className="text-sm text-olive-400">لا توجد مبيعات اليوم</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {todaySales.map((s) => (
              <li key={s.id} className="flex items-center justify-between rounded-xl bg-olive-50 px-3 py-2 dark:bg-olive-900/30">
                <span className="text-sm font-semibold text-olive-700 dark:text-olive-200">
                  {s.invoice_no} — {s.customer_name || 'عميل عادي'}
                </span>
                <span className="text-sm font-bold text-olive-700 dark:text-olive-200">
                  {formatMoney(s.total)}
                </span>
                <span className="text-xs text-olive-400">
                  {formatDateTime(s.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* معلومات المرتجع (للعرض) */}
      <div className="card p-5">
        <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المرتجعات</h2>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          يتم تسجيل المرتجع عبر الكاشير باختيار فاتورة سابقة. تُخصم الكمية من المخزون
          ويُسترد المبلغ نقداً.
        </p>
      </div>
    </div>
  );
}
