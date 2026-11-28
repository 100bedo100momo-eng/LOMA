// صفحة تشغيلية مؤقتة لتشخيص دخول Loma — تُجري اختبار sign-in فعليّاً على
// الخادم وتُعرض النتيجة كـ HTML. تُزال بعد الإصلاح.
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

export default async function DiagPage() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const results = [];
  for (const t of TESTS) {
    const { data: resolved, error: resolveError } = await supabase.rpc('rpc_login_resolve', {
      p_login_no: t.login,
    });
    const email = resolved && Array.isArray(resolved) && resolved.length > 0
      ? resolved[0].email
      : null;
    const { data: signInData, error: signInError } = email
      ? await supabase.auth.signInWithPassword({ email, password: t.pw })
      : { data: null, error: { status: 0, message: `no_email (${resolveError?.message ?? '?'})` } };
    results.push({
      login: t.login,
      email,
      resolveError: resolveError?.message ?? null,
      signInError: signInError ? `${signInError.status} ${signInError.message}` : null,
      session: signInData ? !!signInData.session : false,
      ok: !signInError,
    });
  }

  return (
    <html lang="ar">
      <head>
        <meta charSet="utf-8" />
        <title>loma diag</title>
      </head>
      <body style={{ fontFamily: 'monospace' }}>
        <h1>loma diag</h1>
        {results.map((r) => (
          <div key={r.login} style={{ margin: '8px 0', padding: 8, border: '1px solid #ccc' }}>
            <div dangerouslySetInnerHTML={{ __html: `<b>login ${esc(r.login)}</b> → email ${esc(r.email)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `resolve_error: ${esc(r.resolveError)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `signin_error: ${esc(r.signInError)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `session: ${esc(r.session)}` }} />
            <div dangerouslySetInnerHTML={{ __html: `<b style="color:${r.ok ? 'green' : 'red'}">RESULT: ${r.ok ? 'SUCCESS' : 'FAIL'}</b>` }} />
          </div>
        ))}
      </body>
    </html>
  );
}
