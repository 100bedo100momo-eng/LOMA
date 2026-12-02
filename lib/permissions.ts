/**
 * صلاحيات لوما — تعريف واحد مشترك بين السيرفر والواجهة.
 * الافتراضيات = سلوك النظام قبل الإعدادات، والمالك له كل شيء دائماً.
 */
import type { Role } from './types';

export type ConfigurableRole = 'seller' | 'storekeeper';

export type PermKey =
  | 'cashier'
  | 'orders'
  | 'deliveries'
  | 'invoices'
  | 'invoice_new'
  | 'inventory'
  | 'products'
  | 'purchases'
  | 'suppliers'
  | 'expenses'
  | 'shifts'
  | 'reports'
  | 'customers'
  | 'returns'
  | 'employees'
  | 'accounts'
  | 'password';

export interface PermDef {
  key: PermKey;
  label: string;
  hint: string;
  href: string;
  emoji: string;
}

/** الصفحات/الخصائص القابلة للتحكم من إعدادات المالك */
export const PERMISSION_DEFS: PermDef[] = [
  { key: 'cashier', label: 'الكاشير', hint: 'البيع السريع من شاشة الكاشير', href: '/cashier', emoji: '💳' },
  { key: 'invoice_new', label: 'فاتورة جديدة', hint: 'إصدار فواتير بيع وتحصيل', href: '/invoices/new', emoji: '🧾' },
  { key: 'invoices', label: 'سجل الفواتير', hint: 'عرض كل الفواتير وطباعتها', href: '/invoices', emoji: '📚' },
  { key: 'orders', label: 'الطلبيات', hint: 'إنشاء ومتابعة طلبات العملاء', href: '/orders', emoji: '📝' },
  { key: 'deliveries', label: 'توريدات اليوم', hint: 'متابعة التوريدات اليومية', href: '/deliveries', emoji: '🚚' },
  { key: 'inventory', label: 'المخزون والإنتاج', hint: 'المخزون والدفعات والإنتاج', href: '/inventory', emoji: '📦' },
  { key: 'products', label: 'المنتجات', hint: 'إدارة الأصناف والأسعار', href: '/products', emoji: '🏷️' },
  { key: 'purchases', label: 'المشتريات', hint: 'تسجيل فواتير التوريد', href: '/purchases', emoji: '🧮' },
  { key: 'suppliers', label: 'الموردون', hint: 'بيانات الموردين وكشوفهم', href: '/suppliers', emoji: '🤝' },
  { key: 'customers', label: 'العملاء', hint: 'بيانات العملاء والأرصدة الآجلة', href: '/customers', emoji: '👥' },
  { key: 'returns', label: 'المرتجعات', hint: 'تسجيل مرتجع للمخزن أو هالك', href: '/returns', emoji: '↩️' },
  { key: 'employees', label: 'الموظفون والحضور', hint: 'ملفات العاملين، الحضور والغياب، وكشف الرواتب', href: '/employees', emoji: '👷' },
  { key: 'accounts', label: 'الحسابات', hint: 'شجرة الحسابات والأرباح وحسابات الموظفين', href: '/accounts', emoji: '📚' },
  { key: 'expenses', label: 'المصروفات', hint: 'تسجيل مصروفات المحل', href: '/expenses', emoji: '💸' },
  { key: 'shifts', label: 'الورديات', hint: 'فتح وإغلاق الورديات', href: '/shifts', emoji: '⏱️' },
  { key: 'reports', label: 'التقارير', hint: 'تقارير المبيعات والأرباح', href: '/reports', emoji: '📊' },
  { key: 'password', label: 'تغيير كلمة المرور', hint: 'تغيير كلمة مرور الحساب', href: '/password', emoji: '🔑' },
];

/** صفحات المالك فقط — غير قابلة للتفويض حفاظاً على أمان النظام */
export const OWNER_ONLY_PATHS = ['/dashboard', '/users', '/audit', '/notifications', '/settings'];

export const DEFAULT_PERMISSIONS: Record<ConfigurableRole, Record<PermKey, boolean>> = {
  seller: {
    cashier: true,
    orders: true,
    deliveries: true,
    invoices: false,
    invoice_new: true,
    inventory: false,
    products: false,
    purchases: false,
    suppliers: false,
    expenses: true,
    shifts: true,
    reports: false,
    customers: false,
    returns: true,
    employees: false,
    accounts: false,
    password: true,
  },
  storekeeper: {
    cashier: false,
    orders: false,
    deliveries: false,
    invoices: false,
    invoice_new: false,
    inventory: true,
    products: false,
    purchases: false,
    suppliers: false,
    expenses: false,
    shifts: false,
    reports: false,
    customers: false,
    returns: true,
    employees: false,
    accounts: false,
    password: true,
  },
};

