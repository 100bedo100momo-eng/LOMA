import { requireRole } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { PrintDoctor } from './PrintDoctor';
import '../labels.css';
import './doctor.css';

export const metadata = { title: 'طبيب الطباعة — لوما' };
export const dynamic = 'force-dynamic';

/** تشخيص الطباعة — مالك وأمين مخزن فقط، ونفس حارس الاستوديو على السيرفر */
export default async function PrintDoctorPage() {
  await requireRole(['owner', 'storekeeper']);
  const settings = await getSettings();
  return <PrintDoctor initialSettings={settings.print} />;
}
