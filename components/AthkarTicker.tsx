'use client';

import { ATHKAR } from '@/lib/athkar';

/**
 * شريط أذكار متحرك أعلى المحتوى (لا يظهر في الطباعة).
 * - الحركة CSS فقط (translateX) بدون جافاسكربت أثناء التشغيل → خفيف على الموبايل.
 * - يتوقف عند مرور الماوس أو التركيز بلوحة المفاتيح.
 * - لمن يفضّل تقليل الحركة (prefers-reduced-motion): الحركة تتوقف ويصبح الشريط قابلًا للسحب أفقيًا.
 * - النسخة الثانية من القائمة مخفية عن قارئ الشاشة (تكرار بصري فقط).
 */
export function AthkarTicker() {
  return (
    <div
      className="no-print border-b border-olive-200/60 bg-olive-50/80 dark:border-olive-900/60 dark:bg-olive-900/20"
      role="complementary"
      aria-label="شريط أذكار"
    >
      <div className="athkar-marquee group relative flex overflow-hidden">
        <div className="athkar-track flex w-max items-center gap-6 py-2 pl-6">
          <span className="sr-only">
            أذكار: {ATHKAR.map((d) => d.text).join(' — ')}
          </span>
          {ATHKAR.map((dhikr) => (
            <span
              key={dhikr.text}
              aria-hidden="true"
              className="flex shrink-0 items-center gap-6 whitespace-nowrap text-xs font-medium text-olive-700 dark:text-olive-200"
            >
              <span>{dhikr.text}</span>
              <span className="text-[10px] text-olive-400 dark:text-olive-500">۞</span>
            </span>
          ))}
          {ATHKAR.map((dhikr) => (
            <span
              key={`dup-${dhikr.text}`}
              aria-hidden="true"
              className="flex shrink-0 items-center gap-6 whitespace-nowrap text-xs font-medium text-olive-700 dark:text-olive-200"
            >
              <span>{dhikr.text}</span>
              <span className="text-[10px] text-olive-400 dark:text-olive-500">۞</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
