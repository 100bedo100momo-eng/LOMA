'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveDailyReportAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { SubmitButton } from '@/components/ui';

/**
 * أزرار حفظ التقارير في الجدول الاسترجاعي:
 * - «حفظ يومية اليوم» ينشئ/يحدّث لقطة اليوم (المالك).
 * - «حفظ الورديات» يحفظ لقطة لكل وردية مغلقة اليوم.
 */
export function SaveReportButtons({
  shifts,
}: {
  shifts: Array<{ id: string; label: string }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [, startTransition] = useTransition();

  const saveDaily = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await saveDailyReportAction({ day: null, note: null });
      setMsg('تم حفظ لقطة اليومية في الجدول الاسترجاعي ✓');
      startTransition(() => router.refresh());
    } catch (e) {
      setErr(e instanceof ActionError ? e.message : 'فشل حفظ التقرير');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-olive-800 dark:text-olive-100">حفظ التقارير (استرجاعي)</p>
          <p className="text-xs text-olive-500 dark:text-olive-400">
            لقطة ثابتة من أرقام اليوم — تبقى كما هي حتى لو تغيّرت البيانات لاحقاً
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SubmitButton loading={busy} onClick={saveDaily}>
            حفظ يومية اليوم
          </SubmitButton>
        </div>
      </div>

      {shifts.length > 0 && (
        <p className="text-xs text-olive-500 dark:text-olive-400">
          {shifts.length} وردية اليوم — تُحفظ لقطتها تلقائياً عند التسليم
        </p>
      )}
      {msg && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          {msg}
        </p>
      )}
      {err && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          {err}
        </p>
      )}
    </div>
  );
}
