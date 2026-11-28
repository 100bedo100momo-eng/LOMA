// صفحة تشغيلية مؤقتة لتشخيص دخول Loma — تُجري اختبار sign-in فعليّاً على
// الخادم، ثم تعيد تعيين كلمة المرور عبر GoTrue admin API وتُعيد الاختبار.
// تُزال بعد الإصلاح.
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

function esc(s: unknown) {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );
}

const TESTS = [
  { login: '1001', pw: '1234' },
  { login: '1002', pw: '1234' },
  { login: '1003', pw: '1234' },
];

type SignInResult = {
  data: { session: unknown } | null;
  error: { status: number; message: string } | null;
};

function norm(r: Awaited<ReturnType<ReturnType<typeof createClient>['auth']['signInWithPassword']>>): SignInResult {
  return {
    data: r.data ? { session: r.data.session } : null,
    error: r.error ? { status: r.error.status ?? 0, message: r.error.message } : null,
  };
}

export default async function DiagPage() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const results = [];
  for (const t of TESTS) {
    // 1) تحويل الرقم إلى بريد
    const { data: resolved, error: resolveError } = await anon.rpc('rpc_login_resolve', {
      p_login_no: t.login,
    });
    const email = resolved && Array.isArray(resolved) && resolved.length > 0
      ? resolved[0].email
      : null;

    // 2) محاولة sign-in كما هو (قبل إعادة التعيين)
    const before = email
      ? norm(await anon.auth.signInWithPassword({ email, password: t.pw }))
      : { data: null, error: { status: 0, message: `no_email (${resolveError?.message ?? '?'})` } };

    // 3) إعادة تعيين كلمة المرور عبر GoTrue admin API (يُولِّد hash متوافقاً)
    let resetMsg = 'not_attempted';
    if (email) {
      // احصل على id من auth.users عبر service role
      const { data: uData, error: uErr } = await admin
        .from('auth.users')
        .select('id,email')
        .eq('email', email)
        .maybeSingle();
      const uid = (uData as { id?: string } | null)?.id;
      if (uid) {
        const { error: resetError } = await admin.auth.admin.updateUserById(uid, {
          password: t.pw,
        });
        resetMsg = resetError ? `reset_err: ${resetError.message}` : 'reset_ok';
      } else {
        resetMsg = `no_user (${uErr?.message ?? '?'})`;
      }
    }

    // 4) محاولة sign-in بعد إعادة التعيين
    const after = email
      ? norm(await anon.auth.signInWithPassword({ email, password: t.pw }))
      : { data: null, error: { status: 0, message: 'no_email' } };

    results.push({
      login: t.login,
      email,
      beforeError: before.error ? `${before.error.status} ${before.error.message}` : 'OK',
      beforeSession: !!before.data,
      reset: resetMsg,
      afterError: after.error ? `${after.error.status} ${after.error.message}` : 'OK',
      afterSession: !!after.data,
    });
  }

  return (
    <html lang="ar">
      <head>
        <meta charSet="utf-8" />
        <title>loma diag</title>
      </head>
      <body style={{ fontFamily: 'monospace' }}>
        <h1>loma diag (reset via GoTrue admin API)</h1>
        {results.map((r) => (
          <div key={r.login} style={{ margin: '10px 0', padding: 8, border: '1px solid #ccc' }}>
            <div dangerouslySetInnerHTML={{ __html: `<b>login ${esc(r.login)}</b> → ${esc(r.email)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `before: ${esc(r.beforeError)} session=${esc(r.beforeSession)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `reset: ${esc(r.reset)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `after: ${esc(r.afterError)} session=${esc(r.afterSession)}` }} />
            <div dangerouslySetInnerHTML={{
              __html: `<b style="color:${r.afterSession ? 'green' : 'red'}">FINAL: ${r.afterSession ? 'SUCCESS' : 'FAIL'}</b>`,
            }} />
          </div>
        ))}
      </body>
    </html>
  );
}
