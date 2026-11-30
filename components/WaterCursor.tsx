'use client';

import { useEffect, useRef } from 'react';

/**
 * مؤشر ماوس متحرك على شكل قطرة مياه:
 *  - قطرة صغيرة تتبع المؤشر بحركة ناعمة (مع ذيل مائي).
 *  - كل ٣٠ ثانية تنقط نقطة ماء من مكان المؤشر للأسفل مع موجة صغيرة.
 *  - عند الضغط: موجة (Ripple) صغيرة.
 * لا يعمل على الأجهزة اللمسية ولا عند تفعيل «تقليل الحركة».
 */
export function WaterCursor() {
  const dotRef = useRef<HTMLDivElement | null>(null);
  const haloTarget = useRef({ x: 0, y: 0 });
  const haloTarget2 = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reduceMotion) return;

    const dot = dotRef.current;
    if (!dot) return;

    let raf = 0;
    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    let tx = x;
    let ty = y;

    const onMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      haloTarget.current = { x: tx, y: ty };
      dot.style.opacity = '1';
    };

    const onLeave = () => {
      dot.style.opacity = '0';
    };

    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    const tick = () => {
      x = lerp(x, tx, 0.28);
      y = lerp(y, ty, 0.28);
      haloTarget2.current = {
        x: lerp(haloTarget2.current.x || tx, tx, 0.12),
        y: lerp(haloTarget2.current.y || ty, ty, 0.12),
      };
      dot.style.transform = `translate3d(${x - 9}px, ${y - 9}px, 0)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    // ===== نقطة الماء =====
    const spawnDrop = (cx: number, cy: number) => {
      const drop = document.createElement('span');
      drop.className = 'water-drop';
      drop.style.left = `${cx}px`;
      drop.style.top = `${cy}px`;
      document.body.appendChild(drop);

      const ripple = document.createElement('span');
      ripple.className = 'water-ripple';
      ripple.style.left = `${cx}px`;
      ripple.style.top = `${cy + 46}px`;
      document.body.appendChild(ripple);

      window.setTimeout(() => {
        drop.remove();
        ripple.remove();
      }, 1400);
    };

    // نقطة كل ٣٠ ثانية (وأول نقطة بعد ٣ ثوانٍ للترحيب)
    const firstDrop = window.setTimeout(() => spawnDrop(tx, ty), 3000);
    const dropTimer = window.setInterval(() => spawnDrop(tx, ty), 30000);

    const onDown = (e: PointerEvent) => {
      const ring = document.createElement('span');
      ring.className = 'water-click-ripple';
      ring.style.left = `${e.clientX}px`;
      ring.style.top = `${e.clientY}px`;
      document.body.appendChild(ring);
      window.setTimeout(() => ring.remove(), 700);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('mouseleave', onLeave);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(firstDrop);
      clearInterval(dropTimer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  return (
    <div ref={dotRef} className="water-cursor no-print" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18">
        <defs>
          <radialGradient id="waterDropGrad" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#d8f3ff" />
            <stop offset="55%" stopColor="#59b6f5" />
            <stop offset="100%" stopColor="#1d76c9" />
          </radialGradient>
        </defs>
        <path
          d="M12 2.5c3.2 4.1 6.5 7.6 6.5 11.2a6.5 6.5 0 0 1-13 0C5.5 10.1 8.8 6.6 12 2.5z"
          fill="url(#waterDropGrad)"
          stroke="rgba(255,255,255,.75)"
          strokeWidth="0.8"
        />
      </svg>
    </div>
  );
}
