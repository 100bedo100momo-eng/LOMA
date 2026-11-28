'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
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
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      setError(
        error.message === 'Invalid login credentials' ? 'بريد أو كلمة مرور غير صحيحة' : error.message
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
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-olive-600 text-2xl font-black text-white shadow-md">
            لو
          </span>
          <h1 className="text-2xl font-extrabold tracking-tight text-olive-800 dark:text-olive-50">
            لوما
          </h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">نظام إدارة محل مخللات</p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="label" htmlFor="email">
              البريد الإلكتروني
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
            />
          </div>
          <div>
            <label className="label" htmlFor="password">
              كلمة المرور
            </label>
            <input
              id="password"
              type="password"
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
          حسابات تجريبية: owner@loma.local · seller@loma.local · storekeeper@loma.local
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
