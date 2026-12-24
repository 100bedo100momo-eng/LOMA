import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { supabaseServer } from '@/lib/supabase/server';
import { SettingsForm } from '@/components/SettingsForm';
import { formatDateTime, formatMoney, todayEgypt } from '@/lib/format';
import { orientationLabel } from '@/lib/label';

export const metadata = { title: 'الإعدادات — لوما' };
export const dynamic = 'force-dynamic';

const ROLE_LABEL: Record<string, string> = {
  owner: 'المالك',
  seller: 'بائع / كاشير',
  storekeeper: 'أمين مخزن',
};

const ACTION_LABEL: Record<string, string> = {
  sale_create: 'أصدر فاتورة',
  sale_delete: 'حذف فاتورة',
  return_create: 'مرتجع',
  purchase_create: 'توريد',
  collection_create: 'تحصيل',
  collection_delete: 'حذف تحصيل',
  order_create: 'طلب جديد',
  order_status: 'تحديث طلب',
  product_create: 'منتج جديد',
  product_update: 'تعديل منتج',
  product_archive: 'أرشفة منتج',
  settings_update: 'تعديل الإعدادات',
  print_settings_update: 'تعديل إعدادات الطباعة',
  shift_open: 'فتح وردية',
  shift_close: 'إغلاق وردية',
  customer_create: 'عميل جديد',
  customer_payment: 'سداد عميل',
  user_create: 'مستخدم جديد',
  password_change: 'تغيير كلمة مرور',
  stock_adjust: 'تعديل مخزون',
};

const ONLINE_WINDOW_MS = 3 * 60 * 1000;

