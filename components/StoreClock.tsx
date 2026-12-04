'use client';

import { useEffect, useState } from 'react';
import { storeParts } from '@/lib/format';

/**
 * ساعة المحل الحيّة — تعرض وقت القاهرة بالضبط بغضّ النظر عن منطقة جهاز المستخدم
 * أو منطقة السيرفر. تبدأ بالتوقيت المحلي للتجنّب التام لخطأ الترطيب (hydration)،
 * ثم تتزامن مع توقيت المحل فور التركيب وتتحرك كل ثانية.
 */
export function StoreClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!now) return null;

  const p = storeParts(now);
  if (!p) return null;

  // 12 ساعة عربي: 18 → ٦ م
  const hour24 = Number(p.hour);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const meridiem = hour24 >= 12 ? 'م' : 'ص';
  const [h, m, s] = [hour12, p.minute, p.second].map((v) => String(v).padStart(2, '0'));

  return (
    <span
      className="hidden items-center gap-1.5 rounded-xl border border-olive-200 px-2.5 py-1.5 text-xs font-bold tabular-nums text-olive-700 dark:border-olive-800 dark:text-olive-200 sm:inline-flex"
      title="توقيت المحل — القاهرة"
      aria-label="توقيت المحل الحالي"
    >
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
      <span dir="ltr">
        {h}:{m}:{s}
      </span>
      <span>{meridiem}</span>
      <span className="font-normal text-olive-400">القاهرة</span>
    </span>
  );
}
