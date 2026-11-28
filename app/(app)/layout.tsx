import type { Metadata } from 'next';
import { requireRole, ALL_ROLES } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { Footer } from '@/components/Footer';
import { ThemeToggle } from '@/components/ThemeToggle';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'لوما — لوحة الإدارة',
};

/**
 * الـ Layout الداخلي: يحمي كل الصفحات الداخلية
 * (الفحص على السيرفر: أي صفحة داخلية بدون جلسة أو بدور غير كافٍ تُرد فوراً).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(ALL_ROLES);

  return (
    <>
      <AppShell role={profile.role} fullName={profile.full_name}>
        {children}
      </AppShell>
      <div className="fixed bottom-16 right-3 z-40 lg:bottom-3 lg:right-4">
        <ThemeToggle />
      </div>
      <Footer />
    </>
  );
}
