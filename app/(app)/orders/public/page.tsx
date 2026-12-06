import { requirePermission } from '@/lib/auth';
import { PublicOrdersPanel } from '@/components/PublicOrdersPanel';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'الطلبات الخارجية — لوما' };

/**
 * الطلبات الخارجية — متابعة الطلبات الواردة من السايت العام + إدارة الكتالوج
 * والإعدادات للمالك (0027). الصلاحية من إعدادات المالك (نفس صلاحية «الطلبيات»).
 */
export default async function PublicOrdersPage() {
  const profile = await requirePermission('orders');
  return <PublicOrdersPanel isOwner={profile.role === 'owner'} />;
}
