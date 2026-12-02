import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { EmployeeMediaUploader } from '@/components/EmployeeMediaUploader';
import { EmployeeAdmin } from '@/components/EmployeeAdmin';
import { formatDate, formatDateTime, formatHours, formatMoney, formatTime } from '@/lib/format';
import type {
  AttendanceSessionRow,
  AttendanceSummaryRow,
  Employee,
  EmployeeAdjustment,
  EmployeeHoursRow,
  EmployeeStatement,
  PayrollPaymentRow,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

const SALARY_LABEL: Record<string, string> = {
  monthly: 'شهري',
  daily: 'يومي',
  hourly: 'بالساعة',
};

const STATUS_LABEL: Record<string, string> = {
  present: 'حاضر',
  absent: 'غائب',
  leave: 'أجازة',
  late: 'متأخر',
};

interface AttendanceRow {
  id: string;
  work_date: string;
  check_in: string | null;
  check_out: string | null;
  status: string;
  note: string | null;
}

function hoursBetween(a: string | null, b: string | null) {
  if (!a || !b) return null;
  const diff = (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
  return Number.isFinite(diff) && diff > 0 ? diff : null;
}

export default async function EmployeeProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const profile = await requirePermission('employees');
  const isOwner = profile.role === 'owner';

  const { data: employeeRow } = await supabaseServer
    .from('employees')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!employeeRow) notFound();
  const employee = employeeRow as Employee;

  const monthFrom = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const monthTo = new Date().toISOString().slice(0, 10);

  const [
    { data: history },
    { data: summary },
    { data: statementData },
    signedId,
    signedPhoto,
    { data: hoursData },
    { data: sessionsData },
    { data: paymentsData },
    { data: adjustmentsData },
  ] = await Promise.all([
    supabaseServer
      .from('attendance')
      .select('id, work_date, check_in, check_out, status, note')
      .eq('employee_id', id)
      .order('work_date', { ascending: false })
      .limit(30),
    supabaseServer.rpc('rpc_attendance_summary', {
      p_from: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10),
      p_to: new Date().toISOString().slice(0, 10),
    }),
    supabaseServer.rpc('rpc_employee_statement', { p_employee_id: id }),
    employee.id_card_url
      ? supabaseServer.storage.from('hr').createSignedUrl(employee.id_card_url, 60 * 60)
      : Promise.resolve({ data: null }),
    employee.photo_url
      ? supabaseServer.storage.from('hr').createSignedUrl(employee.photo_url, 60 * 60)
      : Promise.resolve({ data: null }),
    supabaseServer.rpc('rpc_employee_hours', { p_employee_id: id, p_from: monthFrom, p_to: monthTo }),
    supabaseServer.rpc('rpc_attendance_sessions', { p_from: monthFrom, p_to: monthTo, p_employee_id: id }),
    supabaseServer
      .from('payroll_payments')
      .select('*')
      .eq('employee_id', id)
      .order('period_to', { ascending: false })
      .limit(12),
    supabaseServer.rpc('rpc_employee_adjustments_list', { p_employee_id: id }),
  ]);

  const rows = (summary ?? []) as AttendanceSummaryRow[];
  const mine = rows.find((row) => row.employee_id === id) ?? null;
  const attendance = (history ?? []) as AttendanceRow[];
  const statement = ((statementData as EmployeeStatement[] | null)?.[0] ?? null) as EmployeeStatement | null;
  const hoursRow = ((hoursData as EmployeeHoursRow[] | null)?.[0] ?? null) as EmployeeHoursRow | null;
  const sessions = (sessionsData ?? []) as AttendanceSessionRow[];
  const payments = ((paymentsData ?? []) as PayrollPaymentRow[]).map((p) => ({
    ...p,
    remaining: Number(p.net ?? 0) - Number(p.paid_amount ?? 0),
  }));
  const adjustments = (adjustmentsData ?? []) as EmployeeAdjustment[];
  const terminated = employee.status === 'terminated';

  const PAY_STATUS: Record<string, { label: string; cls: string }> = {
    none: { label: 'لا يوجد مرتب مستحق', cls: 'bg-olive-100 text-olive-600 dark:bg-olive-900/40 dark:text-olive-300' },
    paid: { label: 'مدفوع', cls: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' },
    unpaid: { label: 'غير مدفوع', cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300' },
    partial: { label: 'مدفوع جزئياً', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/employees" className="text-xs font-semibold text-olive-500 hover:underline">
            ← رجوع للموظفين
          </Link>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">{employee.full_name}</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            {employee.job_title} · {SALARY_LABEL[employee.salary_type] || employee.salary_type} ·{' '}
            {formatMoney(employee.salary_amount)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
              terminated
                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                : employee.active
                  ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                  : 'bg-olive-100 text-olive-500 dark:bg-olive-900/40 dark:text-olive-300'
            }`}
          >
            {terminated ? 'مفصول / مسرّح' : employee.active ? 'موظف نشط' : 'موقوف'}
          </span>
          {terminated && (
            <span className="text-[10px] font-semibold text-red-600 dark:text-red-400">
              {employee.termination_reason || 'بدون سبب مسجّل'}
              {employee.terminated_at ? ` · ${formatDate(employee.terminated_at)}` : ''}
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="card p-4">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">المعلومات الشخصية</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <Info label="اسم الوظيفة" value={employee.job_title} />
            <Info label="رقم الموبايل" value={employee.phone || '—'} />
            <Info label="الرقم القومي" value={employee.national_id || '—'} />
            <Info label="العنوان" value={employee.address || '—'} />
            <Info label="تاريخ الميلاد" value={employee.birth_date ? formatDate(employee.birth_date) : '—'} />
            <Info label="تاريخ التعيين" value={employee.hire_date ? formatDate(employee.hire_date) : '—'} />
            <Info label="ساعات العمل اليومية" value={`${employee.work_hours_per_day} ساعة`} />
            <Info
              label="نظام الساعات"
              value={employee.hours_mode === 'monthly' ? `شهري · ${employee.monthly_hours} ساعة/شهر` : 'يومي'}
            />
            <Info label="ملاحظات" value={employee.notes || '—'} />
          </dl>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-olive-200 p-3 dark:border-olive-800">
              <p className="mb-2 text-xs font-bold text-olive-600 dark:text-olive-300">صورة البطاقة</p>
              {signedId?.data?.signedUrl ? (
                <a href={signedId.data.signedUrl} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={signedId.data.signedUrl}
                    alt={`بطاقة ${employee.full_name}`}
                    className="mb-2 h-36 w-full rounded-lg border border-olive-100 object-cover dark:border-olive-900"
                  />
                </a>
              ) : (
                <p className="mb-2 rounded-lg bg-olive-50 px-3 py-6 text-center text-[11px] text-olive-400 dark:bg-olive-900/30">
                  لا توجد صورة بطاقة مرفوعة
                </p>
              )}
              {isOwner && (
                <EmployeeMediaUploader
                  employeeId={employee.id}
                  kind="id_card_url"
                  hasFile={Boolean(employee.id_card_url)}
                  label="صورة البطاقة"
                />
              )}
            </div>

            <div className="rounded-xl border border-olive-200 p-3 dark:border-olive-800">
              <p className="mb-2 text-xs font-bold text-olive-600 dark:text-olive-300">صورة الموظف</p>
              {signedPhoto?.data?.signedUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={signedPhoto.data.signedUrl}
                  alt={employee.full_name}
                  className="mb-2 h-36 w-full rounded-lg border border-olive-100 object-cover dark:border-olive-900"
                />
              ) : (
                <p className="mb-2 rounded-lg bg-olive-50 px-3 py-6 text-center text-[11px] text-olive-400 dark:bg-olive-900/30">
                  لا توجد صورة شخصية مرفوعة
                </p>
              )}
              {isOwner && (
                <EmployeeMediaUploader
                  employeeId={employee.id}
                  kind="photo_url"
                  hasFile={Boolean(employee.photo_url)}
                  label="صورة الموظف"
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {/* ===== كشف الحساب ===== */}
          <div className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">كشف الحساب</h2>
              {statement && (
                <span className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${(PAY_STATUS[statement.payroll_status] ?? PAY_STATUS.none).cls}`}>
                  {(PAY_STATUS[statement.payroll_status] ?? PAY_STATUS.none).label}
                </span>
              )}
            </div>
            {statement ? (
              <ul className="flex flex-col gap-1.5 text-sm">
                <Row label="إجمالي المستحقات (مرتبات)" value={formatMoney(statement.payroll_accrued)} />
                <Row label="المستلم فعلاً" value={formatMoney(statement.payroll_paid)} />
                <Row label="المتبقي له" value={formatMoney(statement.payroll_remaining)} />
                <Row label="مكافآت" value={formatMoney(statement.bonuses_total)} />
                <Row label="خصومات" value={formatMoney(statement.deductions_total)} />
                <li className="my-1 border-t border-olive-200 dark:border-olive-800" />
                <Row label="إجمالي السلف" value={formatMoney(statement.advances_total)} />
                <Row label="منها مسدَّد" value={formatMoney(statement.advances_settled)} />
                <Row label="سلف متبقية عليه" value={formatMoney(statement.advances_open)} />
                {statement.last_paid_at && (
                  <Row label="آخر صرف" value={formatDate(statement.last_paid_at)} />
                )}
              </ul>
            ) : (
              <p className="py-4 text-center text-xs text-olive-400">لا توجد حركات حساب بعد</p>
            )}
            <Link
              href="/accounts"
              className="mt-3 block rounded-xl bg-olive-100 px-3 py-2 text-center text-xs font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
            >
              فتح شجرة الحسابات وحسابات الموظفين →
            </Link>
          </div>

          <div className="card p-4">
            <h2 className="mb-2 text-sm font-bold text-olive-800 dark:text-olive-50">ملخص الشهر الحالي</h2>
            {mine ? (
              <ul className="flex flex-col gap-1.5 text-sm">
                <Row label="أيام حضور" value={`${mine.days_present}`} />
                <Row label="غياب" value={`${mine.days_absent}`} />
                <Row label="أجازات" value={`${mine.days_leave}`} />
                <Row label="مجموع الساعات" value={`${Number(mine.hours_total).toFixed(1)} س`} />
                <Row label="متوسط اليوم" value={`${Number(mine.hours_avg).toFixed(1)} س`} />
              </ul>
            ) : (
              <p className="py-4 text-center text-xs text-olive-400">لا توجد بيانات حضور هذا الشهر</p>
            )}
          </div>

          <div className="card p-4">
            <h2 className="mb-2 text-sm font-bold text-olive-800 dark:text-olive-50">آخر 30 يوم حضور</h2>
            {attendance.length === 0 ? (
              <p className="py-4 text-center text-xs text-olive-400">لا توجد سجلات</p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto text-xs">
                {attendance.map((row) => {
                  const hours = hoursBetween(row.check_in, row.check_out);
                  return (
                    <li
                      key={row.id}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 odd:bg-olive-50 dark:odd:bg-olive-900/30"
                    >
                      <span className="text-olive-600 dark:text-olive-300">{formatDate(row.work_date)}</span>
                      <span className="flex items-center gap-2">
                        <span className="text-[10px] font-bold tabular-nums text-olive-600 dark:text-olive-300">
                          {formatTime(row.check_in)}
                          <span className="mx-0.5 text-olive-400">→</span>
                          {formatTime(row.check_out)}
                        </span>
                        <span className="text-[10px] font-bold text-olive-500">
                          {hours != null ? formatHours(hours) : '—'}
                        </span>
                        <span
                          className={
                            row.status === 'present'
                              ? 'rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-bold text-green-700 dark:bg-green-900/40 dark:text-green-300'
                              : row.status === 'absent'
                                ? 'rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-900/40 dark:text-red-300'
                                : 'rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                          }
                        >
                          {STATUS_LABEL[row.status] || row.status}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {attendance[0]?.check_in && (
              <p className="mt-2 text-[10px] text-olive-400">
                آخر تسجيل: {formatDateTime(attendance[0].check_in)}
              </p>
            )}
          </div>
        </div>
      </div>

      {isOwner && (
        <div className="card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">لوحة التحكم الكاملة (مالك)</h2>
              <p className="text-[11px] text-olive-500 dark:text-olive-400">
                أي تعديل هنا يعيد حساب صافي المستحق وكشف الحساب وشجرة الحسابات فور الحفظ — الفترة {monthFrom} → {monthTo}
              </p>
            </div>
          </div>
          <EmployeeAdmin
            employee={employee}
            hours={hoursRow}
            sessions={sessions}
            payments={payments}
            adjustments={adjustments}
            range={{ from: monthFrom, to: monthTo }}
          />
        </div>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-olive-400">{label}</dt>
      <dd className="font-semibold text-olive-800 dark:text-olive-50">{value}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between">
      <span className="text-olive-500 dark:text-olive-400">{label}</span>
      <span className="font-bold text-olive-800 dark:text-olive-50">{value}</span>
    </li>
  );
}