/** إعدادات المالك: الصلاحيات + الخصائص + الحضور والنشاط */
export default async function SettingsPage() {
  await requireRole(['owner']);
  const settings = await getSettings();

  const dayStart = `${todayEgypt()}T00:00:00+02:00`;

  const [{ data: users }, { data: logs }, { data: salesToday }] = await Promise.all([
    supabaseServer
      .from('profiles')
      .select('id, full_name, role, login_no, active, last_seen_at, last_seen_path')
      .eq('hidden', false)
      .order('role'),
    supabaseServer
      .from('audit_logs')
      .select('actor_id, actor_name, action, entity, created_at')
      .gte('created_at', dayStart)
      .order('created_at', { ascending: false })
      .limit(400),
    supabaseServer
      .from('sales')
      .select('seller_id, total')
      .is('deleted_at', null)
      .eq('type', 'sale')
      .gte('created_at', dayStart),
  ]);

  const now = Date.now();

  const rows = (users ?? []).map((u) => {
    const rec = u as {
      id: string;
      full_name: string | null;
      role: string;
      login_no: string | null;
      active: boolean;
      last_seen_at: string | null;
      last_seen_path: string | null;
    };
    const lastSeen = rec.last_seen_at ? new Date(rec.last_seen_at).getTime() : 0;
    const online = lastSeen > 0 && now - lastSeen < ONLINE_WINDOW_MS;
    const userLogs = (logs ?? []).filter((l) => (l as { actor_id: string }).actor_id === rec.id);
    const userSales = (salesToday ?? []).filter((s) => (s as { seller_id: string }).seller_id === rec.id);
    return {
      ...rec,
      online,
      actionsToday: userLogs.length,
      lastAction: userLogs[0]
        ? {
            label: ACTION_LABEL[(userLogs[0] as { action: string }).action] || (userLogs[0] as { action: string }).action,
            at: (userLogs[0] as { created_at: string }).created_at,
          }
        : null,
      salesCount: userSales.length,
      salesTotal: userSales.reduce((sum, s) => sum + Number((s as { total: number }).total ?? 0), 0),
    };
  });

  const onlineCount = rows.filter((r) => r.online).length;
  const recentLogs = (logs ?? []).slice(0, 12) as {
    actor_name: string | null;
    action: string;
    created_at: string;
  }[];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الإعدادات والصلاحيات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            تحكم كامل في صلاحيات البائع وأمين المخزن، وخصائص النظام، ومتابعة الحضور والنشاط
          </p>
        </div>
        <Link href="/users" className="btn-ghost border border-olive-200 !py-2 text-xs dark:border-olive-800">
          إدارة المستخدمين ←
        </Link>
      </div>

      {/* إعدادات الطباعة */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">
            🖨️ إعدادات الطباعة والليبلات
          </h2>
          <p className="mt-1 text-[11px] text-olive-500 dark:text-olive-400">
            المقاس الافتراضي{' '}
            <strong className="text-olive-700 dark:text-olive-200">
              {settings.print.sizes.find((s) => s.id === settings.print.defaultSizeId)?.name ??
                settings.print.sizes[0]?.name ??
                '80×60 مم'}
            </strong>{' '}
            · {orientationLabel(settings.print.orientation)} · {settings.print.sizes.length} مقاس محفوظ.
            الطابعة: <strong className="text-olive-700 dark:text-olive-200">
              {settings.print.printer.printerName || 'غير محددة'}
            </strong>{' '}
            · {settings.print.printer.dpi} DPI · {settings.print.printer.commandLanguage.toUpperCase()}.
          </p>
          <p className="mt-1 text-[11px] text-olive-500 dark:text-olive-400">
            الطباعة الافتراضية Raster عبر تعريف Windows. لو الورق لا يخرج، ابدأ من «طبيب الطباعة» ثم
            سلّم الاختبار T0→T5.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/labels/print-doctor"
            className="btn-ghost border border-olive-200 !py-2 text-xs dark:border-olive-800"
          >
            🩺 طبيب الطباعة ←
          </Link>
          <Link
            href="/qr-studio?tab=settings"
            className="btn-ghost border border-olive-200 !py-2 text-xs dark:border-olive-800"
          >
            فتح إعدادات الطباعة ←
          </Link>
        </div>
      </div>

      {/* الحضور */}
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">
            🟢 الحضور والنشاط
            <span className="mr-2 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700 dark:bg-green-900/40 dark:text-green-300">
              {onlineCount} متصل الآن
            </span>
          </h2>
          <p className="text-[11px] text-olive-500 dark:text-olive-400">
            {settings.features.presence
              ? 'يُحدَّث تلقائياً — المتصل = نشاط خلال آخر ٣ دقائق'
              : 'تتبع الحضور متوقف من خصائص النظام'}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                <th className="py-2 pr-3 text-right font-semibold">المستخدم</th>
                <th className="py-2 pr-3 text-right font-semibold">الدور</th>
                <th className="py-2 pr-3 text-right font-semibold">الحالة</th>
                <th className="py-2 pr-3 text-right font-semibold">آخر صفحة</th>
                <th className="py-2 pr-3 text-right font-semibold">نشاط اليوم</th>
                <th className="py-2 text-right font-semibold">مبيعات اليوم</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className="border-b border-olive-100 dark:border-olive-900/50">
                  <td className="py-2 pr-3">
                    <span className="font-semibold text-olive-800 dark:text-olive-100">
                      {u.full_name || 'بدون اسم'}
                    </span>
                    {u.login_no && (
                      <span className="mr-1 text-[11px] text-olive-400">#{u.login_no}</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{ROLE_LABEL[u.role] || u.role}</td>
                  <td className="py-2 pr-3">
                    {u.online ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-700 dark:bg-green-900/40 dark:text-green-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-600" /> متصل الآن
                      </span>
                    ) : (
                      <span className="text-[11px] text-olive-500 dark:text-olive-400">
                        {u.last_seen_at ? `آخر ظهور ${formatDateTime(u.last_seen_at)}` : 'لم يسجّل دخول'}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-[11px] text-olive-500 dark:text-olive-400" dir="ltr">
                    {u.last_seen_path || '—'}
                  </td>
                  <td className="py-2 pr-3">
                    <span className="font-semibold text-olive-800 dark:text-olive-100">{u.actionsToday}</span>
                    {u.lastAction && (
                      <span className="mr-1 text-[11px] text-olive-500 dark:text-olive-400">
                        آخرها: {u.lastAction.label}
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    <span className="font-semibold text-green-600">{u.salesCount}</span>
                    {u.salesTotal > 0 && (
                      <span className="mr-1 text-[11px] text-olive-500">{formatMoney(u.salesTotal)}</span>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-sm text-olive-400">
                    لا يوجد مستخدمون
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {recentLogs.length > 0 && (
          <div className="mt-3 rounded-xl bg-olive-50 p-3 dark:bg-olive-900/30">
            <p className="mb-1 text-[11px] font-bold text-olive-700 dark:text-olive-200">آخر العمليات اليوم</p>
            <ul className="flex flex-col gap-1 text-[11px] text-olive-600 dark:text-olive-300">
              {recentLogs.map((log, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">{log.actor_name || 'مستخدم'}</span> —{' '}
                    {ACTION_LABEL[log.action] || log.action}
                  </span>
                  <span className="text-olive-400">{formatDateTime(log.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* الصلاحيات والخصائص */}
      <SettingsForm initialPermissions={settings.permissions} initialFeatures={settings.features} />
    </div>
  );
}
