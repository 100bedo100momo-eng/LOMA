import { requireRole } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDateTime } from '@/lib/format';

/** سجل التدقيق — المالك فقط */
export default async function AuditPage() {
  await requireRole(['owner']);

  const { data: logs } = await supabaseServer
    .from('audit_logs')
    .select('id, actor_name, action, entity, entity_id, details, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

  const actions = logs ?? [];

  const actionLabel: Record<string, string> = {
    sale: 'بيع',
    return: 'مرتجع',
    purchase: 'شراء',
    batch: 'تشغيلة إنتاج',
    adjustment: 'تسوية مخزون',
    count: 'جرد',
    expense: 'مصروف',
    shift_open: 'فتح وردية',
    shift_close: 'تقفيل وردية',
    user_create: 'إنشاء مستخدم',
    role_update: 'تغيير دور',
    product_update: 'تعديل سعر/منتج',
    product_create: 'إنشاء منتج',
    product_archive: 'أرشفة منتج',
    sale_delete: 'حذف فاتورة',
    customer_payment: 'تحصيل عميل',
    audit: 'سجل تدقيق',
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">سجل التدقيق</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          سجل غير قابل للتعديل للعمليات الحسّاسة
        </p>
      </div>

      <div className="card p-5">
        {actions.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد سجلات</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الوقت</th>
                  <th className="py-2 pr-3 text-right font-semibold">المسجّل</th>
                  <th className="py-2 pr-3 text-right font-semibold">العملية</th>
                  <th className="py-2 pr-3 text-right font-semibold">الكيان</th>
                  <th className="py-2 text-right font-semibold">التفاصيل</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((log) => (
                  <tr key={log.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 whitespace-nowrap text-olive-500">{formatDateTime(log.created_at)}</td>
                    <td className="py-2 pr-3 font-semibold">{log.actor_name || '—'}</td>
                    <td className="py-2 pr-3">
                      <span className="badge bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300">
                        {actionLabel[log.action] || log.action}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{log.entity || '—'}</td>
                    <td className="py-2 text-right text-olive-500">
                      {log.details ? JSON.stringify(log.details) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
