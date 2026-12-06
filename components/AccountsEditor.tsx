'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import { Modal, Notice } from '@/components/ui';
import { supabase } from '@/lib/supabase/client';
import { ActionError } from '@/lib/errors';
import { archiveAccountAction, saveAccountAction } from '@/lib/actions';
import { formatMoney } from '@/lib/format';
import type { AccountKind, AccountRow } from '@/lib/types';

const KIND_AR: Record<AccountKind, string> = {
  asset: 'أصول',
  liability: 'التزامات',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصروفات',
  contra: 'حساب مقابل',
};

const KIND_ORDER: AccountKind[] = ['asset', 'liability', 'equity', 'revenue', 'expense', 'contra'];

const EMPTY = {
  code: '',
  name: '',
  kind: 'expense' as AccountKind,
  nature: 'debit' as 'debit' | 'credit',
  parent_code: '' as string,
  sort_order: '',
  active: true,
  old_code: '' as string,
};

/**
 * إدارة شجرة الحسابات — المالك فقط (0027).
 *  • إضافة حساب جديد بأي كود غير مستخدم
 *  • تعديل الاسم/النوع/الطبيعة/الأب/الترتيب/التنشيط
 *  • تغيير الكود: مسموح مع نقل كل القيود والتصنيفات — ما عدا الأكواد
 *    المرتبطة بمحرّك الترحيل (تُعلَّم بـ🔒 وتُرفض من الخادم أيضاً)
 *  • أرشفة الحساب غير المستخدم (لا حذف نهائي إطلاقاً)
 */
