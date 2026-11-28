import { requireRole } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { AppNotification } from '@/lib/types';
import { MarkAllReadButton } from './MarkAllReadButton';

export const dynamic = 'force-dynamic';

const KIND_META: Record<string, { label: string; className: string; emoji: string }> = {
  invoice: {
    label: 'فاتورة',
    className: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
    emoji: '🧾',
  },
  collection: {
    label: 'تحصيل',
    className: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
    emoji: '💰',
  },
  supply: {
    label: 'توريد',
    className: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    emoji: '📦',
  },
  order: {
    label: 'طلب',
    className: 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200',
    emoji: '📝',
  },
};

/** مركز إشعارات المالك: فواتير، تحصيل، توريد، طلبات */
export default async function NotificationsPage() {
  await requireRole(['owner']);

  const { data } = await supabaseServer
    .from('notifications')
    .select('id, kind, title, body, amount, ref_table, ref_id, read_at, created_at')
    .order('created_at', { ascending: false })
    .limit(150);

  const rows = (data ?? []) as unknown as AppNotification[];
  const unread = rows.filter((row) => !row.read_at).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الإشعارات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            تنبيهات المالك فقط — كل فاتورة بيع، تحصيل، توريد، أو طلب جديد
            {unread > 0 ? ` — ${unread} غير مقروء` : ''}
          </p>
        </div>
        <MarkAllReadButton disabled={unread === 0} />
      </div>

      {rows.length === 0 ? (
        <div className="card p-8 text-center text-sm text-olive-400">لا توجد إشعارات بعد</div>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            const meta = KIND_META[row.kind] ?? { label: row.kind, className: 'badge', emoji: '🔔' };
            return (
              <li
                key={row.id}
                className={`card flex items-start gap-3 p-4 ${row.read_at ? 'opacity-70' : 'border-olive-300 dark:border-olive-700'}`}
              >
                <span className="text-xl leading-none">{meta.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`badge ${meta.className}`}>{meta.label}</span>
                    <span className="text-sm font-bold text-olive-800 dark:text-olive-50">{row.title}</span>
                    {!row.read_at && <span className="h-2 w-2 rounded-full bg-red-500" aria-label="غير مقروء" />}
                  </div>
                  {row.body && <p className="mt-1 text-xs text-olive-600 dark:text-olive-300">{row.body}</p>}
                  <p className="mt-1 text-xs text-olive-400">{formatDateTime(row.created_at)}</p>
                </div>
                {row.amount != null && (
                  <span className="shrink-0 text-sm font-extrabold text-olive-700 dark:text-olive-200">
                    {formatMoney(row.amount)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
