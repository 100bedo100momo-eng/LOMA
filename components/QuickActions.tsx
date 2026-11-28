'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Role } from '@/lib/types';
import { canOpenPath, DEFAULT_FEATURES, type PermissionMap } from '@/lib/permissions';

interface Action {
  href: string;
  label: string;
  hint: string;
  emoji: string;
  roles: Role[];
}

const ACTIONS: Action[] = [
  { href: '/orders?new=1', label: 'طلب جديد', hint: 'طلبية عميل', emoji: '📝', roles: ['owner', 'seller'] },
  { href: '/invoices/new', label: 'فاتورة جديدة', hint: 'تحصيل أو استخراج', emoji: '🧾', roles: ['owner', 'seller'] },
  { href: '/products?new=1', label: 'منتج جديد', hint: 'إضافة صنف', emoji: '📦', roles: ['owner'] },
];

/** زر عائم سريع: طلب جديد / فاتورة جديدة / منتج جديد */
export function QuickActions({ role, permissions }: { role: Role; permissions?: PermissionMap }) {
  const [open, setOpen] = useState(false);
  const perms = permissions;
  const actions = ACTIONS.filter(
    (action) =>
      action.roles.includes(role) &&
      (!perms || canOpenPath(action.href, role, perms, DEFAULT_FEATURES))
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (actions.length === 0) return null;

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
      )}

      <div className="fixed bottom-20 left-3 z-40 flex flex-col items-start gap-2 lg:bottom-6 lg:left-6">
        {open &&
          actions.map((action) => (
            <Link
              key={action.href}
              href={action.href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-bold text-olive-800 shadow-lg ring-1 ring-olive-200 dark:bg-olive-900 dark:text-olive-50 dark:ring-olive-800"
            >
              <span className="text-base leading-none">{action.emoji}</span>
              <span className="flex flex-col">
                {action.label}
                <span className="text-[10px] font-medium text-olive-500 dark:text-olive-400">{action.hint}</span>
              </span>
            </Link>
          ))}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="إجراءات سريعة"
          className="flex h-14 w-14 items-center justify-center rounded-full bg-olive-600 text-2xl font-bold text-white shadow-lg transition hover:bg-olive-700 active:scale-95"
        >
          {open ? '✕' : '+'}
        </button>
      </div>
    </>
  );
}
