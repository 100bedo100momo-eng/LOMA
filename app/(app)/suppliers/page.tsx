import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatMoney } from '@/lib/format';

/** صفحة الموردين — المالك فقط، مع كشف حساب لكل مورد */
export default async function SuppliersPage() {
  await requirePermission('suppliers');

  const { data: suppliers } = await supabaseServer
    .from('suppliers')
    .select('id, name, phone, address, active, note')
    .eq('active', true)
    .order('name');

  const supplierList = suppliers ?? [];

  // كشف حساب لكل مورد
  interface StatementRow {
    invoice_no: string | null;
    amount: number;
    paid: number;
    created_at: string;
  }
  const statements: Array<{
    id: string;
    name: string;
    phone: string | null;
    address: string | null;
    active: boolean;
    note: string | null;
    statement: StatementRow[];
  }> = await Promise.all(
    supplierList.map(async (s) => {
      const { data } = await supabaseServer.rpc('rpc_supplier_statement', { p_supplier_id: s.id });
      return { ...s, statement: (data ?? []) as unknown as StatementRow[] };
    })
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الموردون</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">كشف حساب وملخص المشتريات لكل مورد</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {statements.map((s) => {
          const totalIn = (s.statement as { amount: number }[]).reduce((a, r) => a + r.amount, 0);
          return (
            <div key={s.id} className="card p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">{s.name}</h2>
                <span className="text-xs text-olive-400">{s.phone}</span>
              </div>
              {s.address && (
                <p className="mb-3 text-xs text-olive-500 dark:text-olive-400">{s.address}</p>
              )}

              {s.statement.length === 0 ? (
                <p className="text-sm text-olive-400">لا توجد مشتريات مسجّلة لهذا المورد</p>
              ) : (
                <>
                  <ul className="flex flex-col gap-1.5">
                    {s.statement.map((row, i) => {
                      const r = row;
                      return (
                        <li key={i} className="flex items-center justify-between rounded-lg bg-olive-50 px-3 py-1.5 text-sm dark:bg-olive-900/30">
                          <span className="text-olive-600 dark:text-olive-300">
                            {r.invoice_no || 'شراء'}
                            <br />
                            <span className="text-[10px] text-olive-400">{new Date(r.created_at).toLocaleDateString('ar-EG')}</span>
                          </span>
                          <span className="font-bold text-olive-700 dark:text-olive-200">{formatMoney(r.amount)}</span>
                          <span className="text-xs text-green-600">
                            تم دفع: {formatMoney(r.paid)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-3 flex items-center justify-between border-t border-olive-200 pt-2 dark:border-olive-800">
                    <span className="font-bold text-olive-700 dark:text-olive-200">إجمالي المشتريات</span>
                    <span className="font-extrabold text-olive-700 dark:text-olive-200">{formatMoney(totalIn)}</span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {supplierList.length === 0 && (
        <p className="py-8 text-center text-sm text-olive-400">لا توجد موردون — أضف مورداً عبر الشراء أو SQL</p>
      )}
    </div>
  );
}
