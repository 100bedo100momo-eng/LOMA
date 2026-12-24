import { requireRole } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { LabelStudio, type LabelProduct } from '@/components/LabelStudio';
import './studio.css';

export const metadata = { title: 'استوديو الليبلات — لوما' };
export const dynamic = 'force-dynamic';

/**
 * شاشة الليبلات: المالك وأمين المخزن.
 * القراءة عبر service_role بعد فحص الدور — سياسة products للمالك فقط،
 * وأمين المخزن يحتاج بيانات الأصناف للطباعة دون أي صلاحية تعديل.
 */
export default async function QRStudioPage() {
  const profile = await requireRole(['owner', 'storekeeper']);
  const settings = await getSettings();

  // قراءة واحدة لكل الأصناف مع بيانات الليبل (بدون استعلام لكل منتج)
  const { data } = await supabaseAdmin
    .from('products')
    .select('id, name, unit, description, barcode, label_ingredients, label_pack_type, label_weight')
    .is('deleted_at', null)
    .order('name');

  return (
    <LabelStudio
      products={((data ?? []) as unknown as LabelProduct[])}
      initialSettings={settings.print}
      canSaveProduct={profile.role === 'owner'}
    />
  );
}