export type PermissionMap = Record<ConfigurableRole, Record<PermKey, boolean>>;

export interface FeatureFlags {
  /** أزرار الإجراءات السريعة العائمة */
  quick_actions: boolean;
  /** السماح بطباعة/تصدير الفواتير لغير المالك */
  invoice_print: boolean;
  /** تتبع الحضور (آخر ظهور / متصل الآن) */
  presence: boolean;
}

export const DEFAULT_FEATURES: FeatureFlags = {
  quick_actions: true,
  invoice_print: true,
  presence: true,
};

export const FEATURE_DEFS: { key: keyof FeatureFlags; label: string; hint: string; emoji: string }[] = [
  {
    key: 'quick_actions',
    label: 'أزرار الإجراءات السريعة',
    hint: 'الزر العائم (طلب جديد / فاتورة جديدة / منتج جديد)',
    emoji: '⚡',
  },
  {
    key: 'invoice_print',
    label: 'طباعة وتصدير الفواتير',
    hint: 'أزرار PDF والإيصال الحراري في صفحات الفواتير',
    emoji: '🖨️',
  },
  {
    key: 'presence',
    label: 'تتبع الحضور والنشاط',
    hint: 'تسجيل «آخر ظهور» و«آخر صفحة» لكل مستخدم',
    emoji: '🟢',
  },
];

/** تنقية القيم القادمة من الواجهة/قاعدة البيانات ودمجها مع الافتراضي */
export function parsePermissions(raw: unknown): PermissionMap {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as PermissionMap;
  (Object.keys(DEFAULT_PERMISSIONS) as ConfigurableRole[]).forEach((role) => {
    const roleRaw = (source[role] && typeof source[role] === 'object' ? source[role] : {}) as Record<string, unknown>;
    const perms = { ...DEFAULT_PERMISSIONS[role] };
    PERMISSION_DEFS.forEach(({ key }) => {
      if (typeof roleRaw[key] === 'boolean') perms[key] = roleRaw[key] as boolean;
    });
    out[role] = perms;
  });
  return out;
}

export function parseFeatures(raw: unknown): FeatureFlags {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_FEATURES };
  (Object.keys(DEFAULT_FEATURES) as (keyof FeatureFlags)[]).forEach((key) => {
    if (typeof source[key] === 'boolean') out[key] = source[key] as boolean;
  });
  return out;
}

/** هل الدور يملك الصلاحية؟ المالك دائماً نعم */
export function can(role: Role, key: PermKey, permissions: PermissionMap): boolean {
  if (role === 'owner') return true;
  return Boolean(permissions[role]?.[key]);
}

const PATH_MAP: { prefix: string; key: PermKey }[] = PERMISSION_DEFS.map((d) => ({ prefix: d.href, key: d.key }));

/**
 * الصلاحية المطلوبة لمسار معيّن:
 * 'owner' = صفحة المالك فقط، null = مسموح للجميع (مثل /forbidden).
 */
export function permissionForPath(pathname: string): PermKey | 'owner' | null {
  const clean = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  if (OWNER_ONLY_PATHS.some((p) => clean === p || clean.startsWith(`${p}/`))) return 'owner';
  // صفحات الفاتورة المفردة (عرض/طباعة) تُحمى داخل الصفحة نفسها (المالك أو صاحب الفاتورة)
  if (clean.startsWith('/invoices/') && clean !== '/invoices/new') return null;
  const match = PATH_MAP.filter((m) => clean === m.prefix || clean.startsWith(`${m.prefix}/`)).sort(
    (a, b) => b.prefix.length - a.prefix.length
  )[0];
  return match ? match.key : null;
}

/** هل يمكن للمستخدم فتح المسار؟ (للتنقل والقوائم في الواجهة) */
export function canOpenPath(
  pathname: string,
  role: Role,
  permissions: PermissionMap,
  features: FeatureFlags
): boolean {
  const needed = permissionForPath(pathname);
  if (needed === null) return true;
  if (needed === 'owner') return role === 'owner';
  if (role === 'owner') return true;
  if (!can(role, needed, permissions)) return false;
  // زر الطباعة معطّل لغير المالك → لا نمنع الصفحة، فقط الأزرار
  void features;
  return true;
}
