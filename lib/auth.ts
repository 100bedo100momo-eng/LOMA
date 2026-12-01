import { redirect } from 'next/navigation';
import type { Profile, Role } from './types';
import { supabaseServer } from './supabase/server';
import { can, type PermKey } from './permissions';
import { getSettings } from './settings';

/** جلسة المستخدم الحالية من cookies (السيرفر) */
export async function getSession() {
  const {
    data: { session },
  } = await supabaseServer.auth.getSession();
  return session;
}

/** الملف الشخصي للمستخدم الحالي (الدور) */
export async function getProfile(): Promise<Profile | null> {
  const session = await getSession();
  if (!session?.user) return null;
  const { data, error } = await supabaseServer
    .from('profiles')
    .select('id, role, full_name, phone, active')
    .eq('id', session.user.id)
    .single();
  if (error || !data) return null;
  return data as Profile;
}

/**
 * يتحقق من الدور على السيرفر قبل تنفيذ أي عملية.
 * إذا لم يكن المستخدم مسجلاً أو دوره غير كافٍ، يُرد إلى الصفحة المناسبة.
 * هذا الفحص يعمل في Server Components و Server Actions — ليس الواجهة فقط.
 */
export async function requireRole(allowed: Role[]): Promise<Profile> {
  const profile = await getProfile();

  // لا جلسة → تسجيل دخول
  if (!profile) {
    redirect('/login');
  }

  // حساب معطل
  if (!profile.active) {
    redirect('/login?error=disabled');
  }

  // دور غير مصرّح → لا توجد صفحة داخلية متاحة لهذا الدور
  if (!allowed.includes(profile.role)) {
    redirect('/forbidden');
  }

  return profile;
}

/** أدوار الصفحة */
export const OWNER_ONLY: Role[] = ['owner'];
export const OWNER_SELLER: Role[] = ['owner', 'seller'];
export const OWNER_STOREKEEPER: Role[] = ['owner', 'storekeeper'];
export const ALL_ROLES: Role[] = ['owner', 'seller', 'storekeeper'];

/**
 * يتحقق من صلاحية محددة (من إعدادات المالك) قبل فتح الصفحة.
 * المالك يملك كل الصلاحيات دائماً.
 */
export async function requirePermission(key: PermKey): Promise<Profile> {
  const profile = await requireRole(ALL_ROLES);
  if (profile.role === 'owner') return profile;
  const settings = await getSettings();
  if (!can(profile.role, key, settings.permissions)) {
    redirect('/forbidden');
  }
  return profile;
}
