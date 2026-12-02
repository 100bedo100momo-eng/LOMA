import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { SuppliersPanel } from '@/components/SuppliersPanel';
import type { PurchaseUnit } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** الموردون — المالك فقط: إضافة موردين وسحب عدة أصناف/وحدات في عملية واحدة (0015) */
export default async function SuppliersPage() {
  await requirePermission('suppliers');

  const [suppliersRes, productsRes, unitsRes] = await Promise.all([
    supabaseServer
      .from('suppliers')
      .select('id, name, phone, address, notes, archived')
      .is('deleted_at', null)
      .order('name'),
    supabaseServer
      .from('products')
      .select('id, name, unit')
      .is('deleted_at', null)
      .eq('archived', false)
      .order('name'),
    supabaseServer.from('purchase_units').select('id, name, ratio').order('ratio'),
  ]);

  const supplierList = (suppliersRes.data ?? []) as {
    id: string;
    name: string;
    phone: string | null;
    address: string | null;
    notes: string | null;
    archived: boolean;
  }[];

  const statements = await Promise.all(
    supplierList.map(async (s) => {
      const { data } = await supabaseServer.rpc('rpc_supplier_statement', { p_supplier_id: s.id });
      return (data ?? []) as { invoice_no: string | null; amount: number; paid: number; created_at: string }[];
    })
  );

  const supplierItems = await Promise.all(
    supplierList.map(async (s) => {
      const { data } = await supabaseServer.rpc('rpc_supplier_items', { p_supplier_id: s.id });
      return { id: s.id, items: (data ?? []) as unknown as {
        product_id: string;
        product_name: string;
        unit: string;
        purchase_unit: string | null;
        last_cost: number | null;
        stock: number | null;
        avg_cost: number | null;
      }[] };
    })
  );

  const itemsMap: Record<string, (typeof supplierItems)[number]['items']> = {};
  for (const row of supplierItems) itemsMap[row.id] = row.items;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الموردون</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          كشف حساب لكل مورد · سحب عدة منتجات/وحدات في نفس العملية مع تتبع كل وحدة وسعرها ورصيدها
        </p>
      </div>

      <SuppliersPanel
        suppliers={supplierList.map((s, i) => ({
          id: s.id,
          name: s.name,
          phone: s.phone,
          address: s.address,
          notes: s.notes,
          statement: statements[i],
        }))}
        products={(productsRes.data ?? []) as { id: string; name: string; unit: string }[]}
        units={(unitsRes.data ?? []) as PurchaseUnit[]}
        supplierItems={itemsMap}
      />
    </div>
  );
}
