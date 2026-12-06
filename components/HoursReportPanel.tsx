'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { Notice } from '@/components/ui';
import {
  formatDateShort,
  formatDateTimeShort,
  formatDecimalHours,
  formatDuration,
  formatTime,
  formatWeekday,
  fromStoreWallClock,
  shiftStoreDateKey,
  startOfStoreMonthKey,
  storeDateKey,
  storeWallClockParts,
  storeWeekday,
} from '@/lib/format';
import type { HoursReport, HoursSessionRow } from '@/lib/types';

/* ============================================================================
 * تقرير الساعات لفترة زمنية (0025)
 * --------------------------------------------------------------------------
 * يحسب الساعات الفعلية الواقعة بين لحظتين بدقة الدقيقة، مع:
 *   • قصّ الجلسات التي تبدأ قبل الفترة أو تنتهي بعدها
 *   • احتساب الجلسات المفتوحة حتى اللحظة الحالية
 *   • تقسيم الساعات على الأيام بتوقيت القاهرة (عبور منتصف الليل)
 * ==========================================================================*/

type PresetKey = 'today' | 'yesterday' | 'week' | 'month' | 'last30' | 'custom';

/** ساعة حائط «YYYY-MM-DDTHH:mm» للآن بتوقيت القاهرة */
function wallClockNow(): string {
  const p = storeWallClockParts(new Date());
  return p ? `${p.date}T${p.time}` : '';
}

/** ساعة حائط لبداية اليوم (00:00) بتوقيت القاهرة */
function wallClockDayStart(dayKey: string): string {
  return `${dayKey}T00:00`;
}

/** ساعة حائط لنهاية اليوم (23:59) بتوقيت القاهرة */
function wallClockDayEnd(dayKey: string): string {
  return `${dayKey}T23:59`;
}

/**
 * نطاق جاهز لكل زر سريع.
 * ملاحظة: «اليوم» يبدأ من منتصف الليل وينتهي باللحظة الحالية، وليس 23:59،
 * حتى لا يدخل المستقبل في الحساب.
 */
function presetRange(key: PresetKey): { from: string; to: string } {
  const today = storeDateKey();
  switch (key) {
    case 'today':
      return { from: wallClockDayStart(today), to: wallClockNow() };
    case 'yesterday': {
      const y = shiftStoreDateKey(today, -1);
      return { from: wallClockDayStart(y), to: wallClockDayEnd(y) };
    }
    case 'week': {
      // الأسبوع يبدأ السبت في مصر — storeWeekday(0=الأحد)
      const diffToSaturday = (storeWeekday() + 1) % 7;
      return { from: wallClockDayStart(shiftStoreDateKey(today, -diffToSaturday)), to: wallClockNow() };
    }
    case 'month':
      return { from: wallClockDayStart(startOfStoreMonthKey()), to: wallClockNow() };
    case 'last30':
      return { from: wallClockDayStart(shiftStoreDateKey(today, -29)), to: wallClockNow() };
    default:
      return { from: wallClockDayStart(today), to: wallClockNow() };
  }
}

const PRESETS: { id: PresetKey; label: string }[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'yesterday', label: 'أمس' },
  { id: 'week', label: 'هذا الأسبوع' },
  { id: 'month', label: 'هذا الشهر' },
  { id: 'last30', label: 'آخر ٣٠ يوم' },
  { id: 'custom', label: 'فترة مخصصة' },
];

