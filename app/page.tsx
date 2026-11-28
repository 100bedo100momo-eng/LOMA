import { redirect } from 'next/navigation';
import { getProfile } from '@/lib/auth';
import { roleHome } from '@/components/AuthProvider';

export const dynamic = 'force-dynamic';

/** الصفحة الرئيسية: توجيه حسب دور المستخدم */
export default async function HomePage() {
  const profile = await getProfile();
  if (!profile) {
    redirect('/login');
  }
  if (!profile.active) {
    redirect('/login?error=disabled');
  }
  redirect(roleHome(profile.role));
}
