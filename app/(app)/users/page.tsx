'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createUserAction, updateRoleAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Notice, SubmitButton } from '@/components/ui';
import type { Role } from '@/lib/types';

const ROLE_LABEL: Record<Role, string> = {
  owner: 'مالك',
  seller: 'بائع (كاشير)',
  storekeeper: 'أمين مخزن',
};

export default function UsersPage() {
  const [users, setUsers] = useState<{ id: string; email: string; full_name: string; role: Role; active: boolean }[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<Role>('seller');

  const load = useCallback(async () => {
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, active');
    if (error) {
      setError(error.message);
      return;
    }
    // جلب البريد لكل مستخدم من auth.users (عبر RPC مساعد إن لزم، لكننا نستخدم join بسيط)
    const emails: Record<string, string> = {};
    await Promise.all(
      (profiles ?? []).map(async (p) => {
        const { data } = await supabase.from('auth.users').select('email').eq('id', p.id).single();
        if (data) emails[p.id] = data.email || '';
      })
    );
    setUsers(
      (profiles ?? []).map((p) => ({
        id: p.id,
        email: emails[p.id] || '',
        full_name: p.full_name || '',
        role: p.role as Role,
        active: p.active,
      }))
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addUser = async () => {
    setError('');
    try {
      await createUserAction({ email: newEmail, password: newPassword, full_name: newName, role: newRole });
      setSuccess('تم إنشاء حساب المستخدم');
      setNewEmail('');
      setNewPassword('');
      setNewName('');
      setNewRole('seller');
      setAddOpen(false);
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  const changeRole = async (id: string, role: Role) => {
    setError('');
    try {
      await updateRoleAction({ profile_id: id, role });
      setSuccess('تم تغيير الدور');
      load();
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'حدث خطأ');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">المستخدمون</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">إدارة الأدوار — 3 أدوار فقط (مالك / بائع / أمين مخزن)</p>
        </div>
        <button type="button" onClick={() => setAddOpen(true)} className="btn-primary">
          + مستخدم جديد
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      <div className="card p-5">
        {users.length === 0 ? (
          <p className="py-8 text-center text-sm text-olive-400">لا توجد حسابات</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-olive-200 text-olive-500 dark:border-olive-800">
                  <th className="py-2 pr-3 text-right font-semibold">الاسم</th>
                  <th className="py-2 pr-3 text-right font-semibold">البريد</th>
                  <th className="py-2 pr-3 text-right font-semibold">الدور</th>
                  <th className="py-2 text-right font-semibold">تغيير الدور</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-olive-100 dark:border-olive-900/50">
                    <td className="py-2 pr-3 font-semibold">{u.full_name || u.email}</td>
                    <td className="py-2 pr-3 text-olive-600 dark:text-olive-300">{u.email}</td>
                    <td className="py-2 pr-3">
                      <span className={`badge ${u.role === 'owner' ? 'badge-red' : 'badge-green'}`}>
                        {ROLE_LABEL[u.role]}
                      </span>
                    </td>
                    <td className="py-2">
                      <select
                        className="input !py-1.5 text-xs"
                        value={u.role}
                        onChange={(e) => changeRole(u.id, e.target.value as Role)}
                        disabled={u.role === 'owner'}
                      >
                        <option value="seller">بائع</option>
                        <option value="storekeeper">أمين مخزن</option>
                        <option value="owner">مالك</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-sm p-5">
            <h2 className="mb-4 text-lg font-bold text-olive-800 dark:text-olive-50">مستخدم جديد</h2>
            <div className="flex flex-col gap-3">
              <div>
                <label className="label">البريد</label>
                <input className="input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              </div>
              <div>
                <label className="label">كلمة المرور</label>
                <input className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </div>
              <div>
                <label className="label">الاسم</label>
                <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </div>
              <div>
                <label className="label">الدور</label>
                <select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
                  <option value="seller">بائع (كاشير)</option>
                  <option value="storekeeper">أمين مخزن</option>
                  <option value="owner">مالك</option>
                </select>
              </div>
              <SubmitButton onClick={addUser}>إنشاء الحساب</SubmitButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
