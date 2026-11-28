import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

/**
 * عميل Supabase للسيرفر (الـ Server Components و Server Actions).
 * يمرّر جلسات الـ cookies بشكل آمن — لا يُستخدم أبداً في كود العميل.
 */
export const supabaseServer = createServerClient(
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  {
    cookies: {
      async getAll() {
        return (await cookies()).getAll();
      },
      async setAll(cookiesToSet) {
        const cookieStore = await cookies();
        for (const { name, value, options } of cookiesToSet) {
          cookieStore.set(name, value, options);
        }
      },
    },
  }
);