export function HoursReportPanel({
  employees,
  isOwner,
}: {
  employees: { id: string; full_name: string }[];
  isOwner: boolean;
}) {
  const initial = useMemo(() => presetRange('month'), []);
  const [preset, setPreset] = useState<PresetKey>('month');
  const [fromWall, setFromWall] = useState(initial.from);
  const [toWall, setToWall] = useState(initial.to);

  const [employeeId, setEmployeeId] = useState('');
  const [report, setReport] = useState<HoursReport | null>(null);
  const [sessions, setSessions] = useState<HoursSessionRow[]>([]);
  const [showSessions, setShowSessions] = useState(false);
  const [showDaily, setShowDaily] = useState(true);
  const [decimal, setDecimal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  /** اللحظتان الفعليتان (timestamptz) من ساعة حائط القاهرة */
  const bounds = useMemo(() => {
    const a = fromStoreWallClock(fromWall);
    const b = fromStoreWallClock(toWall);
    return { from: a ? a.toISOString() : null, to: b ? b.toISOString() : null, fromDate: a, toDate: b };
  }, [fromWall, toWall]);

  const invalid: boolean =
    !bounds.from ||
    !bounds.to ||
    (bounds.fromDate !== null && bounds.toDate !== null && bounds.toDate <= bounds.fromDate);

  const load = useCallback(async () => {
    if (invalid || !bounds.from || !bounds.to) return;
    setLoading(true);
    setError('');
    const [repRes, sesRes] = await Promise.all([
      supabase.rpc('rpc_hours_report', {
        p_from: bounds.from,
        p_to: bounds.to,
        p_employee_id: employeeId || null,
      }),
      supabase.rpc('rpc_hours_sessions', {
        p_from: bounds.from,
        p_to: bounds.to,
        p_employee_id: employeeId || null,
        p_limit: 500,
      }),
    ]);

    if (repRes.error) setError(repRes.error.message);
    else setReport((repRes.data as HoursReport) ?? null);

    if (sesRes.error) setError((prev) => prev || sesRes.error!.message);
    else setSessions((sesRes.data ?? []) as HoursSessionRow[]);

    setLoading(false);
  }, [bounds.from, bounds.to, employeeId, invalid]);

  useEffect(() => {
    load();
  }, [load]);

  function pickPreset(key: PresetKey) {
    setPreset(key);
    if (key === 'custom') return;
    const r = presetRange(key);
    setFromWall(r.from);
    setToWall(r.to);
  }

  function onManualChange(setter: (v: string) => void, value: string) {
    setter(value);
    setPreset('custom');
  }

  const fmt = decimal ? formatDecimalHours : formatDuration;

  /** أقصى قيمة لرسم الأعمدة اليومية */
  const maxDay = useMemo(
    () => Math.max(1, ...(report?.daily ?? []).map((d) => Number(d.hours))),
    [report]
  );

  return (
    <div className="flex flex-col gap-4">
      {/* ------------------------------ الفلاتر ------------------------------ */}
      <div className="card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => pickPreset(p.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                preset === p.id
                  ? 'bg-olive-600 text-white'
                  : 'bg-olive-100 text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label mb-1 text-[11px]" htmlFor="hr-from">
              من تاريخ / وقت
            </label>
            <input
              id="hr-from"
              type="datetime-local"
              className="input !py-1.5 text-xs"
              value={fromWall}
              max={toWall || undefined}
              onChange={(e) => onManualChange(setFromWall, e.target.value)}
            />
          </div>
          <div>
            <label className="label mb-1 text-[11px]" htmlFor="hr-to">
              إلى تاريخ / وقت
            </label>
            <input
              id="hr-to"
              type="datetime-local"
              className="input !py-1.5 text-xs"
              value={toWall}
              min={fromWall || undefined}
              onChange={(e) => onManualChange(setToWall, e.target.value)}
            />
          </div>

          {isOwner && (
            <div>
              <label className="label mb-1 text-[11px]" htmlFor="hr-emp">
                الموظف
              </label>
              <select
                id="hr-emp"
                className="input !py-1.5 text-xs"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">كل الموظفين</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-end gap-2">
            <button type="button" className="btn-secondary !py-2 text-xs" onClick={load} disabled={loading || invalid}>
              {loading ? 'جاري الحساب…' : 'تحديث'}
            </button>
            <button
              type="button"
              className="rounded-lg bg-olive-100 px-3 py-2 text-[11px] font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200"
              onClick={() => setDecimal((v) => !v)}
              title="بدّل بين «ساعة ودقيقة» والعشري"
            >
              {decimal ? 'س/د' : 'عشري'}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-olive-400">
          {bounds.fromDate && bounds.toDate ? (
            <>
              الفترة: {formatDateTimeShort(bounds.fromDate)} → {formatDateTimeShort(bounds.toDate)}
              {' · '}
              المنطقة الزمنية: القاهرة (توقيت المحل)
            </>
          ) : (
            'اختر فترة صحيحة'
          )}
        </p>

        {invalid && bounds.fromDate && bounds.toDate && (
          <Notice type="error">نهاية الفترة يجب أن تكون بعد بدايتها</Notice>
        )}
        {error && <Notice type="error">{error}</Notice>}
      </div>

      {/* ----------------------------- بطاقة الإجمالي ----------------------------- */}
      <div className="card p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-olive-400">إجمالي الساعات</p>
            <p className="mt-1 text-3xl font-extrabold text-olive-800 dark:text-olive-50">
              {report ? fmt(report.total_hours) : '—'}
            </p>
            {report && (
              <p className="mt-1 text-[11px] text-olive-400">
                {Number(report.total_hours).toFixed(2)} ساعة · {report.sessions_count} جلسة ·{' '}
                {report.total_days} يوم به عمل
                {report.open_sessions > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {' '}
                    · {report.open_sessions} جلسة مفتوحة (تُحسب حتى الآن)
                  </span>
                )}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {report && report.employees.length > 1 && (
              <div className="rounded-xl bg-olive-50 px-3 py-2 text-center dark:bg-olive-900/30">
                <p className="text-[10px] text-olive-400">متوسط/موظف</p>
                <p className="text-sm font-bold text-olive-700 dark:text-olive-200">
                  {fmt(Number(report.total_hours) / Math.max(report.employees.length, 1))}
                </p>
              </div>
            )}
            {report && report.total_days > 0 && (
              <div className="rounded-xl bg-olive-50 px-3 py-2 text-center dark:bg-olive-900/30">
                <p className="text-[10px] text-olive-400">متوسط/يوم عمل</p>
                <p className="text-sm font-bold text-olive-700 dark:text-olive-200">
                  {fmt(Number(report.total_hours) / Math.max(report.total_days, 1))}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------ التفصيل اليومي ------------------------------ */}
      {report && report.daily.length > 0 && (
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">التفصيل اليومي</h2>
            <button
              type="button"
              className="text-[11px] font-bold text-olive-500 underline"
              onClick={() => setShowDaily((v) => !v)}
            >
              {showDaily ? 'إخفاء' : 'إظهار'}
            </button>
          </div>

          {showDaily && (
            <div className="space-y-1.5">
              {report.daily.map((d) => {
                const pct = Math.max(2, (Number(d.hours) / maxDay) * 100);
                return (
                  <div key={d.day} className="flex items-center gap-2">
                    <span className="w-24 shrink-0 text-[11px] text-olive-500" dir="ltr">
                      {formatDateShort(`${d.day}T12:00:00Z`)}
                    </span>
                    <span className="w-16 shrink-0 text-[10px] text-olive-400">
                      {formatWeekday(`${d.day}T12:00:00Z`)}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-olive-100 dark:bg-olive-900/40">
                      <div
                        className="h-full rounded-full bg-olive-500 dark:bg-olive-400"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-24 shrink-0 text-end text-[11px] font-bold text-olive-700 dark:text-olive-200">
                      {fmt(d.hours)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------ حسب الموظف ------------------------------ */}
      {report && report.employees.length > 0 && (
        <div className="card overflow-x-auto p-4">
          <h2 className="mb-3 text-base font-bold text-olive-800 dark:text-olive-50">
            {report.employees.length > 1 ? 'حسب الموظف' : 'تفصيل الموظف'}
          </h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-olive-200 text-xs text-olive-500 dark:border-olive-800">
                <th className="py-2 pr-2 text-right font-semibold">الموظف</th>
                <th className="py-2 text-center font-semibold">الساعات</th>
                <th className="py-2 text-center font-semibold">الجلسات</th>
                <th className="py-2 text-center font-semibold">أول حضور</th>
                <th className="py-2 text-center font-semibold">آخر انصراف</th>
              </tr>
            </thead>
            <tbody>
              {report.employees.map((e) => (
                <tr key={e.employee_id} className="border-b border-olive-100 dark:border-olive-900/50">
                  <td className="py-2 pr-2">
                    <p className="font-bold text-olive-800 dark:text-olive-50">{e.full_name}</p>
                    <p className="text-[11px] text-olive-400">{e.job_title ?? '—'}</p>
                  </td>
                  <td className="py-2 text-center font-bold text-olive-700 dark:text-olive-200">{fmt(e.hours)}</td>
                  <td className="py-2 text-center text-olive-500">
                    {e.sessions}
                    {e.open_sessions > 0 && (
                      <span className="ms-1 text-[10px] text-amber-600 dark:text-amber-400">(مفتوحة)</span>
                    )}
                  </td>
                  <td className="py-2 text-center text-[11px] text-olive-500" dir="ltr">
                    {e.first_in ? formatDateTimeShort(e.first_in) : '—'}
                  </td>
                  <td className="py-2 text-center text-[11px] text-olive-500" dir="ltr">
                    {e.last_out ? formatDateTimeShort(e.last_out) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ------------------------------ سجل الجلسات ------------------------------ */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">سجل الجلسات</h2>
            <p className="text-[11px] text-olive-400">
              الجلسات المقصوصة على حدود الفترة · «مفتوحة» = لم يُسجَّل انصراف بعد
            </p>
          </div>
          <button
            type="button"
            className="text-[11px] font-bold text-olive-500 underline"
            onClick={() => setShowSessions((v) => !v)}
          >
            {showSessions ? 'إخفاء' : `إظهار (${sessions.length})`}
          </button>
        </div>

        {showSessions &&
          (sessions.length === 0 ? (
            <p className="py-6 text-center text-sm text-olive-400">لا توجد جلسات في هذه الفترة</p>
          ) : (
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-olive-50 dark:bg-olive-950">
                  <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                    <th className="py-2 pr-2 text-right font-semibold">الموظف</th>
                    <th className="py-2 text-center font-semibold">الحضور</th>
                    <th className="py-2 text-center font-semibold">الانصراف</th>
                    <th className="py-2 text-center font-semibold">الساعات</th>
                    <th className="py-2 text-center font-semibold">ملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.session_id} className="border-b border-olive-100 dark:border-olive-900/50">
                      <td className="py-1.5 pr-2 text-olive-700 dark:text-olive-200">{s.full_name ?? '—'}</td>
                      <td className="py-1.5 text-center text-olive-500" dir="ltr">
                        {formatDateTimeShort(s.check_in)}
                      </td>
                      <td className="py-1.5 text-center text-olive-500" dir="ltr">
                        {s.check_out ? formatDateTimeShort(s.check_out) : '—'}
                      </td>
                      <td className="py-1.5 text-center font-bold text-olive-700 dark:text-olive-200">
                        {fmt(s.hours)}
                      </td>
                      <td className="py-1.5 text-center">
                        {s.is_open ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                            مفتوحة
                          </span>
                        ) : s.clipped ? (
                          <span
                            className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
                            title="الجلسة بدأت قبل الفترة أو انتهت بعدها — يُحسب الجزء الواقع داخلها فقط"
                          >
                            مقصوصة
                          </span>
                        ) : (
                          <span className="text-[10px] text-olive-300">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </div>

      {report && report.total_hours === 0 && (
        <p className="text-center text-xs text-olive-400">
          لا ساعات مسجّلة في هذه الفترة — جرّب توسيع النطاق أو اختيار موظف آخر
        </p>
      )}
    </div>
  );
}
