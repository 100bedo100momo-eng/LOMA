'use client';

import { useEffect } from 'react';
import { touchPresenceAction } from '@/lib/actions';

/**
 * نبضة حضور: تُحدّث «آخر ظهور» و«آخر صفحة» للمستخدم الحالي.
 * تعمل عند تغيير الصفحة وكل ٤٥ ثانية — ولا تُظهر أي شيء على الشاشة.
 */
export function PresenceHeartbeat({ enabled, path }: { enabled: boolean; path: string }) {
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    const ping = () => {
      if (cancelled) return;
      void touchPresenceAction(path).catch(() => undefined);
    };

    ping();
    const timer = setInterval(ping, 45000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') ping();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, path]);

  return null;
}
