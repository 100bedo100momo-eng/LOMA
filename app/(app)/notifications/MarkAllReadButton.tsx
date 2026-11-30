'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { markNotificationsReadAction } from '@/lib/actions';
import { SubmitButton } from '@/components/ui';

/** زر تعليم كل الإشعارات كمقروءة */
export function MarkAllReadButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const markAll = async () => {
    setLoading(true);
    setError('');
    try {
      await markNotificationsReadAction();
      router.refresh();
    } catch (e) {
      setError((e as Error).message || 'فشل التحديث');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <SubmitButton type="button" loading={loading} onClick={markAll} disabled={disabled}>
        تعليم الكل كمقروء
      </SubmitButton>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
