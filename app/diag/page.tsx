// صفحة تشخيص مؤقتة — تُبقي مفتوحة لاختبار تدفق الدخول الحي
// (rpc_login_resolve -> signInWithPassword) لكل حساب تجريبي.
// تُزال بعد التأكد من عمل الدخول.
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
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const out: { k: string; v: string }[] = [];

  for (const t of TESTS) {
    // 1) تحويل رقم الدخول إلى البريد (كما يفعل صفحة الدخول)
    const { data: resolved, error: resolveError } = await anon.rpc('rpc_login_resolve', {
      p_login_no: t.login,
    });
    const row = Array.isArray(resolved) && resolved.length > 0 ? (resolved[0] as { email: string; user_id: string }) : null;
    const email = row?.email ?? null;

    out.push({ k: `[${t.login}] rpc_raw`, v: JSON.stringify(resolved) });
    out.push({ k: `[${t.login}] rpc_err`, v: resolveError ? String(resolveError.message) : 'none' });
    out.push({ k: `[${t.login}] email`, v: String(email) });

    // 2) الدخول بالبريد + كلمة المرور (كما تفعل صفحة الدخول)
    const signIn = email
      ? await anon.auth.signInWithPassword({ email, password: t.pw })
      : { error: { message: 'no_email' }, data: null };

    out.push({
      k: `[${t.login}] signIn`,
      v: signIn.error
        ? `ERR ${signIn.error.message}`
        : `OK session=${!!signIn.data?.session}`,
    });
  }

  return (
    <html lang="ar">
      <head>
        <meta charSet="utf-8" />
        <title>loma diag — login flow</title>
      </head>
      <body style={{ fontFamily: 'monospace' }}>
        <h1>loma diag (login flow)</h1>
        {out.map((o, i) => (
          <div key={i} style={{ margin: '4px 0' }}>
            <span style={{ display: 'inline-block', minWidth: 200 }}>{esc(o.k)}:</span> {esc(o.v)}
          </div>
        ))}
      </body>
    </html>
  );
}
