'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, Notice } from '@/components/ui';
import { createExpenseAction, saveExpenseCategoryAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import type { ExpenseCategoryRow } from '@/lib/types';

export interface ExpenseRowView {
  id: string;
  amount: number;
  category: string;
  category_id: string | null;
  note: string | null;
  seller_name: string;
  shift_label: string;
  created_at: string;
}

/**
 * لوحة المصروفات: تصنيفات كأزرار + تسجيل مصروف + إضافة تصنيف مرتبط بشجرة الحسابات.
 * التصنيف يحدد الحساب الذي يُقيَّد عليه المصروف (أصول/ثابتة/متغيرة/موردين/منتجات/خامات).
 */
export function ExpensesPanel({
  expenses,
  categories,
  accountOptions,
  isOwner,
  monthTotal,
  currentUserId,
}: {
  expenses: ExpenseRowView[];
  categories: ExpenseCategoryRow[];
  accountOptions: { code: string; name: string }[];
  isOwner: boolean;
  monthTotal: number;
  currentUserId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [filter, setFilter] = useState<string>('all');
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(categories[0]?.name ?? 'مصاريف تشغيلية أخرى');
  const [note, setNote] = useState('');

  const [catOpen, setCatOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catAccount, setCatAccount] = useState(accountOptions[0]?.code ?? '5400');
  const [catKind, setCatKind] = useState('variable');

  const filtered = useMemo(
    () => (filter === 'all' ? expenses : expenses.filter((e) => (e.category_id ?? e.category) === filter)),
    [expenses, filter]
  );

  const total = filtered.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) {
      const key = e.category || 'بدون تصنيف';
      map.set(key, (map.get(key) ?? 0) + Number(e.amount || 0));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [expenses]);

  function createExpense() {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        await createExpenseAction({
          amount,
          category,
          note: note || null,
          seller_id: currentUserId,
          shift_id: null,
        });
        setOpen(false);
        setAmount('');
        setNote('');
        setNotice('تم تسجيل المصروف وترحيله على الحساب المرتبط بالتصنيف');
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل تسجيل المصروف');
      }
    });
  }

  function createCategory() {
    setError('');
    setNotice('');
    startTransition(async () => {
      try {
        await saveExpenseCategoryAction({ name: catName, account_code: catAccount, kind: catKind });
        setCatOpen(false);
        setCatName('');
        setNotice('تمت إضافة التصنيف وربطه بالحساب');
        router.refresh();
      } catch (e) {
        setError(e instanceof ActionError ? e.message : 'فشل حفظ التصنيف');
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Notice type="error">{error}</Notice>}
      {notice && <Notice type="success">{notice}</Notice>}

      <div className="grid gap-2 sm:grid-cols-3">
        <div className="card p-3">
          <p className="text-[11px] text-olive-500 dark:text-olive-400">إجمالي الشهر</p>
          <p className="text-xl font-extrabold text-red-600">{formatMoney(monthTotal)}</p>
        </div>
        <div className="card p-3 sm:col-span-2">
          <p className="mb-1 text-[11px] text-olive-500 dark:text-olive-400">أعلى تصنيفات الشهر</p>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {byCategory.slice(0, 5).map(([name, sum]) => (
              <span key={name} className="rounded-lg bg-olive-50 px-2 py-0.5 font-bold text-olive-700 dark:bg-olive-900/40 dark:text-olive-200">
                {name} · {formatMoney(sum)}
              </span>
            ))}
            {byCategory.length === 0 && <span className="text-olive-400">لا توجد مصروفات هذا الشهر</span>}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
            filter === 'all' ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
          }`}
        >
          كل التصنيفات
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setFilter(c.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
              filter === c.id ? 'bg-olive-600 text-white' : 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-200'
            }`}
            title={`حساب ${c.account_code}`}
          >
            {c.name}
            <span className="ms-1 text-[10px] font-normal opacity-70">{c.account_code}</span>
          </button>
        ))}
        {isOwner && (
          <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => setCatOpen(true)}>
            + تصنيف
          </button>
        )}
        <button type="button" className="btn-primary !py-1.5 text-xs ms-auto" onClick={() => setOpen(true)}>
          + مصروف جديد
        </button>
      </div>

      <div className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">
            الحركات {filter === 'all' ? '' : `· ${categories.find((c) => c.id === filter)?.name ?? ''}`}
          </h2>
          <span className="text-xs font-bold text-red-600">إجمالي المعروض: {formatMoney(total)}</span>
        </div>
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد مصروفات مطابقة</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 pr-3 text-right font-semibold">التصنيف</th>
                  <th className="py-2 pr-3 text-right font-semibold">السبب</th>
                  <th className="py-2 pr-3 text-right font-semibold">المسجّل</th>
                  <th className="py-2 pr-3 text-right font-semibold">الوردية</th>
                  <th className="py-2 text-right font-semibold">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((e) => (
                  <tr key={e.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="whitespace-nowrap py-2 pr-3 text-olive-500">{formatDateTime(e.created_at)}</td>
                    <td className="py-2 pr-3 font-semibold">{e.category || '—'}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{e.note || '—'}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{e.seller_name}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-olive-600 dark:text-olive-300">{e.shift_label}</td>
                    <td className="py-2 text-right font-bold text-red-600">{formatMoney(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="تسجيل مصروف" size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label mb-1">التصنيف</label>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name} — حساب {c.account_code}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label mb-1">المبلغ *</label>
            <input type="number" min="0" step="0.01" className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label className="label mb-1">السبب / البيان *</label>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: كهرباء الشهر" />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary flex-1"
              onClick={createExpense}
              disabled={pending || !(Number(amount) > 0) || note.trim().length === 0}
            >
              {pending ? 'جاري الحفظ…' : 'تسجيل المصروف'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
          <p className="text-[10px] text-olive-400">
            يُقيَّد المصروف تلقائياً على حساب التصنيف في شجرة الحسابات (مثال: مصاريف خامات → 5450).
          </p>
        </div>
      </Modal>

      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="إضافة تصنيف مصروف" size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label mb-1">اسم التصنيف *</label>
            <input className="input" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="مثال: مصاريف نقل" />
          </div>
          <div>
            <label className="label mb-1">الحساب في شجرة الحسابات *</label>
            <select className="input" value={catAccount} onChange={(e) => setCatAccount(e.target.value)}>
              {accountOptions.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label mb-1">النوع</label>
            <select className="input" value={catKind} onChange={(e) => setCatKind(e.target.value)}>
              <option value="asset">أصول</option>
              <option value="fixed">ثابتة</option>
              <option value="variable">متغيرة</option>
              <option value="suppliers">موارد (موردين)</option>
              <option value="products">منتجات</option>
              <option value="raw">خامات</option>
              <option value="other">أخرى</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={createCategory} disabled={pending || catName.trim().length < 2}>
              حفظ التصنيف
            </button>
            <button type="button" className="btn-secondary" onClick={() => setCatOpen(false)} disabled={pending}>
              إلغاء
            </button>
          </div>
          <p className="text-[10px] text-olive-400">التصنيفات مرتبطة بالتقارير: الفلترة وصافي الربح تُحدَّث لحظياً.</p>
        </div>
      </Modal>

      <p className="text-[11px] text-olive-400">
        آخر تحديث: {expenses[0] ? formatDate(expenses[0].created_at) : '—'} · التصنيف يظهر أيضاً في التقارير وكشف الحسابات.
      </p>
    </div>
  );
}
