'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui';
import { AccountsEditor } from '@/components/AccountsEditor';
import { supabase } from '@/lib/supabase/client';
import {
  markPayrollPaidAction,
  saveEmployeeAdjustmentAction,
  settlePayrollAction,
} from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { formatDate, formatHours, formatMoney, formatTime } from '@/lib/format';
import { startOfStoreMonthKey, storeDateKey } from '@/lib/format';
import type {
  AccountRow,
  AccountsSummary,
  AdjustmentKind,
  EmployeeAdjustment,
  EmployeeStatement,
  PayrollPaymentRow,
  PayrollRow,
} from '@/lib/types';

type Tab = 'overview' | 'chart' | 'employees' | 'payroll';

const KIND_LABEL: Record<AdjustmentKind, string> = {
  advance: 'سلفة',
  deduction: 'خصم',
  bonus: 'مكافأة',
};

const KIND_CLASS: Record<AdjustmentKind, string> = {
  advance: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  deduction: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  bonus: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
};

const STATUS_LABEL: Record<string, string> = {
  none: 'لا يوجد مرتب',
  paid: 'مدفوع',
  unpaid: 'غير مدفوع',
  partial: 'مدفوع جزئياً',
};

const STATUS_CLASS: Record<string, string> = {
  none: 'bg-olive-100 text-olive-500 dark:bg-olive-900/40 dark:text-olive-300',
  paid: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  unpaid: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  partial: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
};

