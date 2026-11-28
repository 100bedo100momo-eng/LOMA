'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createCollectionAction } from '@/lib/actions';
import { Notice, SubmitButton } from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';
import type { Collection, PaymentMethod } from '@/lib/types';

interface CustomerLite {
  id: string;
  name: string;
  balance: number;
}

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'نقدي' },
  { value: 'wallet', label: 'محفظة إلكترونية' },
  { value: 'instapay', label: 'إنستاباي' },
  { value: 'card', label: 'بطاقة' },
  { value: 'credit', label: 'آجل' },
];

/** فاتورة جديدة: استخراج (بيع) أو تحصيل (سداد) */
export default function NewInvoicePage() {
  const [customers, setCustomers] = useState<CustomerLite[]>([]);
  const [recent, setRecent] = useState<Collection[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const selected = customers.find((c) => c.id === customerId) || null;

  const load = useCallback(async () => {
    const [{ data: rows }, { data: collections }] = await Promise.all([
      supabase.from('customers').select('id, name, balance').eq('archived', false).order('name'),
      supabase
        .from('collections')
        .select('id, collection_no, customer_name, amount, method, note, created_at')
        .order('created_at', { ascending: false })
        .limit(6),
    ]);
    setCustomers((rows ?? []) as unknown as CustomerLite[]);
    setRecent((collections ?? []) as unknown as Collection[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async () => {
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const res = await createCollectionAction({
        customer_id: customerId || null,
        customer_name: customerId ? null : customerName.trim() || null,
        amount: Number(amount),
        method,
        note: note.trim() || null,
      });
      setSuccess(`تم تسجيل فاتورة التحصيل ${res.collection_no} بمبلغ ${formatMoney(Number(amount))}`);
      setAmount('');
      setNote('');
      setCustomerName('');
      setCustomerId('');
      await load();
    } catch (e) {
      setError((e as Error).message || 'فشل تسجيل التحصيل');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">فاتورة جديدة</h1>
        <p className="text-sm text-olive-500 dark:text-olive-400">اختر نوع الفاتورة: استخراج (بيع) أو تحصيل (سداد)</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link
          href="/cashier"
          className="card flex flex-col gap-1 border-olive-300 p-4 transition hover:border-olive-500 dark:border-olive-800"
        >
          <span className="text-lg font-extrabold text-olive-800 dark:text-olive-50">فاتورة استخراج (بيع)</span>
          <span className="text-xs text-olive-500 dark:text-olive-400">
            خروج أصناف من المحل وعمل فاتورة بيع من شاشة الكاشير
          </span>
          <span className="mt-2 text-sm font-semibold text-olive-600 dark:text-olive-300">فتح الكاشير ←</span>
        </Link>
        <div className="card flex flex-col gap-1 border-2 border-olive-500 p-4">
          <span className="text-lg font-extrabold text-olive-800 dark:text-olive-50">فاتورة تحصيل (سداد)</span>
          <span className="text-xs text-olive-500 dark:text-olive-400">
            استلام مبلغ من عميل — يُخصم من رصيده ويصل إشعار للمالك
          </span>
          <span className="mt-2 text-sm font-semibold text-olive-600 dark:text-olive-300">النموذج بالأسفل ↓</span>
        </div>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      <div className="card flex flex-col gap-3 p-5">
        <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">بيانات التحصيل</h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="collectionCustomer">
              العميل
            </label>
            <select
              id="collectionCustomer"
              className="input"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">— بدون عميل مسجّل —</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {Number(c.balance) > 0 ? ` — مستحق ${formatMoney(c.balance)}` : ''}
                </option>
              ))}
            </select>
            {selected && (
              <p className="mt-1 text-xs text-olive-500 dark:text-olive-400">
                الرصيد المستحق: <span className="font-bold">{formatMoney(selected.balance)}</span>
              </p>
            )}
          </div>
          {!customerId && (
            <div>
              <label className="label" htmlFor="collectionName">
                اسم العميل (اختياري)
              </label>
              <input
                id="collectionName"
                className="input"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="اسم غير مسجّل"
              />
            </div>
          )}
          <div>
            <label className="label" htmlFor="collectionAmount">
              المبلغ
            </label>
            <input
              id="collectionAmount"
              className="input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div>
            <label className="label" htmlFor="collectionMethod">
              طريقة الدفع
            </label>
            <select
              id="collectionMethod"
              className="input"
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
            >
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="collectionNote">
            ملاحظات
          </label>
          <input
            id="collectionNote"
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="مثال: سداد جزء من حساب آجل"
          />
        </div>

        <div className="flex justify-end">
          <SubmitButton loading={saving} onClick={submit} type="button" disabled={!(Number(amount) > 0)}>
            حفظ فاتورة التحصيل
          </SubmitButton>
        </div>
      </div>

      {recent.length > 0 && (
        <div className="card p-5">
          <h2 className="mb-3 text-sm font-bold text-olive-800 dark:text-olive-50">آخر فواتير التحصيل</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الرقم</th>
                  <th className="py-2 pr-3 text-right font-semibold">العميل</th>
                  <th className="py-2 pr-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2 text-right font-semibold">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((row) => (
                  <tr key={row.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{row.collection_no}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{row.customer_name || '—'}</td>
                    <td className="py-2 pr-3 text-olive-500">{formatDateTime(row.created_at)}</td>
                    <td className="py-2 text-right font-bold text-green-600">{formatMoney(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