export function AccountsEditor({
  onChanged,
  onNotify,
}: {
  onChanged?: () => void;
  onNotify?: (message: string) => void;
}) {
  const [rows, setRows] = useState<AccountRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('rpc_accounts_admin');
    if (err) {
      setError(err.message);
      return;
    }
    setRows((data ?? []) as AccountRow[]);
    setLoaded(true);
  }, []);

  if (!loaded) {
    // تحميل أول مرة فقط — بعدها التحديث يحدث من الأزرار
    load();
  }

  const filtered = useMemo(() => {
    const q = filter.trim();
    if (!q) return rows;
    return rows.filter((r) => r.code.includes(q) || r.name.includes(q) || KIND_AR[r.kind].includes(q));
  }, [rows, filter]);

  const byCode = useMemo(() => new Map(rows.map((r) => [r.code, r])), [rows]);

  const openNew = () => {
    const next = String(
      Math.min(
        9999,
        Math.max(...rows.map((r) => Number(r.code) || 0), 1000) + 1
      )
    );
    setForm({ ...EMPTY, code: next, sort_order: String((rows.at(-1)?.sort_order ?? 0) + 1) });
    setError('');
    setOpen(true);
  };

  const openEdit = (row: AccountRow) => {
    setForm({
      code: row.code,
      name: row.name,
      kind: row.kind,
      nature: row.nature,
      parent_code: row.parent_code ?? '',
      sort_order: String(row.sort_order ?? 0),
      active: row.active ?? true,
      old_code: row.code,
    });
    setError('');
    setOpen(true);
  };

  const submit = () => {
    setError('');
    if (!/^[0-9]{3,6}$/.test(form.code.trim())) {
      setError('كود الحساب لازم أرقام من ٣ إلى ٦ خانات');
      return;
    }
    if (!form.name.trim()) {
      setError('اسم الحساب مطلوب');
      return;
    }
    setBusy(true);
    startTransition(async () => {
      try {
        const res = (await saveAccountAction({
          code: form.code.trim(),
          name: form.name.trim(),
          kind: form.kind,
          nature: form.nature,
          parent_code: form.parent_code || null,
          sort_order: form.sort_order === '' ? undefined : Number(form.sort_order),
          active: form.active,
          old_code: form.old_code || null,
        })) as { code?: string } | null;
        setNotice(
          form.old_code
            ? form.old_code === form.code
              ? `تم تعديل الحساب ${form.code}`
              : `تم تغيير الكود ${form.old_code} → ${form.code} ونقل كل القيود`
            : `تمت إضافة الحساب ${res?.code ?? form.code}`
        );
        setOpen(false);
        await load();
        onChanged?.();
        onNotify?.(notice);
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل الحفظ');
      } finally {
        setBusy(false);
      }
    });
  };

  const toggleArchive = (row: AccountRow) => {
    const nextActive = !(row.active ?? true);
    if (
      !nextActive &&
      !window.confirm(
        `أرشفة الحساب «${row.name}»؟\n\nالحساب المُستخدم في قيود لا يمكن أرشفته. الأرشفة تُخفيه من الاختيارات ولا تحذفه.`
      )
    ) {
      return;
    }
    setError('');
    startTransition(async () => {
      try {
        await archiveAccountAction({ code: row.code, active: nextActive });
        setNotice(nextActive ? `تم تنشيط ${row.code}` : `تمت أرشفة ${row.code}`);
        await load();
        onChanged?.();
        onNotify?.(nextActive ? `تم تنشيط ${row.code}` : `تمت أرشفة ${row.code}`);
      } catch (e) {
        setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل تغيير الحالة');
      }
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-olive-800 dark:text-olive-50">إدارة شجرة الحسابات</h2>
          <p className="text-xs text-olive-500 dark:text-olive-400">
            المالك فقط — إضافة وتعديل وتغيير الكود وأرشفة. الحسابات لا تُحذف أبداً حفاظاً على القيود.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input !w-40 !py-1.5 text-xs"
            placeholder="بحث بالكود أو الاسم…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button type="button" className="btn-primary !py-1.5 text-xs" onClick={openNew}>
            + حساب جديد
          </button>
        </div>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {notice && !error && <Notice type="success">{notice}</Notice>}

      <div className="card overflow-x-auto p-0">
        <table className="w-full text-xs">
          <thead className="bg-olive-50 dark:bg-olive-900/30">
            <tr className="text-[11px] text-olive-600 dark:text-olive-300">
              <th className="px-2 py-2 text-right font-semibold">الكود</th>
              <th className="px-2 py-2 text-right font-semibold">الحساب</th>
              <th className="px-2 py-2 text-center font-semibold">النوع</th>
              <th className="px-2 py-2 text-center font-semibold">الطبيعة</th>
              <th className="px-2 py-2 text-center font-semibold">الأب</th>
              <th className="px-2 py-2 text-center font-semibold">الرصيد</th>
              <th className="px-2 py-2 text-center font-semibold">الاستخدام</th>
              <th className="px-2 py-2 text-center font-semibold">الحالة</th>
              <th className="px-2 py-2 text-center font-semibold">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const inactive = row.active === false;
              const used =
                (row.ledger_count ?? 0) > 0 || (row.category_count ?? 0) > 0 || (row.child_count ?? 0) > 0;
              return (
                <tr
                  key={row.code}
                  className={`border-b border-olive-100 dark:border-olive-900/50 ${
                    inactive ? 'opacity-50' : ''
                  }`}
                >
                  <td className="px-2 py-1.5 font-bold tabular-nums text-olive-500" dir="ltr">
                    {row.code}
                    {row.code_locked ? <span title="كود مرتبط بمحرّك القيود — لا يمكن تغييره"> 🔒</span> : null}
                  </td>
                  <td className="px-2 py-1.5 font-semibold text-olive-800 dark:text-olive-100">{row.name}</td>
                  <td className="px-2 py-1.5 text-center text-[11px] text-olive-500">{KIND_AR[row.kind]}</td>
                  <td className="px-2 py-1.5 text-center text-[11px] text-olive-500">
                    {row.nature === 'debit' ? 'مدين' : 'دائن'}
                  </td>
                  <td className="px-2 py-1.5 text-center text-[11px] tabular-nums text-olive-400" dir="ltr">
                    {row.parent_code ?? '—'}
                  </td>
                  <td className="px-2 py-1.5 text-center font-bold tabular-nums">{formatMoney(row.balance)}</td>
                  <td className="px-2 py-1.5 text-center text-[10px] text-olive-400">
                    {(row.ledger_count ?? 0) > 0 ? `${row.ledger_count} قيد` : '—'}
                    {(row.category_count ?? 0) > 0 ? ` · ${row.category_count} تصنيف` : ''}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        inactive
                          ? 'bg-olive-200 text-olive-600 dark:bg-olive-800 dark:text-olive-300'
                          : 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                      }`}
                    >
                      {inactive ? 'مؤرشف' : 'نشط'}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        className="rounded-lg bg-olive-100 px-2 py-1 text-[10px] font-bold text-olive-700 hover:bg-olive-200 dark:bg-olive-900/40 dark:text-olive-200"
                        onClick={() => openEdit(row)}
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        title={used && !inactive ? 'الحساب مستخدم — استخدم حساباً جديداً بدلاً من الأرشفة' : ''}
                        className={`rounded-lg px-2 py-1 text-[10px] font-bold disabled:opacity-40 ${
                          inactive
                            ? 'bg-green-100 text-green-700 hover:bg-green-200 dark:bg-green-900/40 dark:text-green-300'
                            : 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-300'
                        }`}
                        onClick={() => toggleArchive(row)}
                      >
                        {inactive ? 'تنشيط' : 'أرشفة'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="py-6 text-center text-olive-400">
                  لا توجد حسابات مطابقة
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.old_code ? `تعديل الحساب ${form.old_code}` : 'حساب جديد'}
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="accCode">
                الكود
              </label>
              <input
                id="accCode"
                className="input font-bold tabular-nums"
                dir="ltr"
                inputMode="numeric"
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                placeholder="مثال: 5460"
              />
              {form.old_code && byCode.get(form.old_code)?.code_locked ? (
                <p className="mt-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  🔒 هذا الكود مرتبط بمحرّك القيود — تغييره غير مسموح، والباقي متاح.
                </p>
              ) : form.old_code ? (
                <p className="mt-1 text-[11px] text-olive-400">
                  تغيير الكود هنا ينقل كل القيود والتصنيفات تلقائياً للكود الجديد.
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-olive-400">أرقام من ٣ إلى ٦ خانات وغير مستخدم.</p>
              )}
            </div>
            <div>
              <label className="label" htmlFor="accName">
                الاسم
              </label>
              <input
                id="accName"
                className="input"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="اسم الحساب"
              />
            </div>
            <div>
              <label className="label" htmlFor="accKind">
                النوع
              </label>
              <select
                id="accKind"
                className="input"
                value={form.kind}
                onChange={(e) => {
                  const kind = e.target.value as AccountKind;
                  // الطبيعة الافتراضية: الأصول والمصروفات مدين، والباقي دائن
                  const nature =
                    kind === 'asset' || kind === 'expense' || kind === 'contra' ? 'debit' : 'credit';
                  setForm((f) => ({ ...f, kind, nature }));
                }}
              >
                {KIND_ORDER.map((k) => (
                  <option key={k} value={k}>
                    {KIND_AR[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="accNature">
                الطبيعة
              </label>
              <select
                id="accNature"
                className="input"
                value={form.nature}
                onChange={(e) => setForm((f) => ({ ...f, nature: e.target.value as 'debit' | 'credit' }))}
              >
                <option value="debit">مدين</option>
                <option value="credit">دائن</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="accParent">
                الحساب الأب
              </label>
              <select
                id="accParent"
                className="input"
                value={form.parent_code}
                onChange={(e) => setForm((f) => ({ ...f, parent_code: e.target.value }))}
              >
                <option value="">— حساب رئيسي (بدون أب) —</option>
                {rows
                  .filter((r) => r.code !== form.old_code && r.code !== form.code)
                  .map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.code} — {r.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="accSort">
                الترتيب
              </label>
              <input
                id="accSort"
                className="input tabular-nums"
                dir="ltr"
                inputMode="numeric"
                value={form.sort_order}
                onChange={(e) => setForm((f) => ({ ...f, sort_order: e.target.value }))}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-olive-700 dark:text-olive-200">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
            />
            الحساب نشط (متاح للاختيار في القيود والتصنيفات)
          </label>

          {error && <Notice type="error">{error}</Notice>}

          <div className="flex justify-end gap-2 border-t border-olive-200 pt-3 dark:border-olive-800">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              إلغاء
            </button>
            <button type="button" className="btn-primary" disabled={busy || pending} onClick={submit}>
              {busy || pending ? 'جارٍ الحفظ…' : 'حفظ'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
