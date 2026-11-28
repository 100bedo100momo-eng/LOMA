'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { deleteCollectionInvoiceAction, deleteSaleInvoiceAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';

const A4_STYLE_ID = 'loma-a4-print';

/** يضبط مقاس ورق الطباعة على A4 (حجم الفاتورة الطبيعي) أثناء عرض الفاتورة فقط */
function useA4PrintSetup(autoPrint: boolean) {
  useEffect(() => {
    let el = document.getElementById(A4_STYLE_ID) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = A4_STYLE_ID;
      el.textContent =
        '@media print { @page { size: A4 portrait; margin: 10mm; } html, body { background: #fff !important; } }';
      document.head.appendChild(el);
    }
    if (autoPrint) {
      const timer = setTimeout(() => window.print(), 700);
      return () => {
        clearTimeout(timer);
        el?.remove();
      };
    }
    return () => {
      el?.remove();
    };
  }, [autoPrint]);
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

/** شريط أدوات الفاتورة: تصدير PDF + رجوع + حذف (للمالك) — لا يُطبع مع الورقة */
export function InvoiceToolbar({
  kind,
  id,
  label,
  canDelete,
  autoPrint = false,
  backHref = '/invoices',
}: {
  kind: 'sale' | 'collection';
  id: string;
  label: string;
  canDelete: boolean;
  autoPrint?: boolean;
  backHref?: string;
}) {
  useA4PrintSetup(autoPrint);

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-olive-200 bg-white/80 p-3 backdrop-blur dark:border-olive-800 dark:bg-olive-950/70">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => window.print()} className="btn-primary">
          📄 تصدير PDF / طباعة
        </button>
        <Link href={backHref} className="btn-ghost border border-olive-200 dark:border-olive-800">
          رجوع للفواتير
        </Link>
        {canDelete && <DeleteInvoiceButton kind={kind} id={id} label={label} redirectTo={backHref} />}
      </div>
      <p className="text-[11px] text-olive-500 dark:text-olive-400">
        في نافذة الطباعة اختر الوجهة «حفظ بصيغة PDF» — المقاس A4
      </p>
    </div>
  );
}
