import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { EmployeesPanel } from '@/components/EmployeesPanel';
import type { Employee } from '@/lib/types';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'الموظفون والحضور — لوما' };

export default async function EmployeesPage() {
  const profile = await requirePermission('employees');

  const { data } = await supabaseServer.rpc('rpc_employees_list');
  const employees = (data ?? []) as Employee[];

  return (
    <EmployeesPanel
      initialEmployees={employees}
      isOwner={profile.role === 'owner'}
      userId={profile.id}
    />
  );
}
