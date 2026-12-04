'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, Notice } from '@/components/ui';
import {
  attendanceSessionDeleteAction,
  attendanceSessionSaveAction,
  markPayrollPaidAction,
  payHourlyAction,
  rehireEmployeeAction,
  saveEmployeeAction,
  setPayrollPaidAction,
  settlePayrollAction,
  terminateEmployeeAction,
  updateEmployeeAdjustmentAction,
  saveEmployeeAdjustmentAction,
} from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import {
  formatDate,
  formatDateTime,
  formatHours,
  formatMoney,
  formatTime,
  fromStoreWallClock,
  storeDateKey,
  storeWallClockParts,
} from '@/lib/format';
import type {
  AttendanceSessionRow,
  Employee,
  EmployeeAdjustment,
  EmployeeHoursRow,
  HoursMode,
  PayrollPaymentRow,
} from '@/lib/types';

const SALARY_LABEL: Record<string, string> = { monthly: 'شهري', daily: 'يومي', hourly: 'بالساعة' };

/**
 * تحويل قيمة datetime-local (ساعة الحائط بالقاهرة) إلى لحظة ISO حقيقية.
 * لا نستعمل new Date(local) لأنها تفسّرها بتوقيت المتصفح، فينزاح التسجيل
 * إن كان جهاز المستخدم على توقيت آخر.
 */
function toIso(local: string) {
  if (!local) return null;
  const d = fromStoreWallClock(local);
  return d ? d.toISOString() : null;
}

function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = storeWallClockParts(d);
  return p ? `${p.date}T${p.time}` : '';
}

/**
 * لوحة إدارة ملف الموظف (المالك):
 * تعديل كامل · تسريح/إرجاع · جلسات الحضور · صرف المستحقات · الرواتب والسلف
 * كل حفظ يعيد حساب كشف الحساب وشجرة الحسابات على السيرفر لحظياً.
 */
