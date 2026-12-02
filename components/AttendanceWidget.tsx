'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { punchMyAttendanceAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { formatClock, formatTime } from '@/lib/format';
import type { MyAttendance } from '@/lib/types';

/**
 * زر الحضور والغياب في الشريط العلوي — للموظف المرتبط بحساب دخول.
 * - ساعة حيّة بتوقيت القاهرة تُبيّن التوقيت الذي سيُسجَّل عند الضغط.
 * - عرض توقيتَي الدخول والخروج المسجّلين اليوم.
 * - لا يظهر شيء لمن ليس له ملف موظف أو غير مربوط بحساب.
 */
export function AttendanceWidget() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [row, setRow] = useState<MyAttendance | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('rpc_my_attendance');
    if (rpcError) return; // مستخدم غير مرتبط أو لا صلاحية — لا نعرض شيئاً
    const first = (data as MyAttendance[] | null)?.[0] ?? null;
    setRow(first);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!row) return null;

  // يدعم عدة جلسات في اليوم: الحالة تُقرأ من الجلسة المفتوحة نفسها (0015)
  const open = Boolean(row.open_session ?? (row.check_in && !row.check_out));
  const cold = !row.check_in && !open;
  const hours = Number(row.today_hours ?? row.hours ?? 0);
  const sessions = Number(row.sessions_count ?? (row.check_in ? 1 : 0));

  const punch = (action: 'in' | 'out') => {
    setError('');
    startTransition(async () => {
      try {
        await punchMyAttendanceAction({ action });
        await load();
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل الحضور');
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-0.5">
      <div className="flex items-center gap-1.5">
        {cold ? (
          <button
            type="button"
            onClick={() => punch('in')}
            disabled={pending}
            className="rounded-xl bg-green-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-green-700 disabled:opacity-50"
            title={`يسجّل حضورك بتوقيت ${now ? formatClock(now) : '—'}`}
          >
            حضور {now ? formatTime(now) : ''}
          </button>
        ) : open ? (
          <button
            type="button"
            onClick={() => punch('out')}
            disabled={pending}
            className="rounded-xl bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-50"
            title={`يسجّل انصرافك بتوقيت ${now ? formatClock(now) : '—'}`}
          >
            انصراف {now ? formatTime(now) : ''}
          </button>
        ) : (
          <span className="rounded-xl bg-green-100 px-2.5 py-1.5 text-xs font-bold text-green-700 dark:bg-green-900/40 dark:text-green-300">
            تم حضورك اليوم{hours > 0 ? ` · ${hours.toFixed(1)} س` : ''}
          </span>
        )}
      </div>
      <span className="text-[10px] font-semibold tabular-nums text-olive-500 dark:text-olive-400">
        {row.check_in ? `دخول ${formatTime(row.check_in)}` : 'لم تسجّل دخول اليوم'}
        {row.check_out ? ` · خروج ${formatTime(row.check_out)}` : ''}
        {sessions > 1 ? ` · ${sessions} جلسات` : ''}
        {hours > 0 ? ` · ${hours.toFixed(1)} س` : ''}
      </span>
      {error && <span className="text-[10px] font-semibold text-red-600 dark:text-red-400">{error}</span>}
    </div>
  );
}
