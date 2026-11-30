'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { createOrderAction, setOrderStatusAction } from '@/lib/actions';
import { Modal, Notice, SubmitButton } from '@/components/ui';
import { formatDateTime, formatMoney, formatWeight } from '@/lib/format';
import type { Order, OrderStatus } from '@/lib/types';

interface ProductLite {
  id: string;
  name: string;
  unit: 'kg' | 'piece';
  price_sell: number;
}

interface Line {
  product_id: string | null;
  product_name: string;
  quantity: string;
  unit_price: string;
}

const STATUS_LABEL: Record<OrderStatus, string> = {
  open: 'مفتوح',
  ready: 'جاهز',
  done: 'تم التسليم',
  cancelled: 'ملغي',
};

const STATUS_CLASS: Record<OrderStatus, string> = {
  open: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  ready: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  done: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

const EMPTY_LINE: Line = { product_id: null, product_name: '', quantity: '1', unit_price: '' };

/** صفحة الطلبيات: إنشاء طلب جديد ومتابعة حالته */
export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([{ ...EMPTY_LINE }]);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('orders')
      .select(
        'id, order_no, customer_name, phone, status, total, note, created_at, order_items(product_id, product_name, quantity, unit_price, amount)'
      )
      .order('created_at', { ascending: false })
      .limit(100);
    if (loadError) setError(loadError.message);
    setOrders((data ?? []) as unknown as Order[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    supabase
      .from('products')
      .select('id, name, unit, price_sell')
      .eq('archived', false)
      .order('name')
      .then(({ data }) => setProducts((data ?? []) as unknown as ProductLite[]));
    // فتح نافذة الطلب تلقائياً عند الوصول من زر «طلب جديد»
    if (typeof window !== 'undefined' && window.location.search.includes('new=1')) {
      setOpen(true);
    }
  }, [load]);

  const resetForm = () => {
    setCustomerName('');
    setPhone('');
    setNote('');
    setLines([{ ...EMPTY_LINE }]);
  };

  const setLine = (index: number, patch: Partial<Line>) => {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const pickProduct = (index: number, productId: string) => {
    const product = products.find((p) => p.id === productId);
    if (!product) {
      setLine(index, { product_id: null, product_name: '' });
      return;
    }
    setLine(index, {
      product_id: product.id,
      product_name: product.name,
      unit_price: String(product.price_sell ?? ''),
    });
  };

  const total = lines.reduce((sum, line) => {
    const qty = Number(line.quantity) || 0;
    const price = Number(line.unit_price) || 0;
    return sum + qty * price;
  }, 0);

  const submit = async () => {
    setError('');
    setSuccess('');
    const items = lines
      .filter((line) => line.product_name.trim() && Number(line.quantity) > 0)
      .map((line) => ({
        product_id: line.product_id,
        product_name: line.product_name.trim(),
        quantity: Number(line.quantity),
        unit_price: Number(line.unit_price) || 0,
      }));
    if (items.length === 0) {
      setError('أضف صنفاً واحداً على الأقل');
      return;
    }
    setSaving(true);
    try {
      const res = await createOrderAction({
        customer_name: customerName.trim() || null,
        phone: phone.trim() || null,
        note: note.trim() || null,
        items,
      });
      setSuccess(`تم حفظ الطلب ${res.order_no}`);
      setOpen(false);
      resetForm();
      await load();
    } catch (e) {
      setError((e as Error).message || 'فشل حفظ الطلب');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (orderId: string, status: OrderStatus) => {
    setError('');
    try {
      await setOrderStatusAction({ order_id: orderId, status });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    } catch (e) {
      setError((e as Error).message || 'فشل تحديث الحالة');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">الطلبيات</h1>
          <p className="text-sm text-olive-500 dark:text-olive-400">
            طلبات العملاء وحالتها — ويصل إشعار للمالك بكل طلب جديد
          </p>
        </div>
        <button type="button" onClick={() => setOpen(true)} className="btn-primary">
          + طلب جديد
        </button>
      </div>

      {error && <Notice type="error">{error}</Notice>}
      {success && <Notice type="success">{success}</Notice>}

      {loading ? (
        <div className="card p-8 text-center text-sm text-olive-400">
          <span className="spinner" /> جارٍ التحميل…
        </div>
      ) : orders.length === 0 ? (
        <div className="card p-8 text-center text-sm text-olive-400">لا توجد طلبات بعد</div>
      ) : (
        <div className="flex flex-col gap-3">
          {orders.map((order) => (
            <div key={order.id} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-olive-800 dark:text-olive-50">{order.order_no}</span>
                  <span className={`badge ${STATUS_CLASS[order.status]}`}>{STATUS_LABEL[order.status]}</span>
                </div>
                <div className="text-sm font-bold text-olive-700 dark:text-olive-200">
                  {formatMoney(order.total)}
                </div>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-olive-500 dark:text-olive-400">
                <span>{order.customer_name || 'بدون اسم'}</span>
                {order.phone && <span dir="ltr">{order.phone}</span>}
                <span>{formatDateTime(order.created_at)}</span>
              </div>
              {order.note && <p className="mt-2 text-xs text-olive-600 dark:text-olive-300">{order.note}</p>}
              {order.order_items && order.order_items.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                  {order.order_items.map((item, i) => (
                    <li
                      key={`${order.id}-${i}`}
                      className="rounded-lg bg-olive-50 px-2 py-1 text-olive-700 dark:bg-olive-900/30 dark:text-olive-200"
                    >
                      {item.product_name} — {formatWeight(item.quantity)} × {formatMoney(item.unit_price)}
                    </li>
                  ))}
                </ul>
              )}
              {order.status !== 'done' && order.status !== 'cancelled' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {order.status === 'open' && (
                    <button
                      type="button"
                      onClick={() => changeStatus(order.id, 'ready')}
                      className="btn-secondary !py-1.5 text-xs"
                    >
                      تم التحضير
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => changeStatus(order.id, 'done')}
                    className="btn-primary !py-1.5 text-xs"
                  >
                    تم التسليم
                  </button>
                  <button
                    type="button"
                    onClick={() => changeStatus(order.id, 'cancelled')}
                    className="btn-danger !py-1.5 text-xs"
                  >
                    إلغاء
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="طلب جديد" size="lg">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="orderCustomer">
                اسم العميل
              </label>
              <input
                id="orderCustomer"
                className="input"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="اسم العميل"
              />
            </div>
            <div>
              <label className="label" htmlFor="orderPhone">
                الهاتف
              </label>
              <input
                id="orderPhone"
                className="input"
                inputMode="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01xxxxxxxxx"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {lines.map((line, index) => (
              <div key={index} className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-12 sm:col-span-5">
                  <label className="label">الصنف</label>
                  <select
                    className="input"
                    value={line.product_id ?? ''}
                    onChange={(e) => pickProduct(index, e.target.value)}
                  >
                    <option value="">— اختر صنفاً —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <label className="label">الكمية</label>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(e) => setLine(index, { quantity: e.target.value })}
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <label className="label">السعر</label>
                  <input
                    className="input"
                    inputMode="decimal"
                    value={line.unit_price}
                    onChange={(e) => setLine(index, { unit_price: e.target.value })}
                  />
                </div>
                <div className="col-span-4 flex gap-1 sm:col-span-3">
                  <button
                    type="button"
                    className="btn-secondary w-full !py-2 text-xs"
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                    disabled={lines.length === 1}
                  >
                    حذف
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className="btn-ghost self-start !px-2 !py-1 text-xs"
              onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
            >
              + صنف آخر
            </button>
          </div>

          <div>
            <label className="label" htmlFor="orderNote">
              ملاحظات
            </label>
            <textarea
              id="orderNote"
              className="input"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="أي تفاصيل إضافية…"
            />
          </div>

          <div className="flex items-center justify-between border-t border-olive-200 pt-3 dark:border-olive-800">
            <span className="text-sm text-olive-500 dark:text-olive-400">الإجمالي</span>
            <span className="text-lg font-extrabold text-olive-800 dark:text-olive-50">{formatMoney(total)}</span>
          </div>

          {error && <Notice type="error">{error}</Notice>}

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              إلغاء
            </button>
            <SubmitButton loading={saving} onClick={submit} type="button">
              حفظ الطلب
            </SubmitButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
