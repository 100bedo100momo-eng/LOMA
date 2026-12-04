import 'server-only';
import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

function makeServerClient(): SupabaseClient {
  return createServerClient(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        async getAll() {
          return (await cookies()).getAll();
        },
        async setAll(cookiesToSet) {
          try {
            const cookieStore = await cookies();
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // يُتجاهل في Server Components حيث لا يُسمح بتعديل الـ cookies
          }
        },
      },
    }
  );
}

/**
 * عميل Supabase للسيرفر (Server Components و Server Actions).
 * يُنشئ مثيلاً جديداً لكل وصول حتى لا تتداخل جلسات الـ cookies بين الطلبات أو أثناء الـ build.
 */
export const supabaseServer = new Proxy({} as SupabaseClient, {
  get(_target, prop, _receiver) {
    const client = makeServerClient();
    const val = Reflect.get(client, prop, client);
    return typeof val === 'function' ? val.bind(client) : val;
  },
});
