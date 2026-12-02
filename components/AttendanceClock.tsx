'use client';

import { useEffect, useState } from 'react';
import { formatClock } from '@/lib/format';

/**
 * ساعة حيّة بتوقيت القاهرة — تُعرض بجانب أزرار الحضور/الانصراف
 * حتى يعرف الموظف التوقيت الذي سيُسجَّل عليه الضغط.
 */
export function AttendanceClock({
  label = 'التوقيت الآن',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xl bg-olive-100 px-2.5 py-1 text-xs font-bold tabular-nums text-olive-700 dark:bg-olive-900/40 dark:text-olive-200 ${className}`}
      title="التوقيت المستخدم في تسجيل الحضور والانصراف (بتوقيت القاهرة)"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
      <span className="text-olive-500 dark:text-olive-400">{label}</span>
      <span>{now ? formatClock(now) : '—'}</span>
    </span>
  );
}
