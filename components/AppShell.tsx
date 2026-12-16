'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { NotificationBell } from '@/components/NotificationBell';
import { AttendanceWidget } from '@/components/AttendanceWidget';
import { QuickActions } from '@/components/QuickActions';
import { AthkarTicker } from '@/components/AthkarTicker';
import type { Role } from '@/lib/types';
import { canOpenPath, type FeatureFlags, type PermissionMap } from '@/lib/permissions';
import { StoreClock } from './StoreClock';
import { Calculator } from '@/components/Calculator';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  roles: Role[];
}

/** قائمة التبويبات حسب الدور — تُخفي ما لا يخص الدور (الواجهة) */
export const NAV_ITEMS: NavItem[] = [
  // المالك
  {
    href: '/dashboard',
    label: 'لوحة التحكم',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" />
        <rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" />
      </svg>
    ),
  },
  // المالك + البائع — الطلبيات
  {
    href: '/orders',
    label: 'الطلبيات',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path d="M9 12h6M9 16h4" />
      </svg>
    ),
  },
  // المالك + البائع — الطلبات الخارجية (سايت العملاء)
  {
    href: '/orders/public',
    label: 'طلبات أونلاين',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18" />
      </svg>
    ),
  },
  // المالك + البائع
  {
    href: '/cashier',
    label: 'الكاشير',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
      </svg>
    ),
  },
  // المالك + البائع + أمين المخزن — المرتجعات
  {
    href: '/returns',
    label: 'المرتجعات',
    roles: ['owner', 'seller', 'storekeeper'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10h11a4 4 0 0 1 0 8H9" /><path d="M7 6 3 10l4 4" />
      </svg>
    ),
  },
  // المالك (قابل للتفويض) — الموظفون والحضور
  {
    href: '/employees',
    label: 'الموظفون',
    roles: ['owner', 'seller', 'storekeeper'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M19 3.1a4 4 0 0 1 0 7.7" />
      </svg>
    ),
  },
  // المالك + البائع (توريدات اليوم)
  {
    href: '/deliveries',
    label: 'توريدات اليوم',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7h11v8H3zM14 10h4l3 3v2h-7" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="18" r="2" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/invoices',
    label: 'الفواتير',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h5" />
      </svg>
    ),
  },
  // المالك + أمين المخزن
  {
    href: '/inventory',
    label: 'المخزون والإنتاج',
    roles: ['owner', 'storekeeper'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7" />
      </svg>
    ),
  },
  // المالك + أمين المخزن — استوديو الليبولات
  {
    href: '/qr-studio',
    label: 'استوديو الليبلات والطباعة',
    roles: ['owner', 'storekeeper'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zm4 4h3v3h-3z"/></svg>
    ),
  },
  // المالك
  {
    href: '/products',
    label: 'المنتجات',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/purchases',
    label: 'المشتريات',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/suppliers',
    label: 'الموردون',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  // المالك + البائع
  {
    href: '/expenses',
    label: 'المصروفات',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="5" width="20" height="14" rx="2" /><circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  // المالك + البائع
  {
    href: '/shifts',
    label: 'الورديات',
    roles: ['owner', 'seller'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 3" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/reports',
    label: 'التقارير',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v18h18" /><path d="M7 14l3-3 3 3 5-6" />
      </svg>
    ),
  },
  // المالك — الجدول الاسترجاعي (يوميات وورديات وحركة الخزنة)
  {
    href: '/reports/archive',
    label: 'جدول استرجاعي',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7" /><path d="M3 7l9-4 9 4" />
        <path d="M10 12h4" /><path d="M10 16h4" />
      </svg>
    ),
  },
  // المالك — شجرة الحسابات والأرباح وحسابات الموظفين
  {
    href: '/accounts',
    label: 'الحسابات',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19V5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
        <path d="M8 8h5" /><path d="M8 12h8" /><path d="M8 16h8" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/customers',
    label: 'العملاء',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/audit',
    label: 'سجل الأمان',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  // المالك
  {
    href: '/users',
    label: 'المستخدمون',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  // المالك — الإعدادات والصلاحيات
  {
    href: '/settings',
    label: 'الإعدادات',
    roles: ['owner'],
    icon: (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  },
];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'المالك',
  seller: 'البائع',
  storekeeper: 'أمين المخزن',
};

interface AppShellProps {
  role: Role;
  fullName?: string | null;
  permissions: PermissionMap;
  features: FeatureFlags;
  children: React.ReactNode;
}

export function AppShell({ role, fullName, permissions, features, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const items = NAV_ITEMS.filter(
    (item) => item.roles.includes(role) && canOpenPath(item.href, role, permissions, features)
  );

  // شريط الموبايل السفلي: نُمرّر التبويب النشط إلى منتصف الشريط بعد كل تنقل
  const barRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [pathname]);

  // نتأكد أن التمرير الأفقي لا ينتقل للصفحة نفسها
  useEffect(() => {
    const box = barRef.current;
    if (!box) return;
    box.style.setProperty('scroll-behavior', 'smooth');
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  // الصفحة الرئيسية لكل دور
  const homeHref =
    role === 'owner' ? '/dashboard' : role === 'seller' ? '/cashier' : '/inventory';

  return (
    <div className="flex min-h-screen flex-col">
      {/* الشريط العلوي */}
      <header className="no-print sticky top-0 z-40 border-b border-olive-200/60 bg-white/90 backdrop-blur dark:border-olive-900/60 dark:bg-olive-950/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <Link href={homeHref} className="flex items-center gap-2.5">
            <img src="/logo.jpg" alt="لوما" className="h-9 w-9 rounded-xl shadow-sm" />
            <span className="text-xl font-extrabold tracking-tight text-olive-800 dark:text-olive-50">
              لوما
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <Calculator />
            <StoreClock />
            <AttendanceWidget />
            {role === 'owner' && <NotificationBell />}
            <Link
              href="/password"
              className="rounded-xl border border-olive-200 px-2 py-1.5 text-olive-700 transition hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
              aria-label="تغيير كلمة المرور"
              title="تغيير كلمة المرور"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="8" cy="15" r="4" />
                <path d="M10.85 12.15 19 4l2 2-2 2 2 2-2 2-2-2-2.15 2.15" />
              </svg>
            </Link>
            <span className="badge-green hidden sm:inline-flex">
              {ROLE_LABELS[role]}
            </span>
            {fullName && (
              <span className="hidden text-sm font-medium text-olive-700 dark:text-olive-200 md:inline">
                {fullName}
              </span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-olive-200 px-3 py-1.5 text-xs font-semibold text-olive-700 transition hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50"
            >
              خروج
            </button>
          </div>
        </div>
      </header>

      {/* شريط الأذكار — ثابت أعلى المحتوى، لا يظهر في الطباعة */}
      <AthkarTicker />

      <div className="app-page mx-auto flex w-full max-w-7xl flex-1 gap-5 px-4 py-5 pb-24 lg:pb-5">
        {/* الشريط الجانبي (desktop) */}
        <nav className="no-print sticky top-[76px] hidden h-fit w-56 shrink-0 flex-col gap-1 lg:flex">
          {items.map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'bg-olive-600 text-white shadow-sm'
                    : 'text-olive-700 hover:bg-olive-100 dark:text-olive-200 dark:hover:bg-olive-900/50'
                }`}
              >
                {item.icon}
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* المحتوى */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {/* الشريط السفلي للموبايل — قابل للسحب أفقيًا */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-olive-200/60 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-olive-900/60 dark:bg-olive-950/90 lg:hidden">
        <div
          ref={barRef}
          className="no-scrollbar flex snap-x snap-mandatory items-stretch gap-1 overflow-x-auto overscroll-x-contain px-2"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {items.map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                ref={active ? activeRef : undefined}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[52px] w-[4.5rem] shrink-0 snap-center flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-semibold transition-colors ${
                  active
                    ? 'bg-olive-100/80 text-olive-700 dark:bg-olive-900/60 dark:text-olive-200'
                    : 'text-olive-500/80 dark:text-olive-400/70'
                }`}
              >
                <span className={active ? 'text-olive-600 dark:text-olive-400' : ''}>{item.icon}</span>
                <span className="max-w-full truncate px-0.5">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* إجراءات سريعة (طلب / فاتورة / منتج) */}
      {features.quick_actions && (
        <div className="no-print">
          <QuickActions role={role} permissions={permissions} />
        </div>
      )}
    </div>
  );
}
