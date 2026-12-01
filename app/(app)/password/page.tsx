'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { changePasswordAction } from '@/lib/actions';
import { Notice, SubmitButton } from '@/components/ui';

/** تغيير كلمة مرور الحساب المسجّل حالياً */
export default function PasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (next !== confirm) {
      setError('كلمتا المرور الجديدتان غير متطابقتين');
      return;
    }
    if (next.length < 4) {
      setError('كلمة المرور الجديدة 4 خانات على الأقل');
      return;
    }
    setLoading(true);
    try {
      await changePasswordAction({ current, next });
      setSuccess('تم تغيير كلمة المرور بنجاح — استخدمها في تسجيل الدخول القادم');
      setCurrent('');
      setNext('');
      setConfirm('');
      router.refresh();
    } catch (err) {
      setError((err as Error).message || 'فشل تغيير كلمة المرور');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">تغيير كلمة المرور</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">
          اختر رقماً سرياً من 4 أرقام أو كلمة مرور أطول — تُستخدم للدخول برقم حسابك
        </p>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      <form onSubmit={submit} className="card flex flex-col gap-3 p-5">
        <div>
          <label className="label" htmlFor="currentPassword">
            كلمة المرور الحالية
          </label>
          <input
            id="currentPassword"
            type="password"
            className="input"
            inputMode="numeric"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="newPassword">
            كلمة المرور الجديدة
          </label>
          <input
            id="newPassword"
            type="password"
            className="input"
            inputMode="numeric"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
            minLength={4}
          />
        </div>
        <div>
          <label className="label" htmlFor="confirmPassword">
            تأكيد كلمة المرور الجديدة
          </label>
          <input
            id="confirmPassword"
            type="password"
            className="input"
            inputMode="numeric"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={4}
          />
        </div>
        <SubmitButton type="submit" loading={loading} className="mt-1">
          حفظ كلمة المرور
        </SubmitButton>
      </form>

      <p className="text-center text-xs text-olive-400">
        المالك يقدر أيضاً يعيد ضبط كلمة مرور أي مستخدم من صفحة «المستخدمون».
      </p>
    </div>
  );
}
