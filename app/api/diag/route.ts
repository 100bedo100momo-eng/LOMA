// مسار تشغيلي مؤقت لتشخيص دخول Loma — يُخرِج نتيجة الدخول كـ HTML نصي
// لسهولة الاستدعاء. يُزال بعد الإصلاح.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

function esc(s: unknown) {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );
}

export async function GET(req: NextRequest) {
  const loginNo = req.nextUrl.searchParams.get('login') ?? '';
  const password = req.nextUrl.searchParams.get('pw') ?? '';

  // عميل anon بسيط (صالح للخادم) — بدون حفظ session
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const parts: string[] = [];

  const { data: resolved, error: resolveError } = await supabase.rpc('rpc_login_resolve', {
    p_login_no: loginNo,
  });
  parts.push(`<p>resolve_error: ${esc(resolveError?.message ?? null)}</p>`);
  parts.push(`<p>resolved: ${esc(JSON.stringify(resolved))}</p>`);

  const email = resolved && Array.isArray(resolved) && resolved.length > 0
    ? resolved[0].email
    : null;
  parts.push(`<p>email: ${esc(email)}</p>`);

  if (!email) {
    parts.push('<h2>RESULT: no_email</h2>');
    return new NextResponse(parts.join('\n'), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }

  const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  parts.push(
    `<p>signin_error: ${esc(
      signInError ? `${signInError.status} ${signInError.message}` : null,
    )}</p>`,
  );
  parts.push(
    `<p>signin_data: ${esc(
      signInData
        ? `user=${signInData.user?.email} session=${!!signInData.session}`
        : null,
    )}</p>`,
  );
  parts.push(`<h2>RESULT: ${signInError ? 'FAIL' : 'SUCCESS'}</h2>`);

  return new NextResponse(parts.join('\n'), {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}
