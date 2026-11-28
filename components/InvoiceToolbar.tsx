'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { deleteCollectionInvoiceAction, deleteSaleInvoiceAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';

const A4_STYLE_ID = 'loma-a4-print';

/**
 * يضبط مقاس ورق الطباعة: A4 للفاتورة، أو الإعداد الافتراضي (٨٠ مم) للإيصال الحراري.
 * ثم يفتح نافذة الطباعة تلقائياً عند ?print=1.
 */
function usePrintSetup(pageSize: 'a4' | 'default', autoPrint: boolean) {
  useEffect(() => {
    let el: HTMLStyleElement | null = null;
    if (pageSize === 'a4') {
      el = document.getElementById(A4_STYLE_ID) as HTMLStyleElement | null;
      if (!el) {
        el = document.createElement('style');
        el.id = A4_STYLE_ID;
        el.textContent =
          '@media print { @page { size: A4 portrait; margin: 10mm; } html, body { background: #fff !important; } }';
        document.head.appendChild(el);
      }
    }
    if (autoPrint) {
      const timer = setTimeout(() => window.print(), 900);
      return () => {
        clearTimeout(timer);
        el?.remove();
      };
    }
    return () => {
      el?.remove();
    };
  }, [pageSize, autoPrint]);
}

async function runDelete(kind: 'sale' | 'collection', id: string, label: string) {
  const ok = window.confirm(
    `حذف ${label}؟\n\nسيتم إرجاع المخزون وتصحيح رصيد العميل (لو كانت آجلة)، وحذف الإشعار المرتبط بها.\nلا يمكن التراجع عن الحذف.`
  );
  if (!ok) return false;
  if (kind === 'sale') await deleteSaleInvoiceAction({ id });
  else await deleteCollectionInvoiceAction({ id });
  return true;
}

/** زر حذف فاتورة — يظهر للمالك فقط، والصلاحية مفحوصة مرة أخرى على السيرفر وفي قاعدة البيانات */
export function DeleteInvoiceButton({
  kind,
  id,
  label,
  redirectTo,
  className = '',
}: {
  kind: 'sale' | 'collection';
  id: string;
  label: string;
  redirectTo?: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const onClick = async () => {
    setBusy(true);
    try {
      const done = await runDelete(kind, id, label);
      if (!done) return;
      if (redirectTo) {
        router.push(redirectTo);
        router.refresh();
      } else {
        router.refresh();
      }
    } catch (e) {
      window.alert(e instanceof ActionError ? e.message : 'فشل حذف الفاتورة');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-900/30 dark:text-red-300 ${className}`}
    >
      {busy ? 'جارٍ الحذف…' : '🗑 حذف'}
    </button>
  );
}

export type InvoiceKind = 'sale' | 'collection';

/**
 * شريط أدوات الفاتورة: طباعة هذه الصفحة + نوع التصدير الآخر (A4 / إيصال حراري)
 * + رجوع + حذف (للمالك). الشريط لا يُطبع مع الورقة.
 */
export function InvoiceToolbar({
  kind,
  id,
  label,
  canDelete,
  autoPrint = false,
  backHref = '/invoices',
  pageSize = 'a4',
  otherHref,
  otherLabel,
}: {
  kind: InvoiceKind;
  id: string;
  label: string;
  canDelete: boolean;
  autoPrint?: boolean;
  backHref?: string;
  pageSize?: 'a4' | 'default';
  otherHref?: string;
  otherLabel?: string;
}) {
  usePrintSetup(pageSize, autoPrint);

  return (
    <div className="no-print flex flex-col gap-2 rounded-2xl border border-olive-200 bg-white/80 p-3 backdrop-blur dark:border-olive-800 dark:bg-olive-950/70">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => window.print()} className="btn-primary">
          🖨 طباعة الفاتورة
        </button>
        {otherHref && (
          <Link
            href={otherHref}
            target="_blank"
            className="btn-ghost border border-olive-300 dark:border-olive-700"
          >
            {otherLabel || 'تصدير بصيغة أخرى'}
          </Link>
        )}
        <Link href={backHref} className="btn-ghost border border-olive-200 dark:border-olive-800">
          رجوع للفواتير
        </Link>
        {canDelete && <DeleteInvoiceButton kind={kind} id={id} label={label} redirectTo={backHref} />}
      </div>
      <p className="text-[11px] text-olive-500 dark:text-olive-400">
        {pageSize === 'a4'
          ? 'الفاتورة بمقاس A4 — في نافذة الطباعة اختر الوجهة «حفظ بصيغة PDF».'
          : 'إيصال حراري ٨٠ مم — نفس إيصال الكاشير.'}
      </p>
    </div>
  );
}

/** أزرار أسفل الفاتورة (متاحة على الموبايل بدون الرجوع لأعلى الصفحة) */
export function InvoiceBottomActions({
  a4Href,
  thermalHref,
  backHref = '/invoices',
}: {
  a4Href: string;
  thermalHref: string;
  backHref?: string;
}) {
  return (
    <div className="no-print flex flex-wrap items-center justify-center gap-2">
      <Link href={a4Href} target="_blank" className="btn-primary">
        📄 تصدير PDF (A4)
      </Link>
      <Link href={thermalHref} target="_blank" className="btn-ghost border border-olive-300 dark:border-olive-700">
        🧾 إيصال حراري
      </Link>
      <Link href={backHref} className="btn-ghost border border-olive-200 dark:border-olive-800">
        رجوع للفواتير
      </Link>
    </div>
  );
}
