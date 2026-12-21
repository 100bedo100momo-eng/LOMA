import { requireRole } from '@/lib/auth';
import { PrintDocument } from './PrintDocument';
import '../labels.css';
import './print.css';

export const metadata = { title: 'طباعة الليبل — لوما' };
export const dynamic = 'force-dynamic';

/**
 * صفحة طباعة مستقلة خارج (app) layout: لا AppShell، لا قائمة، لا أزرار تطبيق.
 * المستند كله صفحات ليبل فقط + شريط لا يُطبع.
 */
export default async function LabelPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string; auto?: string }>;
}) {
  await requireRole(['owner', 'storekeeper']);
  const sp = await searchParams;
  const jobId = typeof sp.job === 'string' ? sp.job.slice(0, 80) : '';
  return <PrintDocument jobId={jobId} auto={sp.auto === '1'} />;
}
