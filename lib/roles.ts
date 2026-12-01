import type { Role } from './types';

/**
 * الصفحة الافتراضية لكل دور.
 * موجودة في وحدة مشتركة (وليست داخل مكون عميل) لأنها تُستدعى من Server Components
 * أيضًا — استدعاء دالة من ملف `'use client'` على السيرفر يرفع خطأً وقت التشغيل.
 */
export function roleHome(role: Role): string {
  if (role === 'owner') return '/dashboard';
  if (role === 'seller') return '/cashier';
  return '/inventory';
}

/** التسمية العربية للدور */
export function roleLabel(role: Role): string {
  if (role === 'owner') return 'مالك';
  if (role === 'seller') return 'بائع';
  return 'أمين مخزن';
}
