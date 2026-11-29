'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createCustomerAction, customerPaymentAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Modal, Notice, SubmitButton } from '@/components/ui';
import { formatMoney } from '@/lib/format';

export default function CustomersPage() {
  const [customers, setCustomers] = useState<
    { id: string; name: string; phone: string; credit_balance: number }[]
  >([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [payOpen, setPayOpen] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [payAmount, setPayAmount] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('customers')
      .select('id, name, phone, balance')
      .is('deleted_at', null)
      .order('created_at', { ascending: false });
    if (error) setError(error.message);
    setCustomers(
      ((data ?? []) as unknown as { id: string; name: string; phone: string | null; balance: number }[]).map(
        (c) => ({ id: c.id, name: c.name, phone: c.phone || '—', credit_balance: c.balance })
      )
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addCustomer = async () => {
    setError('');
    try {
      await createCustomerAction({ name: newName, phone: newPhone });
      setSuccess('تم إضافة العميل');
      setNewName('');
      setNewPhone('');
      setAddOpen(false);
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  const pay = async () => {
    setError('');
    try {
      await customerPaymentAction({
        customer_id: payOpen!,
        actor_id: await currentUserId(),
        amount: parseFloat(payAmount),
      });
      setSuccess('تم تسجيل سداد العميل');
      setPayOpen(null);
      setPayAmount('');
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">العملاء</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">عملاء البيع الآجل والرصيد والتحصيل</p>
        </div>
        <button type="button" onClick={() => setAddOpen(true)} className="btn-primary">
          + عميل جديد
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      <div className="card p-5">
        {customers.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد عملاء</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الاسم</th>
                  <th className="py-2 pr-3 text-right font-semibold">التليفون</th>
                  <th className="py-2 pr-3 text-right font-semibold">الرصيد الآجل</th>
                  <th className="py-2 text-right font-semibold">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{c.name}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{c.phone}</td>
                    <td className={`py-2 pr-3 font-bold ${c.credit_balance > 0 ? 'text-amber-600' : 'text-green-600'}`}>
                      {formatMoney(c.credit_balance)}
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPayOpen(c.id);
                          setPayAmount('');
                        }}
                        className="btn-secondary !py-1.5 text-xs"
                      >
                        تحصيل
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="عميل جديد" size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">الاسم</label>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <div>
            <label className="label">التليفون</label>
            <input className="input" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          </div>
          <SubmitButton onClick={addCustomer}>إضافة</SubmitButton>
        </div>
      </Modal>

      <Modal open={!!payOpen} onClose={() => setPayOpen(null)} title="تحصيل رصيد العميل" size="sm">
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">المبلغ المدفوع</label>
            <input type="number" min="0" step="0.01" className="input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </div>
          <SubmitButton onClick={pay}>تسجيل التحصيل</SubmitButton>
        </div>
      </Modal>
    </div>
  );
}

async function currentUserId(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) throw new Error('يجب تسجيل الدخول');
  return session.user.id;
}
