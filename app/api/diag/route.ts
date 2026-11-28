// مسار تشغيلي مؤقت لتشخيص دخول Loqa — يُرجَع التفاصيل الداخلية لتحديد
// سبب رفض GoTrue لكلمة المرور. يُزال بعد الإصلاح.
import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase/client';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const loginNo = req.nextUrl.searchParams.get('login') ?? '';
  const password = req.nextUrl.searchParams.get('pw') ?? '';

  const steps: Record<string, unknown> = {};

  const { data: resolved, error: resolveError } = await supabase.rpc('rpc_login_resolve', {
    p_login_no: loginNo,
  });
  steps.resolve = { error: resolveError?.message ?? null, resolved };

  const email = resolved && Array.isArray(resolved) && resolved.length > 0
    ? resolved[0].email
    : null;
  steps.email = email;

  if (!email) {
    return NextResponse.json({ steps, ok: false, reason: 'no_email' });
  }

  const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  steps.signIn = {
    error: signInError ? { status: signInError.status, message: signInError.message } : null,
    data: signInData
      ? { user: { id: signInData.user?.id, email: signInData.user?.email }, session: !!signInData.session }
      : null,
  };

  return NextResponse.json({ steps, ok: !signInError });
}
