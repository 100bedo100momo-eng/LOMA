import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let _admin: SupabaseClient | null = null;

function getAdminClient(): SupabaseClient {
  if (!_admin) {
    _admin = createClient(
      process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      }
    );
  }
  return _admin;
}

/**
 * عميل Supabase بصلاحيات service_role — للسيرفر فقط (Server Actions و
 * Route Handlers). هذا العميل لا يُستورد أبداً من أي مكون عميل.
 */
export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(_target, prop, _receiver) {
    const client = getAdminClient();
    const val = Reflect.get(client, prop, client);
    return typeof val === 'function' ? val.bind(client) : val;
  },
});
