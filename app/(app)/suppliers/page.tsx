import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatMoney } from '@/lib/format';

/** صفحة الموردين — المالك فقط، مع كشف حساب لكل مورد */
export default async function SuppliersPage() {
  await requirePermission('suppliers');

  // أعمدة الجدول: name / phone / address / notes / archived (لا يوجد active أو note)
  const { data: suppliers } = await supabaseServer
    .from('suppliers')
    .select('id, name, phone, address, notes, archived')
    .is('deleted_at', null)
    .order('name');

  const supplierList = suppliers ?? [];

  // rpc_supplier_statement ترجع صفًا واحدًا بإجمالي المشتريات والمدفوع والرصيد
  interface SupplierSummary {
    total_purchases: number;
    total_paid: number;
    balance: number;
    purchase_count: number;
  }
  const statements: Array<{
    id: string;
    name: string;
    phone: string | null;
    address: string | null;
    notes: string | null;
    summary: SupplierSummary;
  }> = await Promise.all(
    supplierList.map(async (s) => {
      const { data } = await supabaseServer.rpc('rpc_supplier_statement', { p_supplier_id: s.id });
      const row = (Array.isArray(data) ? data[0] : data) as Partial<SupplierSummary> | null;
      return {
        ...s,
        summary: {
          total_purchases: Number(row?.total_purchases ?? 0),
          total_paid: Number(row?.total_paid ?? 0),
          balance: Number(row?.balance ?? 0),
          purchase_count: Number(row?.purchase_count ?? 0),
        },
      };
    })
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الموردون</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">كشف حساب وملخص المشتريات لكل مورد</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {statements.map((s) => (
          <div key={s.id} className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">{s.name}</h2>
              <span className="text-xs text-olive-400">{s.phone || '—'}</span>
            </div>
            {s.address && (
              <p className="mb-3 text-xs text-olive-500 dark:text-olive-400">{s.address}</p>
            )}

            {s.summary.purchase_count === 0 ? (
              <p className="text-sm text-olive-400">لا توجد مشتريات مسجّلة لهذا المورد</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-olive-50 p-2 dark:bg-olive-900/30">
                  <p className="text-[10px] text-olive-400">إجمالي المشتريات</p>
                  <p className="text-sm font-bold text-olive-700 dark:text-olive-200">
                    {formatMoney(s.summary.total_purchases)}
                  </p>
                </div>
                <div className="rounded-lg bg-olive-50 p-2 dark:bg-olive-900/30">
                  <p className="text-[10px] text-olive-400">المدفوع</p>
                  <p className="text-sm font-bold text-green-600">{formatMoney(s.summary.total_paid)}</p>
                </div>
                <div className="rounded-lg bg-olive-50 p-2 dark:bg-olive-900/30">
                  <p className="text-[10px] text-olive-400">المتبقي</p>
                  <p className="text-sm font-bold text-amber-600">{formatMoney(s.summary.balance)}</p>
                </div>
              </div>
            )}
            <p className="mt-3 text-xs text-olive-400">عدد فواتير الشراء: {s.summary.purchase_count}</p>
          </div>
        ))}
      </div>

      {supplierList.length === 0 && (
        <p className="py-8 text-center text-sm text-olive-400">لا توجد موردون — أضف مورداً عبر الشراء أو SQL</p>
      )}
    </div>
  );
}
