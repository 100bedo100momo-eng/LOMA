import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireRole, ALL_ROLES } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { can, permissionForPath } from '@/lib/permissions';
import { AppShell } from '@/components/AppShell';
import { Footer } from '@/components/Footer';
import { ThemeToggle } from '@/components/ThemeToggle';
import { PresenceHeartbeat } from '@/components/PresenceHeartbeat';
import { WaterCursor } from '@/components/WaterCursor';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'لوما — لوحة الإدارة',
};

/**
 * الـ Layout الداخلي: يحمي كل الصفحات الداخلية
 * (جلسة + دور + صلاحية الصفحة من إعدادات المالك — كلها على السيرفر).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(ALL_ROLES);
  const settings = await getSettings();

  const pathname = (await headers()).get('x-loma-path') || '/';
  const needed = permissionForPath(pathname);

  if (needed === 'owner' && profile.role !== 'owner') {
    redirect('/forbidden');
  }
  if (needed && needed !== 'owner' && !can(profile.role, needed, settings.permissions)) {
    redirect('/forbidden');
  }

  return (
    <>
      <AppShell
        role={profile.role}
        fullName={profile.full_name}
        permissions={settings.permissions}
        features={settings.features}
      >
        {children}
      </AppShell>
      <PresenceHeartbeat enabled={settings.features.presence} path={pathname} />
      <WaterCursor />
      <div className="no-print fixed bottom-16 right-3 z-40 lg:bottom-3 lg:right-4">
        <ThemeToggle />
      </div>
      <Footer />
    </>
  );
}