export function AccountsPanel({
  initialSummary,
  initialAccounts,
  initialStatements,
  initialPayments,
}: {
  initialSummary: AccountsSummary | null;
  initialAccounts: AccountRow[];
  initialStatements: EmployeeStatement[];
  initialPayments: PayrollPaymentRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [summary, setSummary] = useState<AccountsSummary | null>(initialSummary);
  const [accounts, setAccounts] = useState<AccountRow[]>(initialAccounts);
  const [statements, setStatements] = useState<EmployeeStatement[]>(initialStatements);
  const [payments, setPayments] = useState<PayrollPaymentRow[]>(initialPayments);
  /** احتساب الساعات الحالي (0026) — مصدر «مستحق = ساعات × أجر بسقف» */
  const [payrollRows, setPayrollRows] = useState<PayrollRow[]>([]);

  const payrollByEmp = useMemo(
    () => new Map(payrollRows.map((r) => [r.employee_id, r])),
    [payrollRows]
  );

  const [rangeKey, setRangeKey] = useState<'month' | 'prev' | 'year' | 'custom'>('month');
  const [from, setFrom] = useState(startOfStoreMonthKey());
  const [to, setTo] = useState(storeDateKey());

  const range = useMemo(() => {
    // حدود الشهر تُحسب من تقويم القاهرة، لا من تقويم المتصفح
    if (rangeKey === 'month') return { from: startOfStoreMonthKey(), to: storeDateKey() };
    if (rangeKey === 'prev') {
      const thisMonth = startOfStoreMonthKey();
      const [y, m] = thisMonth.split('-').map(Number);
      const prevMonth = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
      const endKey = m === 1 ? `${y - 1}-12-${String(lastDay).padStart(2, '0')}` : `${y}-${String(m - 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return { from: prevMonth, to: endKey };
    }
    if (rangeKey === 'year') return { from: `${storeDateKey().slice(0, 4)}-01-01`, to: storeDateKey() };
    return { from, to };
  }, [rangeKey, from, to]);

  const reload = useCallback(async () => {
    const [sumRes, accRes, stRes, payRes, prRes] = await Promise.all([
      supabase.rpc('rpc_accounts_summary', { p_from: range.from, p_to: range.to }),
      supabase.rpc('rpc_accounts_overview', { p_from: range.from, p_to: range.to }),
      supabase.rpc('rpc_employees_statements'),
      supabase.rpc('rpc_payroll_payments_list', { p_from: range.from, p_to: range.to }),
      supabase.rpc('rpc_payroll', { p_from: range.from, p_to: range.to }),
    ]);
    const firstError = sumRes.error || accRes.error || stRes.error || payRes.error || prRes.error;
    if (firstError) setError(firstError.message);
    else setError('');
    setSummary(((sumRes.data as AccountsSummary[] | null)?.[0] ?? null));
    setAccounts((accRes.data ?? []) as AccountRow[]);
    setStatements((stRes.data ?? []) as EmployeeStatement[]);
    setPayments((payRes.data ?? []) as PayrollPaymentRow[]);
    setPayrollRows((prRes.data ?? []) as PayrollRow[]);
  }, [range.from, range.to]);

  const refresh = () => {
    startTransition(async () => {
      await reload();
      router.refresh();
    });
  };

  // ===== نافذة حركة موظف (سلفة / خصم / مكافأة) =====
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjEmployee, setAdjEmployee] = useState<EmployeeStatement | null>(null);
  const [adjKind, setAdjKind] = useState<AdjustmentKind>('advance');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjDate, setAdjDate] = useState(storeDateKey());

  function openAdjustment(emp: EmployeeStatement, kind: AdjustmentKind) {
    setAdjEmployee(emp);
    setAdjKind(kind);
    setAdjAmount('');
    setAdjReason('');
    setAdjDate(storeDateKey());
    setError('');
    setAdjOpen(true);
  }

  function saveAdjustment() {
    if (!adjEmployee) return;
    const amount = Number(adjAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('اكتب مبلغاً أكبر من صفر');
      return;
    }
    if (adjKind !== 'advance' && !adjReason.trim()) {
      setError('اكتب سبب الخصم/المكافأة');
      return;
    }
    setError('');
    startTransition(async () => {
      try {
        await saveEmployeeAdjustmentAction({
          employee_id: adjEmployee.employee_id,
          kind: adjKind,
          amount,
          reason: adjReason || undefined,
          effective_date: adjDate || undefined,
        });
        setAdjOpen(false);
        setNotice(
          `تم تسجيل ${KIND_LABEL[adjKind]} ${formatMoney(amount)} لـ${adjEmployee.full_name}`
        );
        await reload();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل الحركة');
      }
    });
  }

  // ===== كشف سلف الموظف =====
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerRows, setLedgerRows] = useState<EmployeeAdjustment[]>([]);
  const [ledgerEmp, setLedgerEmp] = useState<EmployeeStatement | null>(null);

  function openLedger(emp: EmployeeStatement) {
    setLedgerEmp(emp);
    setLedgerRows([]);
    setLedgerOpen(true);
    startTransition(async () => {
      const { data, error: rpcError } = await supabase.rpc('rpc_employee_adjustments_list', {
        p_employee_id: emp.employee_id,
      });
      if (rpcError) setError(rpcError.message);
      setLedgerRows((data ?? []) as EmployeeAdjustment[]);
    });
  }

  // ===== احتساب مرتب =====
  function settle(emp: EmployeeStatement, payNow: boolean) {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        const row = (await settlePayrollAction({
          employee_id: emp.employee_id,
          from: range.from,
          to: range.to,
          pay_now: payNow,
        })) as { net?: number } | null;
        setNotice(
          `${payNow ? 'تم صرف' : 'تم استحقاق'} مرتب ${emp.full_name} — ${formatMoney(row?.net ?? 0)}`
        );
        await reload();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل احتساب المرتب');
      }
    });
  }

  function markPaid(row: PayrollPaymentRow) {
    setError('');
    startTransition(async () => {
      try {
        await markPayrollPaidAction({ payment_id: row.id });
        setNotice(`تم صرف مرتب ${row.full_name} — ${formatMoney(row.net)}`);
        await reload();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل الصرف');
      }
    });
  }

  const totals = statements.reduce(
    (acc, s) => ({
      advancesOpen: acc.advancesOpen + Number(s.advances_open || 0),
      due: acc.due + Number(s.payroll_remaining || 0),
      bonuses: acc.bonuses + Number(s.bonuses_total || 0),
      deductions: acc.deductions + Number(s.deductions_total || 0),
    }),
    { advancesOpen: 0, due: 0, bonuses: 0, deductions: 0 }
  );

  const s = summary;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الحسابات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            شجرة الحسابات · الإيرادات والمصروفات · صافي الربح · حسابات الموظفين
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['month', 'هذا الشهر'],
              ['prev', 'الشهر الماضي'],
              ['year', 'هذه السنة'],
              ['custom', 'فترة مخصصة'],
            ] as ['month' | 'prev' | 'year' | 'custom', string][]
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
          <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={refresh} disabled={pending}>
            تحديث
          </button>
        </div>
      </div>

      {rangeKey === 'custom' && (
        <div className="card flex flex-wrap items-end gap-2 p-3">
          <div>
            <label className="label mb-1 text-[10px]">من</label>
            <input type="date" className="input !py-1.5 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label mb-1 text-[10px]">إلى</label>
            <input type="date" className="input !py-1.5 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <button type="button" className="btn-secondary !py-2 text-xs" onClick={refresh}>
            تطبيق
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700 dark:bg-red-900/30 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-700 dark:bg-green-900/30 dark:text-green-300">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['overview', 'ملخص عام'],
            ['chart', 'شجرة الحسابات'],
            ['employees', 'حسابات الموظفين'],
            ['payroll', 'الرواتب المصروفة'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-xl px-3 py-1.5 text-sm font-bold transition ${
              tab === id ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="ms-auto self-center text-[11px] text-olive-400">
          الفترة: {range.from} → {range.to}
        </span>
      </div>

      {/* ===== ملخص عام ===== */}
      {tab === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="إيرادات المبيعات" value={s?.sales_revenue} tone="green" />
            <Stat label="مردودات (مرتجعات)" value={s?.sales_returns} tone="red" />
            <Stat label="إجمالي الناتج (ربح إجمالي)" value={s?.gross_profit} tone="olive" strong />
            <Stat label="صافي الربح" value={s?.net_profit} tone={(s?.net_profit ?? 0) >= 0 ? 'green' : 'red'} strong />
            <Stat label="تكلفة البضاعة المباعة" value={s?.cogs} tone="red" />
            <Stat label="هالك وتالف" value={s?.waste} tone="red" />
            <Stat label="رواتب + مكافآت" value={(s?.salaries ?? 0) + (s?.bonuses ?? 0)} tone="red" />
            <Stat label="مصروفات تشغيلية" value={s?.operating_expenses} tone="red" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">النقدية في الصندوق</p>
              <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(s?.cash_balance ?? 0)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">مديونية العملاء</p>
              <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(s?.receivables ?? 0)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">مستحقات الموردين</p>
              <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(s?.payables ?? 0)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">قيمة المخزون</p>
              <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(s?.inventory_value ?? 0)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">سلف الموظفين المفتوحة</p>
              <p className="mt-1 text-xl font-extrabold text-amber-700 dark:text-amber-400">{formatMoney(totals.advancesOpen)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">رواتب مستحقة غير مدفوعة</p>
              <p className="mt-1 text-xl font-extrabold text-red-600">{formatMoney(totals.due)}</p>
            </div>
          </div>

          <div className="card p-4">
            <h2 className="mb-2 text-sm font-bold text-olive-800 dark:text-olive-50">معادلة صافي الربح</h2>
            <ul className="flex flex-col gap-1 text-sm">
              <Line label="الإيرادات" value={s?.net_revenue ?? 0} positive />
              <Line label="− تكلفة البضاعة المباعة" value={-(s?.cogs ?? 0)} />
              <Line label="− الهالك" value={-(s?.waste ?? 0)} />
              <Line label="− الرواتب والمكافآت" value={-((s?.salaries ?? 0) + (s?.bonuses ?? 0))} />
              <Line label="− المصروفات التشغيلية" value={-(s?.operating_expenses ?? 0)} />
              <Line label="+ إيرادات أخرى (خصومات/تحصيلات)" value={s?.other_income ?? 0} positive />
              <li className="mt-1 flex items-center justify-between border-t border-olive-200 pt-2 text-base font-extrabold dark:border-olive-800">
                <span className="text-olive-800 dark:text-olive-50">= صافي الربح</span>
                <span className={(s?.net_profit ?? 0) >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}>
                  {formatMoney(s?.net_profit ?? 0)}
                </span>
              </li>
            </ul>
            <p className="mt-2 text-[11px] text-olive-400">{s?.entries_count ?? 0} قيد محاسبي في الفترة</p>
          </div>
        </>
      )}

      {/* ===== شجرة الحسابات ===== */}
      {tab === 'chart' && (
        <>
        <AccountsEditor
          onChanged={refresh}
          onNotify={(msg) => {
            setNotice(msg);
            setTimeout(() => setNotice(''), 4000);
          }}
        />
        <div className="card overflow-x-auto p-4">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">شجرة الحسابات والأرصدة</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                <th className="py-2 pr-2 text-right font-semibold">الكود</th>
                <th className="py-2 pr-2 text-right font-semibold">الحساب</th>
                <th className="py-2 text-center font-semibold">النوع</th>
                <th className="py-2 text-center font-semibold">مدين</th>
                <th className="py-2 text-center font-semibold">دائن</th>
                <th className="py-2 text-center font-semibold">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {accounts
                .filter((a) => !a.parent_code || a.balance !== 0 || ['1100', '4000', '5000', '2000', '3000'].includes(a.code))
                .map((a) => (
                  <tr key={a.code} className="border-b border-olive-100 text-xs dark:border-olive-900/50">
                    <td className="py-1.5 pr-2 font-bold tabular-nums text-olive-500">{a.code}</td>
                    <td
                      className={`py-1.5 pr-2 ${a.parent_code ? 'ps-4' : 'font-extrabold'} text-olive-800 dark:text-olive-100`}
                    >
                      {a.name}
                    </td>
                    <td className="py-1.5 text-center text-[11px] text-olive-500">{KIND_AR[a.kind]}</td>
                    <td className="py-1.5 text-center tabular-nums">{a.debit ? formatMoney(a.debit) : '—'}</td>
                    <td className="py-1.5 text-center tabular-nums">{a.credit ? formatMoney(a.credit) : '—'}</td>
                    <td className="py-1.5 text-center font-bold tabular-nums">{formatMoney(a.balance)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* ===== حسابات الموظفين ===== */}
      {tab === 'employees' && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">سلف مفتوحة</p>
              <p className="mt-1 text-xl font-extrabold text-amber-700 dark:text-amber-400">{formatMoney(totals.advancesOpen)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">مرتبات غير مدفوعة</p>
              <p className="mt-1 text-xl font-extrabold text-red-600">{formatMoney(totals.due)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي المكافآت</p>
              <p className="mt-1 text-xl font-extrabold text-green-700 dark:text-green-400">{formatMoney(totals.bonuses)}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs text-olive-500 dark:text-olive-400">إجمالي الخصومات</p>
              <p className="mt-1 text-xl font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(totals.deductions)}</p>
            </div>
          </div>

          {statements.length === 0 ? (
            <div className="card p-8 text-center text-sm text-olive-400">
              مفيش موظفين — أضف موظفين من صفحة «الموظفون»
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {statements.map((emp) => (
                <div key={emp.employee_id} className="card flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Link href={`/employees/${emp.employee_id}`} className="text-sm font-extrabold text-olive-800 hover:underline dark:text-olive-50">
                        {emp.full_name}
                      </Link>
                      <p className="text-[11px] text-olive-500 dark:text-olive-400">
                        {emp.job_title} · {formatMoney(emp.salary_amount)} {SALARY_AR[emp.salary_type] ?? ''}
                      </p>
                    </div>
                    <span className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${STATUS_CLASS[emp.payroll_status] ?? ''}`}>
                      {STATUS_LABEL[emp.payroll_status] ?? emp.payroll_status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                    <Cell label="مستحق (ساعات × أجر)" value={formatMoney(emp.payroll_accrued)} />
                    <Cell label="مدفوع فعلاً" value={formatMoney(emp.payroll_paid)} tone="green" />
                    <Cell label="متبقي له" value={formatMoney(emp.payroll_remaining)} tone="red" />
                    <Cell label="سلف متبقية" value={formatMoney(emp.advances_open)} tone="amber" />
                  </div>

                  {(() => {
                    const row = payrollByEmp.get(emp.employee_id);
                    if (!row) return null;
                    return (
                      <div className="rounded-xl bg-olive-50 p-2.5 text-[11px] dark:bg-olive-900/30">
                        <p className="text-olive-600 dark:text-olive-300">
                          <span className="font-bold">احتساب الساعات:</span>{' '}
                          {formatHours(row.hours_total)} × {formatMoney(row.hourly_rate)}/ساعة
                          {' = '}
                          <span className="font-bold">{formatMoney(row.hours_pay ?? 0)}</span>
                          {row.salary_type === 'monthly' && row.cap_amount != null && (
                            <>
                              {' '}· سقف الفترة{' '}
                              <span className="font-bold">{formatMoney(row.cap_amount)}</span>
                            </>
                          )}
                          {row.capped && (
                            <span className="ms-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                              مُقيَّد بالسقف
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-olive-500 dark:text-olive-400">
                          الساعات من الجلسات المسجّلة في الفترة {range.from} → {range.to}
                          {Number(row.hours_total) === 0 && (
                            <span className="text-red-600 dark:text-red-400">
                              {' '}— لا ساعات مسجّلة، سجّل الحضور أولاً
                            </span>
                          )}
                        </p>
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className="rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-bold text-white" onClick={() => openAdjustment(emp, 'advance')} disabled={pending}>
                      + سلفة
                    </button>
                    <button type="button" className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-bold text-white" onClick={() => openAdjustment(emp, 'deduction')} disabled={pending}>
                      − خصم
                    </button>
                    <button type="button" className="rounded-lg bg-green-600 px-2.5 py-1.5 text-[11px] font-bold text-white" onClick={() => openAdjustment(emp, 'bonus')} disabled={pending}>
                      + مكافأة
                    </button>
                    <button type="button" className="rounded-lg bg-olive-100 px-2.5 py-1.5 text-[11px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200" onClick={() => openLedger(emp)} disabled={pending}>
                      كشف السلف
                    </button>
                    <button
                      type="button"
                      className="rounded-lg bg-olive-700 px-2.5 py-1.5 text-[11px] font-bold text-white"
                      onClick={() => settle(emp, true)}
                      disabled={pending}
                      title={`احتساب وصرف مرتب الفترة ${range.from} → ${range.to}`}
                    >
                      احتساب وصرف المرتب
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-olive-300 px-2.5 py-1.5 text-[11px] font-bold text-olive-700 dark:border-olive-700 dark:text-olive-200"
                      onClick={() => settle(emp, false)}
                      disabled={pending}
                      title="تسجيل استحقاق بدون صرف"
                    >
                      استحقاق فقط
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ===== الرواتب المصروفة ===== */}
      {tab === 'payroll' && (
        <div className="card overflow-x-auto p-4">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">سجل الرواتب</h2>
          {payments.length === 0 ? (
            <p className="py-8 text-center text-sm text-olive-400">لا يوجد سجل رواتب في هذه الفترة</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-2 text-right font-semibold">الموظف</th>
                  <th className="py-2 text-center font-semibold">الفترة</th>
                  <th className="py-2 text-center font-semibold">الأساسي</th>
                  <th className="py-2 text-center font-semibold">مكافآت</th>
                  <th className="py-2 text-center font-semibold">خصومات</th>
                  <th className="py-2 text-center font-semibold">سلف</th>
                  <th className="py-2 text-center font-semibold">الصافي</th>
                  <th className="py-2 text-center font-semibold">الحالة</th>
                  <th className="py-2 text-center font-semibold">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((row) => (
                  <tr key={row.id} className="border-b border-olive-100 text-xs dark:border-olive-900/50">
                    <td className="py-2 pr-2 font-bold text-olive-800 dark:text-olive-50">{row.full_name}</td>
                    <td className="py-2 text-center text-[11px] text-olive-500">
                      {formatDate(row.period_from)} → {formatDate(row.period_to)}
                    </td>
                    <td className="py-2 text-center tabular-nums">{formatMoney(row.gross)}</td>
                    <td className="py-2 text-center tabular-nums text-green-700">{formatMoney(row.bonuses)}</td>
                    <td className="py-2 text-center tabular-nums text-red-600">{formatMoney(row.deductions)}</td>
                    <td className="py-2 text-center tabular-nums text-amber-700">{formatMoney(row.advances)}</td>
                    <td className="py-2 text-center font-bold tabular-nums">{formatMoney(row.net)}</td>
                    <td className="py-2 text-center">
                      <span className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${row.status === 'paid' ? STATUS_CLASS.paid : STATUS_CLASS.unpaid}`}>
                        {row.status === 'paid' ? `مدفوع ${formatTime(row.paid_at)}` : 'غير مدفوع'}
                      </span>
                    </td>
                    <td className="py-2 text-center">
                      {row.status === 'unpaid' ? (
                        <button
                          type="button"
                          className="rounded-lg bg-green-600 px-2 py-1 text-[10px] font-bold text-white"
                          onClick={() => markPaid(row)}
                          disabled={pending}
                        >
                          صرف
                        </button>
                      ) : (
                        <span className="text-[10px] text-olive-400">✓</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ===== نافذة سلفة/خصم/مكافأة ===== */}
      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title={`${KIND_LABEL[adjKind]} — ${adjEmployee?.full_name ?? ''}`} size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label mb-1">المبلغ *</label>
            <input
              className="input"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              placeholder="0.00"
              autoFocus
            />
          </div>
          <div>
            <label className="label mb-1">التاريخ</label>
            <input className="input" type="date" value={adjDate} onChange={(e) => setAdjDate(e.target.value)} />
          </div>
          <div>
            <label className="label mb-1">{adjKind === 'advance' ? 'ملاحظة (اختياري)' : 'السبب *'}</label>
            <input
              className="input"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder={adjKind === 'deduction' ? 'تأخير / تلف بضاعة / ...' : adjKind === 'bonus' ? 'مكافأة أداء' : 'سلفة شخصية'}
            />
          </div>
          {adjKind === 'advance' && (
            <p className="rounded-lg bg-amber-50 p-2 text-[11px] text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
              السلفة دين على الموظف وتُخصم تلقائياً عند احتساب المرتب.
            </p>
          )}
          <button type="button" className="btn-primary" onClick={saveAdjustment} disabled={pending}>
            حفظ {KIND_LABEL[adjKind]}
          </button>
        </div>
      </Modal>

      {/* ===== كشف السلف ===== */}
      <Modal open={ledgerOpen} onClose={() => setLedgerOpen(false)} title={`كشف حركات — ${ledgerEmp?.full_name ?? ''}`} size="lg">
        {ledgerRows.length === 0 ? (
          <p className="py-6 text-center text-sm text-olive-400">لا توجد حركات</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 text-right font-semibold">النوع</th>
                  <th className="py-2 text-center font-semibold">المبلغ</th>
                  <th className="py-2 text-center font-semibold">المسدد</th>
                  <th className="py-2 text-center font-semibold">المتبقي</th>
                  <th className="py-2 text-center font-semibold">التاريخ</th>
                  <th className="py-2 text-right font-semibold">السبب</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-1.5 text-right">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${KIND_CLASS[row.kind]}`}>{KIND_LABEL[row.kind]}</span>
                    </td>
                    <td className="py-1.5 text-center tabular-nums">{formatMoney(row.amount)}</td>
                    <td className="py-1.5 text-center tabular-nums">{row.kind === 'advance' ? formatMoney(row.settled_amount) : '—'}</td>
                    <td className="py-1.5 text-center font-bold tabular-nums">{row.kind === 'advance' ? formatMoney(row.remaining) : '—'}</td>
                    <td className="py-1.5 text-center text-[11px] text-olive-500">{formatDate(row.effective_date)}</td>
                    <td className="py-1.5 text-right text-[11px] text-olive-500">{row.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}

const KIND_AR: Record<string, string> = {
  asset: 'أصول',
  liability: 'التزامات',
  equity: 'ملكية',
  revenue: 'إيراد',
  expense: 'مصروف',
  contra: 'مردودات',
};

const SALARY_AR: Record<string, string> = {
  monthly: 'شهري',
  daily: 'يومي',
  hourly: 'بالساعة',
};

function Stat({
  label,
  value,
  tone = 'olive',
  strong = false,
}: {
  label: string;
  value?: number;
  tone?: 'olive' | 'green' | 'red';
  strong?: boolean;
}) {
  const color =
    tone === 'green' ? 'text-green-700 dark:text-green-400' : tone === 'red' ? 'text-red-600 dark:text-red-400' : 'text-olive-800 dark:text-olive-50';
  return (
    <div className="card p-4">
      <p className="text-xs text-olive-500 dark:text-olive-400">{label}</p>
      <p className={`mt-1 ${strong ? 'text-2xl' : 'text-xl'} font-extrabold tabular-nums ${color}`}>
        {formatMoney(value ?? 0)}
      </p>
    </div>
  );
}

function Cell({ label, value, tone = 'olive' }: { label: string; value: string; tone?: 'olive' | 'green' | 'red' | 'amber' }) {
  const color =
    tone === 'green'
      ? 'text-green-700 dark:text-green-400'
      : tone === 'red'
        ? 'text-red-600 dark:text-red-400'
        : tone === 'amber'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-olive-800 dark:text-olive-50';
  return (
    <div className="rounded-lg bg-olive-50 px-2 py-1.5 dark:bg-olive-900/30">
      <p className="text-[10px] text-olive-400">{label}</p>
      <p className={`font-bold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

function Line({ label, value, positive = false }: { label: string; value: number; positive?: boolean }) {
  return (
    <li className="flex items-center justify-between">
      <span className="text-olive-500 dark:text-olive-400">{label}</span>
      <span className={`font-bold tabular-nums ${positive && value > 0 ? 'text-green-700 dark:text-green-400' : 'text-olive-800 dark:text-olive-100'}`}>
        {formatMoney(value)}
      </span>
    </li>
  );
}
