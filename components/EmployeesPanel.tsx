'use client';

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui';
import { supabase } from '@/lib/supabase/client';
import { attendanceMarkAction, attendancePunchAction, saveEmployeeAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { AttendanceClock } from '@/components/AttendanceClock';
import { formatDate, formatHours, formatMoney, formatTime, formatWeekday } from '@/lib/format';
import type { AttendanceLogRow, AttendanceSummaryRow, Employee, PayrollRow } from '@/lib/types';

type Tab = 'team' | 'attendance' | 'payroll';
type RangeKey = 'week' | 'month' | 'custom';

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

const STATUS_CLASS: Record<string, string> = {
  present: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  absent: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  leave: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  late: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
};

function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}

function rangeFor(key: RangeKey, from: string, to: string) {
  const now = new Date();
  if (key === 'week') {
    const day = now.getDay(); // 0 = الأحد
    const diffToSaturday = (day + 1) % 7; // بداية الأسبوع السبت
    const start = new Date(now);
    start.setDate(now.getDate() - diffToSaturday);
    return { from: iso(start), to: iso(now) };
  }
  if (key === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: iso(start), to: iso(now) };
  }
  return { from, to };
}

export function EmployeesPanel({
  initialEmployees,
  isOwner,
  userId,
}: {
  initialEmployees: Employee[];
  isOwner: boolean;
  userId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<Tab>('team');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [rangeKey, setRangeKey] = useState<RangeKey>('month');
  const [from, setFrom] = useState(iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [to, setTo] = useState(iso(new Date()));

  const [summary, setSummary] = useState<AttendanceSummaryRow[]>([]);
  const [payroll, setPayroll] = useState<PayrollRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState<AttendanceLogRow[]>([]);
  const [logEmployee, setLogEmployee] = useState('');
  /** يتحرك كل ٣٠ ثانية حتى تظهر الساعات الجارية والتوقيت على الأزرار */
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    job_title: 'عامل',
    phone: '',
    national_id: '',
    address: '',
    birth_date: '',
    hire_date: iso(new Date()),
    salary_type: 'monthly',
    salary_amount: '',
    work_hours_per_day: '8',
    notes: '',
    active: true,
  });

  const employees = initialEmployees;
  const range = useMemo(() => rangeFor(rangeKey, from, to), [rangeKey, from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [sumRes, payRes, logRes] = await Promise.all([
      supabase.rpc('rpc_attendance_summary', { p_from: range.from, p_to: range.to }),
      isOwner ? supabase.rpc('rpc_payroll', { p_from: range.from, p_to: range.to }) : Promise.resolve({ data: [], error: null }),
      supabase.rpc('rpc_attendance_log', {
        p_from: range.from,
        p_to: range.to,
        p_employee_id: isOwner && logEmployee ? logEmployee : null,
      }),
    ]);
    if (sumRes.error) setError(sumRes.error.message);
    setSummary((sumRes.data ?? []) as AttendanceSummaryRow[]);
    setPayroll(((payRes as { data: PayrollRow[] | null }).data ?? []) as PayrollRow[]);
    if (logRes.error) setError(logRes.error.message);
    setLog(((logRes.data ?? []) as AttendanceLogRow[]));
    setLoading(false);
  }, [range.from, range.to, isOwner, logEmployee]);

  useEffect(() => {
    if (tab === 'team') return;
    load();
  }, [tab, load]);

  function openNew() {
    setEditing(null);
    setForm({
      full_name: '',
      job_title: 'عامل',
      phone: '',
      national_id: '',
      address: '',
      birth_date: '',
      hire_date: iso(new Date()),
      salary_type: 'monthly',
      salary_amount: '',
      work_hours_per_day: '8',
      notes: '',
      active: true,
    });
    setError('');
    setFormOpen(true);
  }

  function openEdit(emp: Employee) {
    setEditing(emp);
    setForm({
      full_name: emp.full_name,
      job_title: emp.job_title ?? 'عامل',
      phone: emp.phone ?? '',
      national_id: emp.national_id ?? '',
      address: emp.address ?? '',
      birth_date: emp.birth_date ?? '',
      hire_date: emp.hire_date ?? iso(new Date()),
      salary_type: emp.salary_type,
      salary_amount: String(emp.salary_amount ?? ''),
      work_hours_per_day: String(emp.work_hours_per_day ?? 8),
      notes: emp.notes ?? '',
      active: emp.active,
    });
    setError('');
    setFormOpen(true);
  }

  function save() {
    setError('');
    startTransition(async () => {
      try {
        await saveEmployeeAction({
          id: editing?.id,
          full_name: form.full_name,
          job_title: form.job_title,
          phone: form.phone,
          national_id: form.national_id,
          address: form.address,
          birth_date: form.birth_date || undefined,
          hire_date: form.hire_date || undefined,
          salary_type: form.salary_type,
          salary_amount: form.salary_amount || 0,
          work_hours_per_day: form.work_hours_per_day || 8,
          notes: form.notes,
          active: form.active,
        });
        setFormOpen(false);
        setNotice(editing ? 'تم تحديث بيانات الموظف' : 'تمت إضافة الموظف');
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل حفظ بيانات الموظف');
      }
    });
  }

  function punch(emp: Employee, action: 'in' | 'out') {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        const row = (await attendancePunchAction({ employee_id: emp.id, action })) as
          | { check_in?: string | null; check_out?: string | null }
          | null;
        const stamp = action === 'in' ? row?.check_in : row?.check_out;
        setNotice(
          action === 'in'
            ? `تم تسجيل حضور ${emp.full_name} — ${formatTime(stamp ?? new Date())}`
            : `تم تسجيل انصراف ${emp.full_name} — ${formatTime(stamp ?? new Date())}`
        );
        router.refresh();
        if (tab !== 'team') load();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل الحضور');
      }
    });
  }

  function mark(emp: Employee, status: 'present' | 'absent' | 'leave') {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        await attendanceMarkAction({
          employee_id: emp.id,
          work_date: iso(new Date()),
          status,
        });
        setNotice(
          `تم تسجيل «${STATUS_LABEL[status]}» لـ${emp.full_name} — ${formatDate(new Date())} · ${formatTime(
            new Date()
          )}`
        );
        router.refresh();
        if (tab !== 'team') load();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل الحالة');
      }
    });
  }

  const payrollTotals = payroll.reduce(
    (acc, row) => ({
      gross: acc.gross + Number(row.gross || 0),
      deduction: acc.deduction + Number(row.deduction || 0),
      net: acc.net + Number(row.net || 0),
    }),
    { gross: 0, deduction: 0, net: 0 }
  );

  const myEmployee = employees.find((e) => e.profile_id === userId);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الموظفون والحضور</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            ملفات العاملين · الحضور والغياب · حساب الساعات والرواتب
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AttendanceClock />
          {!isOwner && myEmployee && (
            <button
              type="button"
              className="btn-primary !py-2 text-xs"
              onClick={() => punch(myEmployee, myEmployee.today_check_in && !myEmployee.today_check_out ? 'out' : 'in')}
              disabled={pending}
            >
              {myEmployee.today_check_in && !myEmployee.today_check_out
                ? `تسجيل انصرافي — ${formatTime(new Date(now))}`
                : `تسجيل حضوري — ${formatTime(new Date(now))}`}
            </button>
          )}
          {isOwner && (
            <button type="button" className="btn-primary" onClick={openNew}>
              + موظف جديد
            </button>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</div>}
      {notice && <div className="rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-700 dark:bg-green-900/30 dark:text-green-300">{notice}</div>}

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['team', 'الموظفون'],
            ['attendance', 'الحضور والغياب'],
            ['payroll', 'الرواتب'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${
              tab === id
                ? 'bg-olive-600 text-white'
                : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'team' && (
        <>
          {employees.length === 0 ? (
            <div className="card p-8 text-center text-sm text-olive-400">
              مفيش موظفين مسجّلين — ابدأ بـ«+ موظف جديد»
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {employees.map((emp) => {
                const status = emp.today_status;
                const open = emp.today_check_in && !emp.today_check_out;
                return (
                  <div key={emp.id} className="card flex flex-col gap-2 p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-olive-100 text-sm font-extrabold text-olive-700 dark:bg-olive-900/50 dark:text-olive-200">
                        {emp.full_name.slice(0, 1)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-extrabold text-olive-800 dark:text-olive-50">
                          {emp.full_name}
                        </p>
                        <p className="text-[11px] text-olive-500 dark:text-olive-400">
                          {emp.job_title}
                          {emp.phone ? ` · ${emp.phone}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                          status ? STATUS_CLASS[status] : 'bg-olive-100 text-olive-500 dark:bg-olive-900/40 dark:text-olive-300'
                        }`}
                      >
                        {status ? STATUS_LABEL[status] : 'لم يُسجّل'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-olive-50 px-2 py-1.5 text-center text-[11px] dark:bg-olive-900/30">
                      <div>
                        <p className="text-[10px] text-olive-400">دخول</p>
                        <p className="font-bold tabular-nums text-olive-700 dark:text-olive-200">
                          {formatTime(emp.today_check_in)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-olive-400">خروج</p>
                        <p className="font-bold tabular-nums text-olive-700 dark:text-olive-200">
                          {formatTime(emp.today_check_out)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-olive-400">المدة</p>
                        <p className={`font-bold tabular-nums ${open ? 'text-emerald-600 dark:text-emerald-400' : 'text-olive-700 dark:text-olive-200'}`}>
                          {formatHours(
                            emp.today_check_in
                              ? ((emp.today_check_out ? new Date(emp.today_check_out).getTime() : now) -
                                  new Date(emp.today_check_in).getTime()) /
                                  3600000
                              : null
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-lg bg-olive-50 px-2 py-1.5 text-[11px] text-olive-600 dark:bg-olive-900/30 dark:text-olive-300">
                      <span>{SALARY_LABEL[emp.salary_type]} · {formatMoney(emp.salary_amount)}</span>
                      <span>{emp.work_hours_per_day} ساعة/يوم</span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {isOwner || emp.profile_id === userId ? (
                        <>
                          <button
                            type="button"
                            className="rounded-lg bg-green-600 px-2 py-1.5 text-[11px] font-bold text-white disabled:opacity-40"
                            onClick={() => punch(emp, 'in')}
                            disabled={pending || Boolean(emp.today_check_in)}
                            title={`يسجّل الحضور بتوقيت ${formatTime(new Date(now))}`}
                          >
                            حضور {formatTime(new Date(now))}
                          </button>
                          <button
                            type="button"
                            className="rounded-lg bg-amber-600 px-2 py-1.5 text-[11px] font-bold text-white disabled:opacity-40"
                            onClick={() => punch(emp, 'out')}
                            disabled={pending || !open}
                            title={`يسجّل الانصراف بتوقيت ${formatTime(new Date(now))}`}
                          >
                            انصراف {formatTime(new Date(now))}
                          </button>
                        </>
                      ) : null}
                      {isOwner && (
                        <>
                          <button
                            type="button"
                            className="rounded-lg bg-red-100 px-2 py-1 text-[11px] font-bold text-red-700 dark:bg-red-900/40 dark:text-red-300"
                            onClick={() => mark(emp, 'absent')}
                            disabled={pending}
                            title={`يسجّل غياب اليوم ${formatDate(new Date())} — ${formatTime(new Date(now))}`}
                          >
                            غياب
                          </button>
                          <button
                            type="button"
                            className="rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                            onClick={() => mark(emp, 'leave')}
                            disabled={pending}
                            title={`يسجّل أجازة اليوم ${formatDate(new Date())} — ${formatTime(new Date(now))}`}
                          >
                            أجازة
                          </button>
                        </>
                      )}
                      <Link
                        href={`/employees/${emp.id}`}
                        className="rounded-lg bg-olive-100 px-2 py-1 text-[11px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
                      >
                        الملف
                      </Link>
                      {isOwner && (
                        <button
                          type="button"
                          className="rounded-lg bg-olive-200/70 px-2 py-1 text-[11px] font-bold text-olive-700 dark:bg-olive-800/60 dark:text-olive-200"
                          onClick={() => openEdit(emp)}
                        >
                          تعديل
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab !== 'team' && (
        <>
          <div className="card flex flex-wrap items-end gap-2 p-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['week', 'هذا الأسبوع'],
                  ['month', 'هذا الشهر'],
                  ['custom', 'فترة مخصصة'],
                ] as [RangeKey, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRangeKey(id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    rangeKey === id
                      ? 'bg-olive-600 text-white'
                      : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {rangeKey === 'custom' && (
              <div className="flex items-end gap-2">
                <div>
                  <label className="label mb-1 text-[10px]">من</label>
                  <input type="date" className="input !py-1.5 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div>
                  <label className="label mb-1 text-[10px]">إلى</label>
                  <input type="date" className="input !py-1.5 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <button type="button" className="btn-secondary !py-2 text-xs" onClick={load}>
                  تحديث
                </button>
              </div>
            )}
            <span className="ms-auto text-[11px] text-olive-400">
              الفترة: {range.from} → {range.to}
              {loading ? ' · جاري الحساب…' : ''}
            </span>
          </div>

          {tab === 'attendance' && (
            <>
            <div className="card overflow-x-auto p-4">
              {summary.length === 0 ? (
                <p className="py-8 text-center text-sm text-olive-400">لا توجد بيانات في هذه الفترة</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                      <th className="py-2 pr-2 text-right font-semibold">الموظف</th>
                      <th className="py-2 text-center font-semibold">أيام حضور</th>
                      <th className="py-2 text-center font-semibold">غياب</th>
                      <th className="py-2 text-center font-semibold">أجازة</th>
                      <th className="py-2 text-center font-semibold">مجموع الساعات</th>
                      <th className="py-2 text-center font-semibold">متوسط/يوم</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.map((row) => (
                      <tr key={row.employee_id} className="border-b border-olive-100 dark:border-olive-900/50">
                        <td className="py-2 pr-2">
                          <p className="font-bold text-olive-800 dark:text-olive-50">{row.full_name}</p>
                          <p className="text-[11px] text-olive-400">{row.job_title}</p>
                        </td>
                        <td className="py-2 text-center font-bold text-green-700">{row.days_present}</td>
                        <td className="py-2 text-center font-bold text-red-600">{row.days_absent}</td>
                        <td className="py-2 text-center font-bold text-amber-600">{row.days_leave}</td>
                        <td className="py-2 text-center">{Number(row.hours_total).toFixed(1)} س</td>
                        <td className="py-2 text-center text-olive-500">{Number(row.hours_avg).toFixed(1)} س</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* ===== سجل الحضور بالتوقيتات ===== */}
            <div className="card overflow-x-auto p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">سجل الحضور بالتوقيتات</h2>
                  <p className="text-[11px] text-olive-500 dark:text-olive-400">
                    دخول وخروج كل يوم والفرق بالساعات ووقت التسجيل — بتوقيت القاهرة
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {isOwner && (
                    <select
                      className="input !w-auto !py-1.5 text-xs"
                      value={logEmployee}
                      onChange={(e) => setLogEmployee(e.target.value)}
                      aria-label="تصفية بالموظف"
                    >
                      <option value="">كل الموظفين</option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                  <AttendanceClock label="الآن" className="!py-1" />
                </div>
              </div>

              {log.length === 0 ? (
                <p className="py-8 text-center text-sm text-olive-400">لا توجد حركات حضور في هذه الفترة</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                      <th className="py-2 pr-2 text-right font-semibold">التاريخ</th>
                      {isOwner && <th className="py-2 text-right font-semibold">الموظف</th>}
                      <th className="py-2 text-center font-semibold">دخول</th>
                      <th className="py-2 text-center font-semibold">خروج</th>
                      <th className="py-2 text-center font-semibold">الساعات</th>
                      <th className="py-2 text-center font-semibold">الحالة</th>
                      <th className="py-2 text-center font-semibold">وقت التسجيل</th>
                      <th className="py-2 text-right font-semibold">ملاحظة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {log.map((row) => (
                      <tr
                        key={`${row.employee_id}-${row.work_date}`}
                        className="border-b border-olive-100 text-xs dark:border-olive-900/50"
                      >
                        <td className="py-2 pr-2 whitespace-nowrap">
                          <p className="font-bold text-olive-800 dark:text-olive-50">{formatDate(row.work_date)}</p>
                          <p className="text-[10px] text-olive-400">{formatWeekday(row.work_date)}</p>
                        </td>
                        {isOwner && (
                          <td className="py-2 pr-2">
                            <Link href={`/employees/${row.employee_id}`} className="font-semibold text-olive-700 hover:underline dark:text-olive-200">
                              {row.full_name}
                            </Link>
                            <p className="text-[10px] text-olive-400">{row.job_title}</p>
                          </td>
                        )}
                        <td className="py-2 text-center font-bold tabular-nums text-green-700 dark:text-green-400">
                          {formatTime(row.check_in)}
                        </td>
                        <td className="py-2 text-center font-bold tabular-nums text-amber-700 dark:text-amber-400">
                          {formatTime(row.check_out)}
                        </td>
                        <td className="py-2 text-center tabular-nums">{row.hours != null ? formatHours(row.hours) : '—'}</td>
                        <td className="py-2 text-center">
                          <span className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${STATUS_CLASS[row.status] ?? ''}`}>
                            {STATUS_LABEL[row.status] ?? row.status}
                          </span>
                        </td>
                        <td className="py-2 text-center tabular-nums text-olive-500 dark:text-olive-400">
                          {formatTime(row.marked_at)}
                        </td>
                        <td className="py-2 text-right text-[11px] text-olive-400">{row.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            </>
          )}

          {tab === 'payroll' && (
            <>
              {!isOwner ? (
                <div className="card p-8 text-center text-sm text-olive-400">
                  كشف الرواتب متاح للمالك فقط
                </div>
              ) : (
                <div className="card overflow-x-auto p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">كشف رواتب سريع</h2>
                    <button type="button" className="btn-secondary !py-1.5 text-xs no-print" onClick={() => window.print()}>
                      طباعة
                    </button>
                  </div>
                  {payroll.length === 0 ? (
                    <p className="py-8 text-center text-sm text-olive-400">لا يوجد موظفون نشطون</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                          <th className="py-2 pr-2 text-right font-semibold">الموظف</th>
                          <th className="py-2 text-center font-semibold">النوع</th>
                          <th className="py-2 text-center font-semibold">الأساسي</th>
                          <th className="py-2 text-center font-semibold">اليومية</th>
                          <th className="py-2 text-center font-semibold">حضور/أيام</th>
                          <th className="py-2 text-center font-semibold">ساعات</th>
                          <th className="py-2 text-center font-semibold">المستحق</th>
                          <th className="py-2 text-center font-semibold">خصم الغياب</th>
                          <th className="py-2 text-center font-semibold">الصافي</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payroll.map((row) => (
                          <tr key={row.employee_id} className="border-b border-olive-100 dark:border-olive-900/50">
                            <td className="py-2 pr-2">
                              <p className="font-bold text-olive-800 dark:text-olive-50">{row.full_name}</p>
                              <p className="text-[11px] text-olive-400">{row.job_title}</p>
                            </td>
                            <td className="py-2 text-center text-[11px] text-olive-500">{SALARY_LABEL[row.salary_type]}</td>
                            <td className="py-2 text-center">{formatMoney(row.salary_amount)}</td>
                            <td className="py-2 text-center text-olive-500">{formatMoney(row.daily_rate)}</td>
                            <td className="py-2 text-center">
                              {row.days_present}/{row.days_in_range}
                            </td>
                            <td className="py-2 text-center">{Number(row.hours_total).toFixed(1)}</td>
                            <td className="py-2 text-center">{formatMoney(row.gross)}</td>
                            <td className="py-2 text-center text-red-600">
                              {Number(row.deduction) > 0 ? `-${formatMoney(row.deduction)}` : '—'}
                            </td>
                            <td className="py-2 text-center font-extrabold text-olive-800 dark:text-olive-50">
                              {formatMoney(row.net)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-olive-300 text-sm font-extrabold dark:border-olive-700">
                          <td className="py-2 pr-2" colSpan={6}>
                            الإجمالي
                          </td>
                          <td className="py-2 text-center">{formatMoney(payrollTotals.gross)}</td>
                          <td className="py-2 text-center text-red-600">-{formatMoney(payrollTotals.deduction)}</td>
                          <td className="py-2 text-center">{formatMoney(payrollTotals.net)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                  <p className="mt-3 text-[11px] leading-relaxed text-olive-400">
                    الحساب: الشهري = (الراتب ÷ 30) × أيام الفترة − خصم أيام الغياب (الأجازة مدفوعة) ·
                    اليومي = اليومية × أيام الحضور · بالساعة = سعر الساعة × مجموع الساعات.
                  </p>
                </div>
              )}
            </>
          )}
        </>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `تعديل بيانات ${editing.full_name}` : 'إضافة موظف جديد'}
        size="lg"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label mb-1">اسم الموظف *</label>
            <input
              className="input"
              value={form.full_name}
              onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
              placeholder="مثال: محمد أحمد"
            />
          </div>
          <div>
            <label className="label mb-1">اسم الوظيفة</label>
            <input
              className="input"
              value={form.job_title}
              onChange={(e) => setForm((f) => ({ ...f, job_title: e.target.value }))}
              placeholder="عامل / كاشير / أمين مخزن"
            />
          </div>
          <div>
            <label className="label mb-1">رقم الموبايل</label>
            <input
              className="input"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              inputMode="tel"
            />
          </div>
          <div>
            <label className="label mb-1">الرقم القومي</label>
            <input
              className="input"
              value={form.national_id}
              onChange={(e) => setForm((f) => ({ ...f, national_id: e.target.value }))}
              inputMode="numeric"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="label mb-1">العنوان</label>
            <input
              className="input"
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            />
          </div>
          <div>
            <label className="label mb-1">تاريخ الميلاد</label>
            <input
              type="date"
              className="input"
              value={form.birth_date}
              onChange={(e) => setForm((f) => ({ ...f, birth_date: e.target.value }))}
            />
          </div>
          <div>
            <label className="label mb-1">تاريخ التعيين</label>
            <input
              type="date"
              className="input"
              value={form.hire_date}
              onChange={(e) => setForm((f) => ({ ...f, hire_date: e.target.value }))}
            />
          </div>
          <div>
            <label className="label mb-1">نوع الراتب</label>
            <select
              className="input"
              value={form.salary_type}
              onChange={(e) => setForm((f) => ({ ...f, salary_type: e.target.value }))}
            >
              <option value="monthly">شهري</option>
              <option value="daily">يومي</option>
              <option value="hourly">بالساعة</option>
            </select>
          </div>
          <div>
            <label className="label mb-1">
              {form.salary_type === 'monthly' ? 'الراتب الشهري' : form.salary_type === 'daily' ? 'اليومية' : 'سعر الساعة'}
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={form.salary_amount}
              onChange={(e) => setForm((f) => ({ ...f, salary_amount: e.target.value }))}
            />
          </div>
          <div>
            <label className="label mb-1">ساعات العمل اليومية</label>
            <input
              type="number"
              min="1"
              max="24"
              step="0.5"
              className="input"
              value={form.work_hours_per_day}
              onChange={(e) => setForm((f) => ({ ...f, work_hours_per_day: e.target.value }))}
            />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-sm font-semibold text-olive-700 dark:text-olive-200">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
              />
              موظف نشط
            </label>
          </div>
          <div className="sm:col-span-2">
            <label className="label mb-1">ملاحظات</label>
            <textarea
              className="input min-h-[70px]"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <p className="sm:col-span-2 rounded-lg bg-olive-50 p-2 text-[11px] text-olive-500 dark:bg-olive-900/30 dark:text-olive-300">
            صورة البطاقة وصورة الموظف تُرفع من «ملف الموظف» بعد الحفظ.
          </p>
          {error && <p className="sm:col-span-2 text-sm font-semibold text-red-600">{error}</p>}
          <div className="flex gap-2 sm:col-span-2">
            <button type="button" className="btn-primary flex-1" onClick={save} disabled={pending}>
              {pending ? 'جاري الحفظ…' : 'حفظ'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setFormOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
