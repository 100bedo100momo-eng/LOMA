'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loginNo, setLoginNo] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const errorParam = searchParams.get('error');
  useEffect(() => {
    if (errorParam === 'disabled') setError('الحساب معطل — راجع المالك');
  }, [errorParam]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    // تحويل رقم الدخول إلى البريد الداخلي (لا يظهر للستخدم) ثم الدخول به
    const { data, error: resolveError } = await supabase.rpc('rpc_login_resolve', {
      p_login_no: loginNo.trim(),
    });
    if (resolveError) {
      setLoading(false);
      setError('حدث خطأ — حاول مرة أخرى');
      return;
    }
    const email = data && data.length > 0 ? data[0].email : null;
    if (!email) {
      setLoading(false);
      setError('رقم الدخول غير موجود');
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (signInError) {
      setError(
        signInError.message === 'Invalid login credentials'
          ? 'رقم الدخول أو كلمة المرور غير صحيحة'
          : signInError.message
      );
      return;
    }
    router.push('/');
    router.refresh();
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-olive-50 p-4 dark:bg-olive-950">
      <div className="card w-full max-w-sm p-7">
        <div className="mb-6 flex flex-col items-center gap-2">
          <img
            src="/logo.jpg"
            alt="لوما"
            className="h-16 w-16 rounded-2xl shadow-md"
          />
          <h1 className="text-2xl font-extrabold tracking-tight text-olive-800 dark:text-olive-50">
            لوما
          </h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">نظام إدارة محل مخللات</p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="label" htmlFor="loginNo">
              رقم الدخول
            </label>
            <input
              id="loginNo"
              type="text"
              inputMode="numeric"
              required
              autoComplete="username"
              className="input"
              value={loginNo}
              onChange={(e) => setLoginNo(e.target.value)}
              placeholder="1001"
            />
          </div>
          <div>
            <label className="label" htmlFor="password">
              كلمة المرور
            </label>
            <input
              id="password"
              type="password"
              inputMode="numeric"
              minLength={4}
              required
              autoComplete="current-password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading && <span className="spinner" />}
            {loading ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-olive-500 dark:text-olive-400">
          حسابات تجريبية: <span className="font-semibold">1001</span> مالك ·{" "}
          <span className="font-semibold">1002</span> بائع ·{" "}
          <span className="font-semibold">1003</span> أمين مخزن
          <br />
          كلمة المرور: <span className="font-bold text-olive-700 dark:text-olive-300">1234</span>
        </p>
      </div>

      <div className="text-center">
        <p className="font-serif text-sm italic tracking-wide text-olive-600/80 dark:text-olive-300/70">
          Powered by&nbsp;
          <span className="font-bold not-italic text-olive-700 dark:text-olive-200">Bodo</span>
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-olive-50 dark:bg-olive-950"><span className="spinner" /></div>}>
      <LoginForm />
    </Suspense>
  );
}