export function EmployeeAdmin({
  employee,
  hours,
  sessions,
  payments,
  adjustments,
  range,
}: {
  employee: Employee;
  hours: EmployeeHoursRow | null;
  sessions: AttendanceSessionRow[];
  payments: PayrollPaymentRow[];
  adjustments: EmployeeAdjustment[];
  range: { from: string; to: string };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const terminated = employee.status === 'terminated';

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    full_name: employee.full_name,
    job_title: employee.job_title ?? 'عامل',
    phone: employee.phone ?? '',
    national_id: employee.national_id ?? '',
    address: employee.address ?? '',
    birth_date: employee.birth_date ?? '',
    hire_date: employee.hire_date ?? '',
    salary_type: employee.salary_type,
    salary_amount: String(employee.salary_amount ?? 0),
    work_hours_per_day: String(employee.work_hours_per_day ?? 8),
    hours_mode: (employee.hours_mode ?? 'daily') as HoursMode,
    monthly_hours: String(employee.monthly_hours ?? 208),
    notes: employee.notes ?? '',
    active: employee.active,
  });

  const [termOpen, setTermOpen] = useState(false);
  const [termReason, setTermReason] = useState('');
  const [termDate, setTermDate] = useState(storeDateKey());

  const [sessionOpen, setSessionOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<AttendanceSessionRow | null>(null);
  const [sessionForm, setSessionForm] = useState({ work_date: range.to, check_in: '', check_out: '', note: '' });

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState<{ kind: 'advance' | 'deduction' | 'bonus'; amount: string; reason: string; date: string }>({
    kind: 'advance',
    amount: '',
    reason: '',
    date: range.to,
  });
  const [editingAdjust, setEditingAdjust] = useState<EmployeeAdjustment | null>(null);

  const [payAmounts, setPayAmounts] = useState<Record<string, string>>({});

  const totals = useMemo(
    () => ({
      hours: Number(hours?.hours_worked ?? 0),
      target: Number(hours?.target_hours ?? 0),
      due: Number(hours?.due_amount ?? 0),
      paid: Number(hours?.paid_amount ?? 0),
    }),
    [hours]
  );

  function run(fn: () => Promise<unknown>, success: string) {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        await fn();
        setNotice(success);
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تنفيذ العملية');
      }
    });
  }

  function saveEmployee() {
    run(async () => {
      await saveEmployeeAction({
        id: employee.id,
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
        hours_mode: form.hours_mode,
        monthly_hours: form.monthly_hours || 208,
        notes: form.notes,
        active: form.active,
      });
      setFormOpen(false);
    }, 'تم حفظ بيانات الموظف وإعادة حساب المستحقات');
  }

  function saveSession() {
    const checkIn = toIso(sessionForm.check_in);
    const checkOut = toIso(sessionForm.check_out);
    if (!checkIn) {
      setError('وقت الدخول مطلوب');
      return;
    }
    run(async () => {
      await attendanceSessionSaveAction({
        id: editingSession?.id,
        employee_id: employee.id,
        work_date: sessionForm.work_date,
        check_in: checkIn,
        check_out: checkOut,
        note: sessionForm.note || null,
      });
      setSessionOpen(false);
      setEditingSession(null);
    }, 'تم حفظ جلسة الحضور وتحديث الساعات');
  }

  function removeSession(row: AttendanceSessionRow) {
    run(async () => {
      await attendanceSessionDeleteAction({ id: row.id });
    }, `تم حذف جلسة ${formatDate(row.work_date)}`);
  }

  function openSessionModal(row?: AttendanceSessionRow) {
    if (row) {
      setEditingSession(row);
      setSessionForm({
        work_date: row.work_date,
        check_in: toLocalInput(row.check_in),
        check_out: toLocalInput(row.check_out),
        note: row.note ?? '',
      });
    } else {
      setEditingSession(null);
      setSessionForm({ work_date: range.to, check_in: '', check_out: '', note: '' });
    }
    setSessionOpen(true);
  }

  function payHours() {
    run(async () => {
      const row = await payHourlyAction({ employee_id: employee.id, from: range.from, to: range.to });
      setNotice(`تم صرف ${formatMoney(Number(row?.amount ?? 0))} عن ${Number(row?.hours ?? 0)} ساعة`);
    }, 'تم صرف مستحق الساعات');
  }

  function settle(payNow: boolean) {
    run(async () => {
      await settlePayrollAction({ employee_id: employee.id, from: range.from, to: range.to, pay_now: payNow });
    }, payNow ? 'تم احتساب وصرف المرتب' : 'تم احتساب المرتب كمستحق');
  }

  function saveAdjustment() {
    run(async () => {
      if (editingAdjust) {
        await updateEmployeeAdjustmentAction({
          id: editingAdjust.id,
          amount: adjustForm.amount,
          reason: adjustForm.reason || undefined,
          effective_date: adjustForm.date || undefined,
        });
      } else {
        await saveEmployeeAdjustmentAction({
          employee_id: employee.id,
          kind: adjustForm.kind,
          amount: adjustForm.amount,
          reason: adjustForm.reason || undefined,
          effective_date: adjustForm.date || undefined,
        });
      }
      setAdjustOpen(false);
      setEditingAdjust(null);
    }, 'تم حفظ الحركة وتحديث كشف الحساب');
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Notice type="error">{error}</Notice>}
      {notice && <Notice type="success">{notice}</Notice>}

      {/* ساعات الفترة المستهدفة مقابل المنفّذة */}
      <div className="grid gap-2 sm:grid-cols-4">
        <Stat label="ساعات منفّذة" value={`${totals.hours.toFixed(2)} س`} />
        <Stat label={employee.hours_mode === 'monthly' ? 'مستهدف الشهر' : 'مستهدف الفترة'} value={`${totals.target.toFixed(0)} س`} />
        <Stat label="مستحق بالساعة" value={formatMoney(totals.due)} />
        <Stat label="مصروف بالساعة" value={formatMoney(totals.paid)} />
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary !py-2 text-xs" onClick={() => setFormOpen(true)} disabled={pending}>
          تعديل بيانات الموظف
        </button>
        <button
          type="button"
          className="rounded-xl bg-olive-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
          onClick={payHours}
          disabled={pending || totals.due <= 0}
        >
          صرف مستحق الساعات ({formatMoney(totals.due)})
        </button>
        <button type="button" className="btn-secondary !py-2 text-xs" onClick={() => settle(true)} disabled={pending}>
          احتساب وصرف مرتب الفترة
        </button>
        <button type="button" className="btn-secondary !py-2 text-xs" onClick={() => settle(false)} disabled={pending}>
          احتساب مستحق فقط
        </button>
        {terminated ? (
          <button
            type="button"
            className="rounded-xl bg-green-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
            onClick={() => run(async () => { await rehireEmployeeAction({ employee_id: employee.id }); }, 'تم إرجاع الموظف للعمل')}
            disabled={pending}
          >
            إرجاع للعمل
          </button>
        ) : (
          <button
            type="button"
            className="rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
            onClick={() => setTermOpen(true)}
            disabled={pending}
          >
            طرد / تسريح الموظف
          </button>
        )}
      </div>

      {/* جلسات الحضور */}
      <div className="card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">جلسات الحضور (دخول/خروج متعدد)</h2>
            <p className="text-[11px] text-olive-500 dark:text-olive-400">
              كل جلسة منفصلة · الساعات تُجمع تلقائياً وتُحسب في المستحقات
            </p>
          </div>
          <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => openSessionModal()} disabled={pending}>
            + جلسة
          </button>
        </div>
        {sessions.length === 0 ? (
          <p className="py-6 text-center text-sm text-olive-400">لا توجد جلسات في هذه الفترة</p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-xs">
            {sessions.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 odd:bg-olive-50 dark:odd:bg-olive-900/30">
                <span className="text-olive-600 dark:text-olive-300">{formatDate(row.work_date)}</span>
                <span className="tabular-nums text-[11px] font-bold text-olive-700 dark:text-olive-200">
                  {formatTime(row.check_in)} → {row.check_out ? formatTime(row.check_out) : 'مفتوحة'}
                </span>
                <span className="text-[11px] text-olive-500">{row.hours != null ? formatHours(row.hours) : '—'}</span>
                <span className="flex gap-1">
                  <button type="button" className="rounded bg-olive-100 px-1.5 py-0.5 text-[10px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200" onClick={() => openSessionModal(row)}>
                    تعديل
                  </button>
                  <button type="button" className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-600 dark:bg-red-900/30 dark:text-red-300" onClick={() => removeSession(row)}>
                    حذف
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* سجلات المرتب */}
      <div className="card p-4">
        <h2 className="mb-2 text-base font-bold text-olive-800 dark:text-olive-50">سجلات المرتب والصرف</h2>
        {payments.length === 0 ? (
          <p className="py-6 text-center text-sm text-olive-400">لا توجد سجلات مرتب بعد</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-1.5 pr-2 text-right font-semibold">الفترة</th>
                  <th className="py-1.5 text-center font-semibold">الصافي</th>
                  <th className="py-1.5 text-center font-semibold">المدفوع</th>
                  <th className="py-1.5 text-center font-semibold">المتبقي</th>
                  <th className="py-1.5 text-center font-semibold">الحالة</th>
                  <th className="py-1.5 text-center font-semibold">تعديل المدفوع</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-1.5 pr-2">{formatDate(p.period_from)} → {formatDate(p.period_to)}</td>
                    <td className="py-1.5 text-center font-bold">{formatMoney(p.net)}</td>
                    <td className="py-1.5 text-center">{formatMoney(p.paid_amount)}</td>
                    <td className="py-1.5 text-center">{formatMoney(p.remaining)}</td>
                    <td className="py-1.5 text-center">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${p.status === 'paid' ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'}`}>
                        {p.status === 'paid' ? 'مدفوع' : 'غير مكتمل'}
                      </span>
                    </td>
                    <td className="py-1.5 text-center">
                      <span className="flex items-center justify-center gap-1">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="input !w-24 !py-1 text-[11px]"
                          value={payAmounts[p.id] ?? String(p.paid_amount ?? 0)}
                          onChange={(e) => setPayAmounts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="rounded bg-olive-600 px-1.5 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                          onClick={() =>
                            run(async () => {
                              await setPayrollPaidAction({ payment_id: p.id, paid_amount: payAmounts[p.id] ?? p.paid_amount });
                            }, 'تم تعديل المدفوع وتحديث القيود')
                          }
                          disabled={pending}
                        >
                          حفظ
                        </button>
                        {p.status !== 'paid' && (
                          <button
                            type="button"
                            className="rounded bg-green-600 px-1.5 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                            onClick={() => run(async () => { await markPayrollPaidAction({ payment_id: p.id }); }, 'تم صرف المرتب كاملاً')}
                            disabled={pending}
                          >
                            صرف
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* السلف والخصومات والمكافآت */}
      <div className="card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">السلف والخصومات والمكافآت</h2>
          <button
            type="button"
            className="btn-secondary !py-1.5 text-xs"
            onClick={() => {
              setEditingAdjust(null);
              setAdjustForm({ kind: 'advance', amount: '', reason: '', date: range.to });
              setAdjustOpen(true);
            }}
            disabled={pending}
          >
            + حركة جديدة
          </button>
        </div>
        {adjustments.length === 0 ? (
          <p className="py-6 text-center text-sm text-olive-400">لا توجد حركات</p>
        ) : (
          <ul className="flex flex-col gap-1 text-xs">
            {adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1 odd:bg-olive-50 dark:odd:bg-olive-900/30">
                <span className="font-bold text-olive-700 dark:text-olive-200">
                  {a.kind === 'advance' ? 'سلفة' : a.kind === 'deduction' ? 'خصم' : 'مكافأة'} · {formatMoney(a.amount)}
                </span>
                <span className="text-olive-500">{formatDate(a.effective_date)}</span>
                <span className="text-[10px] text-olive-400">مسدد {formatMoney(a.settled_amount)} · متبقي {formatMoney(a.remaining)}</span>
                <span className="text-olive-500">{a.reason || '—'}</span>
                <button
                  type="button"
                  className="rounded bg-olive-100 px-1.5 py-0.5 text-[10px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
                  onClick={() => {
                    setEditingAdjust(a);
                    setAdjustForm({
                      kind: a.kind,
                      amount: String(a.amount),
                      reason: a.reason ?? '',
                      date: a.effective_date,
                    });
                    setAdjustOpen(true);
                  }}
                >
                  تعديل
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ===== مودال تعديل الموظف ===== */}
      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={`تعديل ${employee.full_name}`} size="lg">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الاسم *"><input className="input" value={form.full_name} onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))} /></Field>
          <Field label="الوظيفة"><input className="input" value={form.job_title} onChange={(e) => setForm((f) => ({ ...f, job_title: e.target.value }))} /></Field>
          <Field label="الموبايل"><input className="input" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
          <Field label="الرقم القومي"><input className="input" value={form.national_id} onChange={(e) => setForm((f) => ({ ...f, national_id: e.target.value }))} /></Field>
          <Field label="العنوان" full><input className="input" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} /></Field>
          <Field label="تاريخ الميلاد"><input type="date" className="input" value={form.birth_date} onChange={(e) => setForm((f) => ({ ...f, birth_date: e.target.value }))} /></Field>
          <Field label="تاريخ التعيين"><input type="date" className="input" value={form.hire_date} onChange={(e) => setForm((f) => ({ ...f, hire_date: e.target.value }))} /></Field>
          <Field label="نوع الراتب">
            <select className="input" value={form.salary_type} onChange={(e) => setForm((f) => ({ ...f, salary_type: e.target.value as typeof f.salary_type }))}>
              <option value="monthly">شهري</option>
              <option value="daily">يومي</option>
              <option value="hourly">بالساعة</option>
            </select>
          </Field>
          <Field label={form.salary_type === 'monthly' ? 'الراتب الشهري' : form.salary_type === 'daily' ? 'اليومية' : 'سعر الساعة'}>
            <input type="number" min="0" step="0.01" className="input" value={form.salary_amount} onChange={(e) => setForm((f) => ({ ...f, salary_amount: e.target.value }))} />
          </Field>
          <Field label="نظام الساعات">
            <select className="input" value={form.hours_mode} onChange={(e) => setForm((f) => ({ ...f, hours_mode: e.target.value as HoursMode }))}>
              <option value="daily">يومي</option>
              <option value="monthly">شهري</option>
            </select>
          </Field>
          <Field label="الساعات الشهرية المطلوبة">
            <input type="number" min="1" step="1" className="input" value={form.monthly_hours} onChange={(e) => setForm((f) => ({ ...f, monthly_hours: e.target.value }))} />
          </Field>
          <Field label="ساعات العمل اليومية">
            <input type="number" min="1" max="24" step="0.5" className="input" value={form.work_hours_per_day} onChange={(e) => setForm((f) => ({ ...f, work_hours_per_day: e.target.value }))} />
          </Field>
          <Field label="ملاحظات" full>
            <textarea className="input min-h-[70px]" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <button type="button" className="btn-primary flex-1" onClick={saveEmployee} disabled={pending}>
              {pending ? 'جاري الحفظ…' : 'حفظ وإعادة الحساب'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setFormOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>

      {/* ===== مودال التسريح ===== */}
      <Modal open={termOpen} onClose={() => setTermOpen(false)} title={`طرد / تسريح ${employee.full_name}`} size="sm">
        <div className="flex flex-col gap-3">
          <p className="rounded-lg bg-red-50 p-2 text-[11px] font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">
            يُمنع الدخول فوراً، وتبقى الرواتب والسلف والحضور في الأرشيف دون أي تغيير في القيود القديمة.
          </p>
          <Field label="سبب التسريح *">
            <textarea className="input min-h-[70px]" value={termReason} onChange={(e) => setTermReason(e.target.value)} />
          </Field>
          <Field label="تاريخ الإنهاء">
            <input type="date" className="input" value={termDate} onChange={(e) => setTermDate(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 rounded-xl bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
              onClick={() =>
                run(async () => {
                  await terminateEmployeeAction({ employee_id: employee.id, reason: termReason, date: termDate });
                  setTermOpen(false);
                }, 'تم تسريح الموظف')
              }
              disabled={pending || termReason.trim().length < 3}
            >
              تأكيد التسريح
            </button>
            <button type="button" className="btn-secondary" onClick={() => setTermOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>

      {/* ===== مودال جلسة الحضور ===== */}
      <Modal
        open={sessionOpen}
        onClose={() => setSessionOpen(false)}
        title={editingSession ? 'تعديل جلسة حضور' : 'إضافة جلسة حضور'}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <Field label="التاريخ">
            <input type="date" className="input" value={sessionForm.work_date} onChange={(e) => setSessionForm((f) => ({ ...f, work_date: e.target.value }))} />
          </Field>
          <Field label="وقت الدخول *">
            <input type="datetime-local" className="input" value={sessionForm.check_in} onChange={(e) => setSessionForm((f) => ({ ...f, check_in: e.target.value }))} />
          </Field>
          <Field label="وقت الخروج">
            <input type="datetime-local" className="input" value={sessionForm.check_out} onChange={(e) => setSessionForm((f) => ({ ...f, check_out: e.target.value }))} />
          </Field>
          <Field label="ملاحظة">
            <input className="input" value={sessionForm.note} onChange={(e) => setSessionForm((f) => ({ ...f, note: e.target.value }))} />
          </Field>
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={saveSession} disabled={pending}>
              {pending ? 'جاري الحفظ…' : 'حفظ الجلسة'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setSessionOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>

      {/* ===== مودال حركة مالية ===== */}
      <Modal open={adjustOpen} onClose={() => setAdjustOpen(false)} title={editingAdjust ? 'تعديل حركة' : 'حركة جديدة'} size="sm">
        <div className="flex flex-col gap-3">
          {!editingAdjust && (
            <Field label="النوع">
              <select className="input" value={adjustForm.kind} onChange={(e) => setAdjustForm((f) => ({ ...f, kind: e.target.value as typeof f.kind }))}>
                <option value="advance">سلفة</option>
                <option value="deduction">خصم</option>
                <option value="bonus">مكافأة</option>
              </select>
            </Field>
          )}
          <Field label="المبلغ *">
            <input type="number" min="0" step="0.01" className="input" value={adjustForm.amount} onChange={(e) => setAdjustForm((f) => ({ ...f, amount: e.target.value }))} />
          </Field>
          <Field label="التاريخ">
            <input type="date" className="input" value={adjustForm.date} onChange={(e) => setAdjustForm((f) => ({ ...f, date: e.target.value }))} />
          </Field>
          <Field label="السبب">
            <input className="input" value={adjustForm.reason} onChange={(e) => setAdjustForm((f) => ({ ...f, reason: e.target.value }))} />
          </Field>
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={saveAdjustment} disabled={pending || !(Number(adjustForm.amount) > 0)}>
              حفظ
            </button>
            <button type="button" className="btn-secondary" onClick={() => setAdjustOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-3">
      <p className="text-[11px] text-olive-500 dark:text-olive-400">{label}</p>
      <p className="text-lg font-extrabold text-olive-800 dark:text-olive-50">{value}</p>
    </div>
  );
}

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={full ? 'sm:col-span-2' : undefined}>
      <label className="label mb-1">{label}</label>
      {children}
    </div>
  );
}
