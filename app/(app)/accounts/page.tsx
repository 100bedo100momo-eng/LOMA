import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { AccountsPanel } from '@/components/AccountsPanel';
import { startOfStoreMonthKey, storeDateKey } from '@/lib/format';
import type { AccountRow, AccountsSummary, EmployeeStatement, PayrollPaymentRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'الحسابات — لوما' };

export default async function AccountsPage() {
  await requirePermission('accounts');

  // حدود الشهر بتوقيت القاهرة — السيرفر يعمل بـ UTC فنتجنب toISOString
  const from = startOfStoreMonthKey();
  const to = storeDateKey();

  const [sumRes, accRes, stRes, payRes] = await Promise.all([
    supabaseServer.rpc('rpc_accounts_summary', { p_from: from, p_to: to }),
    supabaseServer.rpc('rpc_accounts_overview', { p_from: from, p_to: to }),
    supabaseServer.rpc('rpc_employees_statements'),
    supabaseServer.rpc('rpc_payroll_payments_list', { p_from: from, p_to: to }),
  ]);

  const summary = ((sumRes.data as AccountsSummary[] | null)?.[0] ?? null) as AccountsSummary | null;
  const accounts = (accRes.data ?? []) as AccountRow[];
  const statements = (stRes.data ?? []) as EmployeeStatement[];
  const payments = (payRes.data ?? []) as PayrollPaymentRow[];

  return (
    <AccountsPanel
      initialSummary={summary}
      initialAccounts={accounts}
      initialStatements={statements}
      initialPayments={payments}
    />
  );
}
