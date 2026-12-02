import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDateTime, formatMoney } from '@/lib/format';
import { shiftLabel } from '@/lib/shifts';

export default async function ExpensesPage() {
  await requirePermission('expenses');

  const [res, sellersRes, shiftsRes] = await Promise.all([
    supabaseServer
      .from('expenses')
      .select('id, amount, category, note, seller_id, shift_id, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    supabaseServer.from('profiles').select('id, full_name'),
    supabaseServer.from('shifts').select('id, seller_id, opened_at'),
  ]);

  const expenses = res.data ?? [];
  const sellers = sellersRes.data ?? [];
  const shiftRows = (shiftsRes.data ?? []) as { id: string; seller_id: string; opened_at: string }[];

  const total = expenses.reduce((s, e) => s + (e.amount as number), 0);
  const sellerName = (id: string) =>
    (sellers as { id: string; full_name: string | null }[] | null)?.find((s) => s.id === id)?.full_name || '—';

  /** اسم الوردية التي خرج منها المصروف: «وردية البائع — الفترة الصباحية» */
  const expenseShift = (shiftId: string | null) => {
    if (!shiftId) return 'بدون وردية';
    const row = shiftRows.find((s) => s.id === shiftId);
    if (!row) return 'وردية محذوفة';
    return shiftLabel(row.opened_at, sellerName(row.seller_id));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المصروفات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">المصروفات المسجّلة من درج الكاشير</p>
        </div>
        <div className="card p-3">
          <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي المصروفات</p>
          <p className="text-xl font-extrabold text-red-600">{formatMoney(total)}</p>
        </div>
      </div>

      <div className="card p-5">
        {expenses.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد مصروفات</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 pr-3 text-right font-semibold">الفئة</th>
                  <th className="py-2 pr-3 text-right font-semibold">السبب</th>
                  <th className="py-2 pr-3 text-right font-semibold">المسجّل</th>
                  <th className="py-2 pr-3 text-right font-semibold">الوردية</th>
                  <th className="py-2 text-right font-semibold">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 text-olive-500">{formatDateTime(e.created_at)}</td>
                    <td className="py-2 pr-3 font-semibold">{e.category}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{e.note || '—'}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{sellerName(e.seller_id)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-olive-600 dark:text-olive-300">
                      {expenseShift(e.shift_id)}
                    </td>
                    <td className="py-2 text-right font-bold text-red-600">{formatMoney(e.amount)}</td>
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
