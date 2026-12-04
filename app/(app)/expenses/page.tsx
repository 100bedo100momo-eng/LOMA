import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { shiftLabel } from '@/lib/shifts';
import { startOfStoreMonthKey, storeDateKey } from '@/lib/format';
import { ExpensesPanel, type ExpenseRowView } from '@/components/ExpensesPanel';
import type { ExpenseCategoryRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** صفحة المصروفات — تصنيفات مرتبطة بشجرة الحسابات (0015) */
export default async function ExpensesPage() {
  const profile = await requirePermission('expenses');
  const isOwner = profile.role === 'owner';

  const monthKey = startOfStoreMonthKey();

  const [expensesRes, categoriesRes, accountsRes, sellersRes, shiftsRes] = await Promise.all([
    supabaseServer
      .from('expenses')
      .select('id, amount, category, category_id, note, seller_id, shift_id, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(200),
    supabaseServer.rpc('rpc_expense_categories'),
    supabaseServer.from('accounts').select('code, name, kind').eq('kind', 'expense').order('code'),
    supabaseServer.from('profiles').select('id, full_name'),
    supabaseServer.from('shifts').select('id, seller_id, opened_at'),
  ]);

  const categories = ((categoriesRes.data ?? []) as ExpenseCategoryRow[]).filter((c) => c.active);
  const accounts = (accountsRes.data ?? []) as { code: string; name: string; kind: string }[];
  const sellers = (sellersRes.data ?? []) as { id: string; full_name: string | null }[];
  const shiftRows = (shiftsRes.data ?? []) as { id: string; seller_id: string; opened_at: string }[];

  const sellerName = (id: string) => sellers.find((s) => s.id === id)?.full_name || '—';

  const shiftText = (shiftId: string | null) => {
    if (!shiftId) return 'بدون وردية';
    const row = shiftRows.find((s) => s.id === shiftId);
    if (!row) return 'وردية محذوفة';
    return shiftLabel(row.opened_at, sellerName(row.seller_id));
  };

  const rows: ExpenseRowView[] = ((expensesRes.data ?? []) as {
    id: string;
    amount: number;
    category: string | null;
    category_id: string | null;
    note: string | null;
    seller_id: string;
    shift_id: string | null;
    created_at: string;
  }[]).map((e) => ({
    id: e.id,
    amount: Number(e.amount ?? 0),
    category: e.category ?? 'بدون تصنيف',
    category_id: e.category_id,
    note: e.note,
    seller_name: sellerName(e.seller_id),
    shift_label: shiftText(e.shift_id),
    created_at: e.created_at,
  }));

  const monthTotal = rows
    .filter((r) => storeDateKey(r.created_at) >= monthKey)
    .reduce((sum, r) => sum + r.amount, 0);

  const accountOptions = accounts.length
    ? accounts.map((a) => ({ code: a.code, name: a.name }))
    : [{ code: '5400', name: 'مصاريف تشغيلية أخرى' }];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المصروفات</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          تصنيفات (أصول · ثابتة · متغيرة · موردين · منتجات · خامات) مرتبطة بشجرة الحسابات والتقارير
        </p>
      </div>

      <ExpensesPanel
        expenses={rows}
        categories={categories}
        accountOptions={accountOptions}
        isOwner={isOwner}
        monthTotal={monthTotal}
        currentUserId={profile.id}
      />
    </div>
  );
}
