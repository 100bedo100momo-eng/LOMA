// صفحة تشغيلية مؤقتة لتشخيص دخول Loma — اختبار شامل:
// هل GoTrue (admin API) يرى الحسابات؟ هل getUserById/updateUserById يعملان؟
// وهل createUser + sign-in يعملان لحساب جديد؟ تُزال بعد الإصلاح.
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
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const admin = createClient(url, svcKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const out: { k: string; v: string }[] = [];
  out.push({ k: 'svc_key_len', v: String(svcKey.length) });

  // 1) هل admin يرى مستخدماً معروفاً بالرقم id؟
  const gOwner = await (admin.auth.admin as unknown as {
    getUserById: (id: string) => Promise<{ error: { message: string } | null; data: { user: { email: string } | null } }>;
  }).getUserById('5072f73c-89e2-4689-847a-97429c921a99');
  out.push({
    k: 'admin.getUserById(owner)',
    v: gOwner.error ? `ERR: ${gOwner.error.message}` : `OK email=${gOwner.data?.user?.email ?? 'null'}`,
  });

  // 2) لكل حساب: resolve -> signIn(قبل) -> getUserById -> updateUserById -> signIn(بعد)
  for (const t of TESTS) {
    const { data: resolved, error: resolveError } = await anon.rpc('rpc_login_resolve', {
      p_login_no: t.login,
    });
    const row = Array.isArray(resolved) && resolved.length > 0 ? (resolved[0] as { email: string; user_id: string }) : null;
    const email = row?.email ?? null;
    const uid = row?.user_id ?? null;

    const before = email
      ? await anon.auth.signInWithPassword({ email, password: t.pw })
      : { error: { message: `no_email (${resolveError?.message ?? '?'})` }, data: null };

    const g = uid
      ? await (admin.auth.admin as unknown as {
          getUserById: (id: string) => Promise<{ error: { message: string } | null; data: { user: { email: string } | null } }>;
        }).getUserById(uid)
      : { error: { message: 'no_uid' }, data: null };

    const resetRes = uid
      ? await (admin.auth.admin as unknown as {
          updateUserById: (id: string, attrs: { password: string }) => Promise<{ error: { message: string } | null }>;
        }).updateUserById(uid, { password: t.pw })
      : { error: { message: 'no_uid' } };

    const after = email
      ? await anon.auth.signInWithPassword({ email, password: t.pw })
      : { error: { message: 'no_email' }, data: null };

    out.push({ k: `[${t.login}] email`, v: String(email) });
    out.push({ k: `[${t.login}] uid`, v: String(uid) });
    out.push({ k: `[${t.login}] before`, v: before.error ? `ERR ${before.error.message}` : 'OK' });
    out.push({ k: `[${t.login}] getUserById`, v: g.error ? `ERR ${g.error.message}` : `OK ${g.data?.user?.email ?? ''}` });
    out.push({ k: `[${t.login}] reset`, v: resetRes.error ? `ERR ${resetRes.error.message}` : 'reset_ok' });
    out.push({
      k: `[${t.login}] after`,
      v: after.error ? `ERR ${after.error.message}` : `OK session=${!!after.data?.session}`,
    });
  }

  // 3) اختبار createUser + sign-in لحساب جديد (لتأكيد أن admin API + sign-in يعملان)
  const testEmail = `diag-${Date.now()}@loma.local`;
  const cu = await (admin.auth.admin as unknown as {
    createUser: (attrs: { email: string; password: string; email_confirmed_at: string }) => Promise<{ error: { message: string } | null }>;
  }).createUser({ email: testEmail, password: '1234', email_confirmed_at: new Date().toISOString() });
  out.push({ k: 'createUser', v: cu.error ? `ERR ${cu.error.message}` : `OK ${testEmail}` });
  const cuSign = await anon.auth.signInWithPassword({ email: testEmail, password: '1234' });
  out.push({
    k: 'createUser.signIn',
    v: cuSign.error ? `ERR ${cuSign.error.message}` : `OK session=${!!cuSign.data?.session}`,
  });

  return (
    <html lang="ar">
      <head>
        <meta charSet="utf-8" />
        <title>loma diag</title>
      </head>
      <body style={{ fontFamily: 'monospace' }}>
        <h1>loma diag (comprehensive)</h1>
        {out.map((o, i) => (
          <div key={i} style={{ margin: '4px 0' }}>
            <span style={{ display: 'inline-block', minWidth: 260 }}>{esc(o.k)}:</span> {esc(o.v)}
          </div>
        ))}
      </body>
    </html>
  );
}
