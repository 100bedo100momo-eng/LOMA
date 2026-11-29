'use client';

import { useEffect } from 'react';

/** بطاقة إحصائية */
export function StatCard({
  label,
  value,
  hint,
  tone = 'olive',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'olive' | 'green' | 'amber' | 'red' | 'blue';
}) {
  const toneClasses: Record<string, string> = {
    olive: 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200',
    green: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
    amber: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    red: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
    blue: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  };
  return (
    <div className="card p-4">
      <p className="text-xs font-medium text-olive-500 dark:text-olive-400">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-olive-800 dark:text-olive-50">{value}</p>
      {hint && <p className="mt-1 text-xs text-olive-400">{hint}</p>}
      <span className={`mt-3 inline-block h-1 w-10 rounded-full ${toneClasses[tone]}`} />
    </div>
  );
}

/** نافذة حوار (modal) */
export function Modal({
  open,
  onClose,
  title,
  children,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const widths: Record<string, string> = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        className={`card w-full ${widths[size]} max-h-[92vh] overflow-y-auto p-5 animate-fade-in`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-olive-800 dark:text-olive-50">{title}</h2>
          <button type="button" onClick={onClose} className="btn-ghost !px-2 !py-1 text-xl" aria-label="إغلاق">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** رسالة خطأ / نجاح */
export function Notice({
  type,
  children,
}: {
  type: 'error' | 'success' | 'info';
  children: React.ReactNode;
}) {
  const classes = {
    error: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
    success: 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300',
    info: 'bg-olive-50 text-olive-700 dark:bg-olive-900/30 dark:text-olive-200',
  };
  return <div className={`rounded-xl px-3 py-2 text-sm ${classes[type]}`}>{children}</div>;
}

/** زر تأكيد مع تحميل */
export function SubmitButton({
  children,
  loading,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button className={`btn-primary ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <span className="spinner" />}
      {children}
    </button>
  );
}

/** صورة منتج مع بديل أنيق (أول حرف من الاسم) عند غياب الصورة */
export function ProductImage({
  src,
  name,
  alt,
  className = '',
}: {
  src: string | null;
  name: string;
  /** نص بديل عربي وصفي (fallback: اسم المنتج) */
  alt?: string;
  className?: string;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={alt || name} className={className} loading="lazy" />
    );
  }
  return (
    <div
      className={`flex items-center justify-center bg-olive-100 font-bold text-olive-600 dark:bg-olive-900/50 dark:text-olive-300 ${className}`}
      aria-label={name}
    >
      {name.charAt(0)}
    </div>
  );
}
