import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { ReturnsPanel } from '@/components/ReturnsPanel';
import type { PosProduct, ReturnRow } from '@/lib/types';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'المرتجعات — لوما' };

export default async function ReturnsPage() {
  const profile = await requirePermission('returns');

  const [returnsRes, productsRes] = await Promise.all([
    supabaseServer.rpc('rpc_returns_list', { p_limit: 100 }),
    supabaseServer.rpc('rpc_pos_products'),
  ]);

  const returns = (returnsRes.data ?? []) as ReturnRow[];
  const products = (productsRes.data ?? []) as PosProduct[];

  return (
    <ReturnsPanel
      initialReturns={returns}
      products={products}
      canRegister={profile.role === 'owner' || profile.role === 'seller'}
    />
  );
}
