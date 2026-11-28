// مسار تشغيلي مؤقت لتشخيص دخول Loma — يُخرِج نتيجة الدخول كـ HTML نصي
// لسهولة الاستدعاء. يُزال بعد الإصلاح.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function esc(s: unknown) {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );
}

function out(parts: string[]) {
  const body = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>loma diag</title></head><body><h1>loma diag</h1>${parts.join('<br>')}</body></html>`;
  return new NextResponse(body, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

export async function GET(req: NextRequest) {
  const parts: string[] = [];
  try {
    const loginNo = req.nextUrl.searchParams.get('login') ?? '';
    const password = req.nextUrl.searchParams.get('pw') ?? '';
    parts.push(`<p>login=${esc(loginNo)} pw_len=${esc(password.length)}</p>`);

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    parts.push(`<p>url=${esc(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'NONE')}</p>`);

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
      return out(parts);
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
  } catch (e) {
    parts.push(`<h2>EXCEPTION: ${esc((e as Error)?.message ?? String(e))}</h2>`);
    parts.push(`<pre>${esc((e as Error)?.stack ?? '')}</pre>`);
  }
  return out(parts);
}
