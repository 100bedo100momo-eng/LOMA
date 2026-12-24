'use server';

import { revalidatePath } from 'next/cache';
import { getProfile } from './auth';
import { supabaseServer } from './supabase/server';
import { supabaseAdmin } from './supabase/admin';
import { storeDateKey } from './format';
import { createClient } from '@supabase/supabase-js';
import {
  createSaleSchema,
  createReturnSchema,
  createPurchaseSchema,
  createBatchSchema,
  adjustStockSchema,
  countStockSchema,
  expenseSchema,
  openShiftSchema,
  closeShiftSchema,
  saveDailyReportSchema,
  registerReturnSchema,
  employeeSchema,
  attendancePunchSchema,
  attendanceMarkSchema,
  employeeAdjustmentSchema,
  payrollSettleSchema,
  payrollPaySchema,
  saveShiftReportSchema,
  deleteReportSchema,
  createUserSchema,
  updateRoleSchema,
  updatePriceSchema,
  updateProductSchema,
  updateProductLabelSchema,
  createProductSchema,
  softDeleteSaleSchema,
  voidInvoiceSchema,
  customerSchema,
  customerPaymentSchema,
  createOrderSchema,
  orderStatusSchema,
  createCollectionSchema,
  changePasswordSchema,
  settingsSchema,
  printSettingsSchema,
  attendanceSessionSchema,
  attendanceSessionDeleteSchema,
  terminateEmployeeSchema,
  rehireEmployeeSchema,
  hourlyPaySchema,
  payrollSetPaidSchema,
  adjustmentUpdateSchema,
  expenseCategorySchema,
  compositeSchema,
  supplierSchema,
  accountSaveSchema,
  accountArchiveSchema,
  quickPicksSchema,
  publicOrderSettingsSchema,
  publicCatalogSetSchema,
  publicOrderStatusSchema,
} from './validation';
import { roundMoney, roundWeight } from './format';
import { shiftLabel, shiftPeriod, shiftPeriodFromHour } from './shifts';
import { ActionError } from './errors';
import type { Role } from './types';
import { can, parseFeatures, parsePermissions, type PermKey } from './permissions';
import { parsePrintSettings } from './label';
import { getSettings } from './settings';
import { z } from 'zod';

/** فحص الدور قبل أي عملية (الواجهة وحدها ليست حماية) */
async function checkRole(allowed: Role[]): Promise<{ userId: string; name: string; role: Role }> {
  const profile = await getProfile();
  if (!profile) throw new ActionError('يجب تسجيل الدخول أولاً');
  if (!profile.active) throw new ActionError('الحساب معطل');
  if (!allowed.includes(profile.role)) throw new ActionError('غير مصرّح لك بهذا الإجراء');
  return {
    userId: profile.id,
    name: profile.full_name || profile.id,
    role: profile.role,
  };
}


/**
 * ضبط كلمة مرور مستخدم بحيث تعمل مع `signInWithPassword`.
 *
 * GoTrue يفرض ٦ خانات كحد أدنى، لكن التطبيق يسمح بـ ٤ أرقام (PIN).
 * لذلك:
 *   ١) نضبط كلمة انتقالية ≥٦ عبر admin API  → يكتب GoTrue الهاش الصحيح
 *   ٢) ثم نستبدل الهاش مباشرة في auth.users بقيمة bcrypt للكلمة القصيرة
 *      عبر دالة القاعدة (pgcrypto) — نفس خوارزمية GoTrue ($2a$)
 *
 * بهذا تعمل الكلمة القصيرة عند الدخول، ولا تُكتب كلمة انتقالية أبداً
 * في هاش الحساب.
 */
async function setUserPassword(userId: string, password: string): Promise<string | null> {
  if (password.length >= 6) {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { password });
    return error ? error.message || 'فشل تغيير كلمة المرور' : null;
  }

  // كلمة قصيرة (٤–٥ خانات): انتقالية ≥٦ ثم هاش مباشر
  const bridge = `LomaBridge-${crypto.randomUUID()}`;
  const { error: bridgeError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    password: bridge,
  });
  if (bridgeError) return bridgeError.message || 'فشل تغيير كلمة المرور';

  const { error: pinError } = await supabaseAdmin.rpc('rpc_set_user_password', {
    p_uid: userId,
    p_password: password,
  });
  if (pinError) return pinError.message || 'فشل ضبط كلمة المرور';

  return null;
}


/** فحص صلاحية من إعدادات المالك (بالإضافة إلى الدور) */
async function checkPermission(keys: PermKey[]): Promise<{ userId: string; name: string; role: Role }> {
  const profile = await getProfile();
  if (!profile) throw new ActionError('يجب تسجيل الدخول أولاً');
  if (!profile.active) throw new ActionError('الحساب معطل');

  if (profile.role !== 'owner') {
    const settings = await getSettings();
    const allowed = keys.some((key) => can(profile.role, key, settings.permissions));
    if (!allowed) throw new ActionError('غير مصرّح لك بهذا الإجراء');
  }

  return {
    userId: profile.id,
    name: profile.full_name || profile.id,
    role: profile.role,
  };
}

/** تسجيل دخول النشاط الحسّاس في سجل التدقيق */
async function audit(actorId: string, actorName: string, action: string, entity: string, entityId: string | null, details: Record<string, unknown> = {}) {
  await supabaseServer.rpc('rpc_audit', {
    p_actor_id: actorId,
    p_actor_name: actorName,
    p_action: action,
    p_entity: entity,
    p_entity_id: entityId as never,
    p_details: details,
  });
}

// ===========================================================================
// البيع والمرتجع
// ===========================================================================

/** تسجيل بيع (ذرّي). idempotency يمنع الفاتورة المكررة عند الضغط المزدوج. */
export async function createSaleAction(input: unknown) {
  const parsed = createSaleSchema.parse(input);
  const { userId, name } = await checkPermission(['cashier', 'invoice_new']);

  // يُسجّل البيع باسم المستخدم المسجل حالياً فقط
  const sellerId = userId;
  const items = parsed.items.map((item) => ({
    product_id: item.product_id,
    quantity: roundWeight(item.quantity),
    unit_price: roundMoney(item.unit_price),
    amount: item.amount != null ? roundMoney(item.amount) : undefined,
    amount_mode: item.amount_mode ?? false,
    // نوع السعر والوحدة يُتحققان أيضاً داخل rpc_create_sale (طبقة الحفظ)
    price_type: item.price_type ?? 'retail',
    unit: item.unit ?? null,
  }));

  const { data, error } = await supabaseServer.rpc('rpc_create_sale', {
    p_idempotency_key: parsed.idempotency_key,
    p_seller_id: sellerId,
    p_shift_id: parsed.shift_id ?? null,
    p_customer_id: parsed.customer_id ?? null,
    p_customer_name: parsed.customer_name ?? null,
    p_customer_phone: parsed.customer_phone ?? null,
    p_is_credit: parsed.is_credit,
    p_items: items,
    p_discount: roundMoney(parsed.discount),
    p_paid_amount: roundMoney(parsed.paid_amount),
    p_payments: parsed.payments,
    p_payment_method: parsed.payment_method,
    p_note: parsed.note ?? null,
  });

  if (error) {
    const msg = error.message || 'فشل تسجيل الفاتورة';
    if (msg.includes('غير كافي') || msg.includes('الرصيد')) {
      throw new ActionError(`${msg} — تأكد من المخزون`);
    }
    throw new ActionError(msg);
  }

  await audit(userId, name, 'sale_create', 'sales', (data?.[0]?.sale_id as string) || null, {
    invoice_no: data?.[0]?.invoice_no,
    total: data?.[0]?.total,
  });
  revalidatePath('/cashier');
  revalidatePath('/invoices');
  return data?.[0];
}

/**
 * مرتجع كامل أو جزئي (ذرّي).
 *
 * كانت هذه الدالة تنادي rpc_create_return القديمة التي تُنشئ صف مرتجع
 * وتُرجع المخزون لكنها **لا تُدرج قيداً محاسبياً ولا حركة خزنة** —
 * فيخرج مرتجع نقدي بلا أثر في الدفتر ولا نقص في الخزنة. صارت تنادي
 * rpc_register_return (المسار الموحّد) الذي يفعل الثلاثة معاً.
 */
export async function createReturnAction(input: unknown) {
  const parsed = createReturnSchema.parse(input);
  const { userId, name } = await checkPermission(['cashier', 'invoice_new']);

  const { data, error } = await supabaseServer.rpc('rpc_register_return', {
    p_sale_id: parsed.sale_id,
    p_customer_name: null,
    p_customer_phone: null,
    p_reason: 'مرتجع من الفاتورة',
    p_disposition: 'stock',
    p_refund_method: parsed.payment_method === 'credit' ? 'credit' : 'cash',
    p_note: parsed.note ?? null,
    p_items: parsed.items.map((item) => ({
      product_id: item.product_id,
      quantity: roundWeight(item.quantity),
    })),
  });

  if (error) {
    throw new ActionError(error.message || 'فشل المرتجع');
  }

  const row = (data as { id: string; return_no: number; return_total: number }[] | null)?.[0] ?? null;
  await audit(userId, name, 'sale_return', 'returns', row?.id ?? null, {
    return_no: row?.return_no,
    total: row?.return_total,
  });
  revalidatePath('/invoices');
  revalidatePath('/cashier');
  revalidatePath('/returns');
  revalidatePath('/accounts');
  return row ? { return_id: row.id, invoice_no: row.return_no, total: row.return_total } : null;
}

// ===========================================================================
// المشتريات والموردون
// ===========================================================================

/** شراء (ذرّي) — المالك فقط */
export async function createPurchaseAction(input: unknown) {
  const parsed = createPurchaseSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const items = parsed.items.map((item) => ({
    product_id: item.product_id,
    quantity: roundWeight(item.quantity),
    unit_cost: roundMoney(item.unit_cost),
    purchase_unit: item.purchase_unit ?? null,
  }));

  const { data, error } = await supabaseServer.rpc('rpc_create_purchase', {
    p_supplier_id: parsed.supplier_id ?? null,
    p_seller_id: userId,
    p_items: items,
    p_paid_amount: roundMoney(parsed.paid_amount),
    p_note: parsed.note ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل الشراء');

  await audit(userId, name, 'purchase_create', 'purchases', (data?.[0]?.purchase_id as string) || null, {
    invoice_no: data?.[0]?.invoice_no,
    total: data?.[0]?.total,
  });
  revalidatePath('/purchases');
  revalidatePath('/inventory');
  revalidatePath('/deliveries');
  return data?.[0];
}

/** تأكيد استلام توريد (البائع) */
export async function confirmDeliveryAction(purchaseId: string) {
  const { userId } = await checkPermission(['deliveries', 'inventory']);
  const { error } = await supabaseServer
    .from('purchases')
    .update({ status: 'received' })
    .eq('id', purchaseId);
  if (error) throw new ActionError('فشل تأكيد الاستلام');
  revalidatePath('/deliveries');
  revalidatePath('/purchases');
  return { ok: true, by: userId };
}

// ===========================================================================
// الإنتاج والمخزون
// ===========================================================================

/** تشغيلة إنتاج (ذرّية) — أمين المخزن أو المالك */
export async function createBatchAction(input: unknown) {
  const parsed = createBatchSchema.parse(input);
  const { userId, name } = await checkPermission(['inventory']);

  const { data, error } = await supabaseServer.rpc('rpc_create_batch', {
    p_product_id: parsed.product_id,
    p_storekeeper_id: userId,
    p_batch_no: parsed.batch_no,
    p_quantity: roundWeight(parsed.quantity),
    p_produced_at: parsed.produced_at || undefined,
    p_expires_at: parsed.expires_at || null,
    p_cost: roundMoney(parsed.cost),
    p_note: parsed.note ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل إنتاج التشغيلة');

  await audit(userId, name, 'batch_create', 'batches', (data?.[0]?.batch_id as string) || null, {
    batch_no: data?.[0]?.batch_no,
    quantity: data?.[0]?.quantity,
  });
  revalidatePath('/inventory');
  revalidatePath('/production');
  return data?.[0];
}

/** تسوية مخزون / هالك */
export async function adjustStockAction(input: unknown) {
  const parsed = adjustStockSchema.parse(input);
  const { userId, name } = await checkPermission(['inventory']);

  const { data, error } = await supabaseServer.rpc('rpc_adjust_stock', {
    p_product_id: parsed.product_id,
    p_actor_id: userId,
    p_quantity: roundWeight(parsed.quantity),
    p_type: parsed.type,
    p_note: parsed.note,
  });

  if (error) throw new ActionError(error.message || 'فشل تسوية المخزون');

  await audit(userId, name, 'stock_adjust', 'stock_movements', (data?.[0]?.movement_id as string) || null, {
    product_id: parsed.product_id,
    quantity: parsed.quantity,
    type: parsed.type,
  });
  revalidatePath('/inventory');
  return data?.[0];
}

/** جرد — تسوية حسب الفرق */
export async function countStockAction(input: unknown) {
  const parsed = countStockSchema.parse(input);
  // الجرد للمالك فقط (مطلوب في 0015): أمين المخزن لا يعدّل أرصدة الجرد
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_count_stock', {
    p_product_id: parsed.product_id,
    p_actor_id: userId,
    p_actual_qty: roundWeight(parsed.actual_qty),
    p_note: parsed.note ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل الجرد');

  await audit(userId, name, 'stock_count', 'stock_movements', (data?.[0]?.movement_id as string) || null, {
    product_id: parsed.product_id,
    difference: data?.[0]?.difference,
  });
  revalidatePath('/inventory');
  return data?.[0];
}

// ===========================================================================
// المصروفات والورديات
// ===========================================================================

/** تسجيل مصروف من درج الكاشير */
export async function createExpenseAction(input: unknown) {
  const parsed = expenseSchema.parse(input);
  const { userId } = await checkPermission(['expenses', 'cashier']);

  const { data, error } = await supabaseServer.rpc('rpc_create_expense', {
    p_amount: roundMoney(parsed.amount),
    p_category: parsed.category,
    p_note: parsed.note,
    p_seller_id: userId,
    p_shift_id: parsed.shift_id ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل تسجيل المصروف');
  revalidatePath('/expenses');
  revalidatePath('/cashier');
  return data?.[0];
}

/**
 * فتح وردية بعدّ النقدية.
 * اسم الوردية = اسم الكاشير الذي فتحها + الفترة (صباحية/مسائية).
 * الفترة تُحسب من وقت الفتح على السيرفر (توقيت مصر) أو من الفترة التي اختارها الكاشير.
 */
export async function openShiftAction(input: unknown) {
  const parsed = openShiftSchema.parse(input);
  const { userId, name } = await checkPermission(['shifts', 'cashier']);

  const { data, error } = await supabaseServer.rpc('rpc_open_shift', {
    p_seller_id: userId,
    p_opening_cash: roundMoney(parsed.opening_cash),
    p_period: parsed.period ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل فتح الوردية');

  const row = (data?.[0] ?? {}) as { shift_id?: string; opened_at?: string; period?: string; label?: string };
  const shiftId = row.shift_id ?? null;
  const chosenPeriod = row.period ?? parsed.period ?? null;
  const period = chosenPeriod
    ? shiftPeriodFromHour(chosenPeriod === 'evening' ? 18 : 9)
    : shiftPeriod(row.opened_at ?? new Date());
  const label = row.label ?? shiftLabel(row.opened_at ?? new Date(), name);

  await audit(userId, name, 'shift_open', 'shifts', shiftId, {
    label,
    period: period.key,
    period_label: period.label,
    opening_cash: roundMoney(parsed.opening_cash),
  });

  revalidatePath('/cashier');
  revalidatePath('/shifts');
  return { ...row, shift_id: shiftId, shift_label: label, period: period.key };
}

/** تقفيل وردية — يعرض المتوقع مقابل المعدود والفرق */
export async function closeShiftAction(input: unknown) {
  const parsed = closeShiftSchema.parse(input);
  const { userId, name } = await checkPermission(['shifts', 'cashier']);

  const { data, error } = await supabaseServer.rpc('rpc_close_shift', {
    p_shift_id: parsed.shift_id,
    p_seller_id: userId,
    p_closing_cash: roundMoney(parsed.closing_cash),
    p_note: parsed.note ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل تقفيل الوردية');

  await audit(userId, name, 'shift_close', 'shifts', parsed.shift_id, {
    closing_cash: roundMoney(parsed.closing_cash),
    expected_cash: data?.[0]?.expected_cash ?? null,
    difference: data?.[0]?.difference ?? null,
  });

  revalidatePath('/cashier');
  revalidatePath('/shifts');
  revalidatePath('/reports');
  return data?.[0];
}

/** حفظ تقرير الوردية في الجدول الاسترجاعي (المالك فقط) */
export async function saveShiftReportAction(input: unknown) {
  const parsed = saveShiftReportSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_save_shift_report', {
    p_shift_id: parsed.shift_id,
    p_note: parsed.note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ تقرير الوردية');

  await audit(userId, name, 'shift_report_save', 'shift_reports', parsed.shift_id, {
    report_id: data ?? null,
  });
  revalidatePath('/reports');
  return { report_id: data as string };
}

/** حفظ تقرير اليومية في الجدول الاسترجاعي (المالك فقط) */
export async function saveDailyReportAction(input: unknown) {
  const parsed = saveDailyReportSchema.parse(input ?? {});
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_save_daily_report', {
    p_day: parsed.day || null,
    p_note: parsed.note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ تقرير اليومية');

  await audit(userId, name, 'daily_report_save', 'daily_reports', parsed.day || null, {
    report_id: data ?? null,
  });
  revalidatePath('/reports');
  return { report_id: data as string };
}

/** حذف لقطة من الجدول الاسترجاعي (المالك فقط) */
export async function deleteReportAction(input: unknown) {
  const parsed = deleteReportSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseServer.rpc('rpc_delete_report', {
    p_kind: parsed.kind,
    p_id: parsed.id,
  });
  if (error) throw new ActionError(error.message || 'فشل حذف التقرير');

  await audit(userId, name, `${parsed.kind}_report_delete`, `${parsed.kind}_reports`, parsed.id);
  revalidatePath('/reports');
  return { ok: true };
}

// ===========================================================================
// إدارة المستخدمين (المالك فقط)
// ===========================================================================

/** إنشاء مستخدم وتعيين دوره (المالك) — الدخول برقم فقط، والبريد يُولَّد تلقائياً */
export async function createUserAction(input: unknown) {
  const parsed = createUserSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  // منع تكرار رقم الدخول
  const { data: existing } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('login_no', parsed.login_no)
    .maybeSingle();
  if (existing) throw new ActionError('رقم الدخول مستخدم بالفعل');

  // بريد داخلي يُولَّد من رقم الدخول (لا يظهر في واجهة الدخول)
  const email = `user${parsed.login_no}@loma.local`;

  // GoTrue يشترط 6 أحرف فأكثر في createUser، فإذا كانت كلمة المرور أقل من 6 أحرف
  // GoTrue يفرض ٦ خانات كحد أدنى. ندخل بكلمة انتقالية ≥٦ ثم نضبطها
  // بالقيمة المطلوبة (ولو ٤ أرقام) عبر helpers.setUserPassword مباشرة —
  // لا نستخدم rpc_set_user_password القديمة (تكتب الهاش خارج GoTrue).
  const initialPassword =
    parsed.password.length >= 6 ? parsed.password : `Loma${parsed.password}Init`;

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password: initialPassword,
    email_confirm: true,
    user_metadata: { full_name: parsed.full_name ?? '' },
  });
  if (error) throw new ActionError(error.message || 'فشل إنشاء المستخدم');

  const newUserId = data.user.id;

  if (parsed.password.length < 6) {
    const pwErr = await setUserPassword(newUserId, parsed.password);
    if (pwErr) throw new ActionError(pwErr);
  }
  const { error: profileError } = await supabaseAdmin.from('profiles').insert({
    id: newUserId,
    role: parsed.role,
    full_name: parsed.full_name ?? null,
    phone: parsed.phone ?? null,
    login_no: parsed.login_no,
    active: true,
  });
  if (profileError) throw new ActionError(profileError.message || 'فشل إنشاء ملف المستخدم');

  await audit(userId, name, 'user_create', 'profiles', newUserId, {
    login_no: parsed.login_no,
    role: parsed.role,
  });
  revalidatePath('/users');
  return { ok: true, user_id: newUserId };
}

/** تغيير دور مستخدم (المالك) */
export async function updateRoleAction(input: unknown) {
  const parsed = updateRoleSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseAdmin
    .from('profiles')
    .update({ role: parsed.role })
    .eq('id', parsed.profile_id);
  if (error) throw new ActionError(error.message || 'فشل تغيير الدور');

  await audit(userId, name, 'role_change', 'profiles', parsed.profile_id, {
    new_role: parsed.role,
  });
  revalidatePath('/users');
  return { ok: true };
}

// ===========================================================================
// المنتجات والفواتير (المالك)
// ===========================================================================

/** تعديل سعر بيع صنف (المالك) — مع سجل تدقيق */
export async function updateProductPriceAction(input: unknown) {
  const parsed = updatePriceSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseAdmin
    .from('products')
    .update({ price_sell: roundMoney(parsed.price_sell) })
    .eq('id', parsed.product_id);
  if (error) throw new ActionError(error.message || 'فشل تعديل السعر');

  await audit(userId, name, 'price_update', 'products', parsed.product_id, {
    new_price: parsed.price_sell,
  });
  revalidatePath('/products');
  revalidatePath('/cashier');
  return { ok: true };
}

/** تعديل بيانات منتج (المالك) */
export async function updateProductAction(input: unknown) {
  const parsed = updateProductSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseAdmin
    .from('products')
    .update({
      name: parsed.name,
      unit: parsed.unit,
      price_sell: roundMoney(parsed.price_sell),
      // غياب الحقل = لا نلمس سعر الجملة (توافق مع نسخة قديمة من الشاشة)،
      // وnull الصريح = مسح السعر.
      ...(parsed.price_wholesale !== undefined
        ? {
            price_wholesale:
              parsed.price_wholesale != null ? roundMoney(parsed.price_wholesale) : null,
          }
        : {}),
      price_cost: roundMoney(parsed.price_cost),
      min_order: roundWeight(parsed.min_order),
      barcode: parsed.barcode ?? null,
      category: parsed.category ?? null,
      description: parsed.description ?? null,
      image_url: parsed.image_url ?? null,
      archived: parsed.archived,
    })
    .eq('id', parsed.product_id);
  if (error) throw new ActionError(error.message || 'فشل تعديل المنتج');

  await audit(userId, name, 'product_update', 'products', parsed.product_id, {
    name: parsed.name,
    price_sell: parsed.price_sell,
    price_wholesale: parsed.price_wholesale ?? null,
  });
  revalidatePath('/products');
  revalidatePath('/cashier');
  revalidatePath('/inventory');
  return { ok: true };
}

/**
 * حفظ بيانات الليبل الثابتة على المنتج (المكونات / العبوة / الوزن / الباركود).
 * الصلاحية: المالك فقط (نفس صلاحية تعديل المنتج). الملكية: المنتج موجود وغير محذوف.
 * الإدخال يُنظف ويُتحقق منه بـ updateProductLabelSchema قبل أي كتابة.
 */
export async function updateProductLabelAction(input: unknown) {
  const parsed = updateProductLabelSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data: existing, error: findError } = await supabaseAdmin
    .from('products')
    .select('id, name')
    .eq('id', parsed.product_id)
    .is('deleted_at', null)
    .maybeSingle();
  if (findError) throw new ActionError(findError.message || 'تعذر قراءة المنتج');
  if (!existing) throw new ActionError('المنتج غير موجود أو محذوف');

  const patch: Record<string, string | null> = {};
  if (parsed.label_ingredients !== undefined) patch.label_ingredients = parsed.label_ingredients || null;
  if (parsed.label_pack_type !== undefined) patch.label_pack_type = parsed.label_pack_type || null;
  if (parsed.label_weight !== undefined) patch.label_weight = parsed.label_weight || null;
  if (parsed.barcode !== undefined) patch.barcode = parsed.barcode || null;

  const { error } = await supabaseAdmin
    .from('products')
    .update(patch)
    .eq('id', parsed.product_id)
    .is('deleted_at', null);
  if (error) {
    if (error.code === '23505') throw new ActionError('الباركود ده مستخدم في منتج تاني');
    throw new ActionError(error.message || 'فشل حفظ بيانات الليبل');
  }

  // سجل التدقيق: أسماء الحقول فقط، بدون القيم
  await audit(userId, name, 'product_label_update', 'products', parsed.product_id, {
    product: existing.name,
    fields: Object.keys(patch),
  });
  revalidatePath('/qr-studio');
  revalidatePath('/products');
  return { ok: true, fields: patch };
}

/** إضافة منتج جديد (المالك) */
export async function createProductAction(input: unknown) {
  const parsed = createProductSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseAdmin
    .from('products')
    .insert({
      name: parsed.name,
      unit: parsed.unit,
      price_sell: roundMoney(parsed.price_sell),
      price_wholesale:
        parsed.price_wholesale != null ? roundMoney(parsed.price_wholesale) : null,
      price_cost: roundMoney(parsed.price_cost),
      min_order: roundWeight(parsed.min_order),
      barcode: parsed.barcode ?? null,
      category: parsed.category ?? null,
      description: parsed.description ?? null,
      archived: false,
      image_url: parsed.image_url ?? null,
    })
    .select('id')
    .single();
  if (error) throw new ActionError(error.message || 'فشل إضافة المنتج');

  await audit(userId, name, 'product_create', 'products', data.id, {
    name: parsed.name,
    price_wholesale: parsed.price_wholesale ?? null,
  });
  revalidatePath('/products');
  revalidatePath('/cashier');
  return { ok: true, id: data.id };
}

/** أرشفة منتج (المالك) */
export async function archiveProductAction(productId: string) {
  const { userId, name } = await checkRole(['owner']);
  const { error } = await supabaseAdmin
    .from('products')
    .update({ archived: true })
    .eq('id', productId);
  if (error) throw new ActionError(error.message || 'فشل أرشفة المنتج');
  await audit(userId, name, 'product_archive', 'products', productId, {});
  revalidatePath('/products');
  return { ok: true };
}

/** حذف منتج (المالك فقط) — حذف ناعم: يختفي من الكاشير والمخزون، ويبقى في الفواتير القديمة */
export async function deleteProductAction(productId: string) {
  const id = z.string().uuid('معرّف المنتج غير صحيح').parse(productId);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseAdmin
    .from('products')
    .update({ deleted_at: new Date().toISOString(), archived: true })
    .eq('id', id);
  if (error) throw new ActionError(error.message || 'فشل حذف المنتج');

  await audit(userId, name, 'product_delete', 'products', id, {});
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/cashier');
  revalidatePath('/purchases');
  return { ok: true };
}

/**
 * حذف فاتورة بيع/مرتجع (المالك فقط).
 * الحذف يجري داخل دالة قاعدة البيانات rpc_void_sale: إرجاع المخزون،
 * تصحيح رصيد العميل الآجل، إزالة الإشعار، وتسجيل العملية في التدقيق.
 */
export async function deleteSaleInvoiceAction(input: unknown) {
  const parsed = voidInvoiceSchema.parse(input);
  const { userId } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_void_sale', {
    p_sale_id: parsed.id,
    p_actor_id: userId,
  });
  if (error) throw new ActionError(error.message || 'فشل حذف الفاتورة');

  revalidatePath('/invoices');
  revalidatePath('/dashboard');
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/reports');
  revalidatePath('/notifications');
  return { ok: true, result: data };
}

/** حذف فاتورة تحصيل (المالك فقط) — يرجع المبلغ لرصيد العميل */
export async function deleteCollectionInvoiceAction(input: unknown) {
  const parsed = voidInvoiceSchema.parse(input);
  const { userId } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_void_collection', {
    p_collection_id: parsed.id,
    p_actor_id: userId,
  });
  if (error) throw new ActionError(error.message || 'فشل حذف فاتورة التحصيل');

  revalidatePath('/invoices');
  revalidatePath('/customers');
  revalidatePath('/dashboard');
  revalidatePath('/notifications');
  return { ok: true, result: data };
}

/** توافق قديم: حذف ناعم لفاتورة (يبقى مقيّداً بالمالك ويمر عبر نفس الدالة الآمنة) */
export async function softDeleteSaleAction(input: unknown) {
  const parsed = softDeleteSaleSchema.parse(input);
  const { userId } = await checkRole(['owner']);
  const { error } = await supabaseServer.rpc('rpc_void_sale', {
    p_sale_id: parsed.sale_id,
    p_actor_id: userId,
  });
  if (error) throw new ActionError(error.message || 'فشل حذف الفاتورة');
  revalidatePath('/invoices');
  return { ok: true };
}

// ===========================================================================
// العملاء
// ===========================================================================

/** إضافة عميل (المالك) */
export async function createCustomerAction(input: unknown) {
  const parsed = customerSchema.parse(input);
  const { userId, name } = await checkPermission(['customers']);

  const { data, error } = await supabaseAdmin
    .from('customers')
    .insert({ name: parsed.name, phone: parsed.phone ?? null, notes: parsed.notes ?? null })
    .select('id')
    .single();
  if (error) throw new ActionError(error.message || 'فشل إضافة العميل');

  await audit(userId, name, 'customer_create', 'customers', data.id, { name: parsed.name });
  revalidatePath('/customers');
  return { ok: true, id: data.id };
}

/** تسجيل سداد عميل آجل (المالك) */
export async function customerPaymentAction(input: unknown) {
  const parsed = customerPaymentSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data: customer, error: fetchError } = await supabaseAdmin
    .from('customers')
    .select('balance')
    .eq('id', parsed.customer_id)
    .single();
  if (fetchError) throw new ActionError(fetchError.message || 'العميل غير موجود');

  const newBalance = roundMoney(Math.max((customer.balance as number) - parsed.amount, 0));
  const { error: updateError } = await supabaseAdmin
    .from('customers')
    .update({ balance: newBalance })
    .eq('id', parsed.customer_id);
  if (updateError) throw new ActionError(updateError.message || 'فشل تسجيل السداد');

  await audit(userId, name, 'customer_payment', 'customers', parsed.customer_id, {
    amount: parsed.amount,
    new_balance: newBalance,
  });
  revalidatePath('/customers');
  return { ok: true, balance: newBalance };
}

/**
 * إعادة ضبط كلمة المرور لحساب مستخدم عبر واجهة GoTrue admin API.
 * يُولِّد GoTrue الهاش نفسه الذي يستخدمه `signInWithPassword`، لذا هذه هي الطريقة
 * الوحيدة المؤكدة للحصول على hash متوافق مع التحقق عند تسجيل الدخول — حتى لو
 * كان hash الموجود في `auth.users` صحيحاً من ناحية bcrypt، فقد لا يطابق ما يتوقعه
 * الـ auth في حالات التوافق الخاصة (مثل إعدادات الأمان/hash legacy).
 */
export async function resetUserPasswordAction(input: unknown) {
  const { userId: actorId, name: actorName } = await checkRole(['owner']);
  const parsed = z
    .object({
      userId: z.string().uuid(),
      password: z.string().min(4).max(72),
    })
    .parse(input);

  const pwErr = await setUserPassword(parsed.userId, parsed.password);
  if (pwErr) throw new ActionError(pwErr);

  await audit(actorId, actorName, 'password_reset', 'profiles', parsed.userId, {
    digits: parsed.password.length,
  });
  return { ok: true };
}

// ===========================================================================
// الطلبيات (طلبات العملاء)
// ===========================================================================

/** إنشاء طلب جديد — متاح للمالك والبائع، ويُنشئ إشعاراً للمالك تلقائياً */
export async function createOrderAction(input: unknown) {
  const parsed = createOrderSchema.parse(input);
  const { userId, name } = await checkPermission(['orders']);

  const items = parsed.items.map((item) => ({
    product_id: item.product_id ?? null,
    product_name: item.product_name,
    quantity: roundWeight(item.quantity),
    unit_price: roundMoney(item.unit_price),
    amount: roundMoney(item.amount ?? item.quantity * item.unit_price),
  }));
  const total = roundMoney(items.reduce((sum, item) => sum + item.amount, 0));

  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .insert({
      customer_id: parsed.customer_id ?? null,
      customer_name: parsed.customer_name ?? null,
      phone: parsed.phone ?? null,
      note: parsed.note ?? null,
      total,
      created_by: userId,
    })
    .select('id, order_no')
    .single();
  if (error) throw new ActionError(error.message || 'فشل إنشاء الطلب');

  const { error: itemsError } = await supabaseAdmin
    .from('order_items')
    .insert(items.map((item) => ({ ...item, order_id: order.id })));
  if (itemsError) {
    await supabaseAdmin.from('orders').delete().eq('id', order.id);
    throw new ActionError(itemsError.message || 'فشل حفظ أصناف الطلب');
  }

  await audit(userId, name, 'order_create', 'orders', order.id, {
    order_no: order.order_no,
    total,
  });
  revalidatePath('/orders');
  revalidatePath('/notifications');
  return { ok: true, id: order.id, order_no: order.order_no };
}

/** تغيير حالة الطلب (تحضير / تم التسليم / إلغاء) */
export async function setOrderStatusAction(input: unknown) {
  const parsed = orderStatusSchema.parse(input);
  const { userId, name } = await checkPermission(['orders']);

  const { error } = await supabaseAdmin
    .from('orders')
    .update({ status: parsed.status, updated_at: new Date().toISOString() })
    .eq('id', parsed.order_id);
  if (error) throw new ActionError(error.message || 'فشل تحديث حالة الطلب');

  await audit(userId, name, 'order_status', 'orders', parsed.order_id, { status: parsed.status });
  revalidatePath('/orders');
  return { ok: true };
}

// ===========================================================================
// فواتير التحصيل (سداد)
// ===========================================================================

/** تسجيل فاتورة تحصيل — تُنشئ إشعاراً للمالك وتخصم من رصيد العميل */
export async function createCollectionAction(input: unknown) {
  const parsed = createCollectionSchema.parse(input);
  const { userId, name } = await checkPermission(['invoices', 'invoice_new']);

  let customerName = parsed.customer_name ?? null;
  let currentBalance: number | null = null;

  if (parsed.customer_id) {
    const { data: customer, error: customerError } = await supabaseAdmin
      .from('customers')
      .select('name, balance')
      .eq('id', parsed.customer_id)
      .single();
    if (customerError) throw new ActionError('العميل غير موجود');
    customerName = customer.name as string;
    currentBalance = Number(customer.balance ?? 0);
  }

  const { data: collection, error } = await supabaseAdmin
    .from('collections')
    .insert({
      customer_id: parsed.customer_id ?? null,
      customer_name: customerName,
      amount: roundMoney(parsed.amount),
      method: parsed.method,
      note: parsed.note ?? null,
      created_by: userId,
    })
    .select('id, collection_no')
    .single();
  if (error) throw new ActionError(error.message || 'فشل تسجيل التحصيل');

  if (parsed.customer_id && currentBalance !== null) {
    const newBalance = roundMoney(Math.max(currentBalance - parsed.amount, 0));
    await supabaseAdmin.from('customers').update({ balance: newBalance }).eq('id', parsed.customer_id);
  }

  await audit(userId, name, 'collection_create', 'collections', collection.id, {
    collection_no: collection.collection_no,
    amount: parsed.amount,
    method: parsed.method,
  });
  revalidatePath('/invoices');
  revalidatePath('/customers');
  revalidatePath('/notifications');
  return { ok: true, id: collection.id, collection_no: collection.collection_no };
}

// ===========================================================================
// الإشعارات (المالك)
// ===========================================================================

/** تعليم كل الإشعارات كمقروءة */
export async function markNotificationsReadAction() {
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseAdmin
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .is('read_at', null);
  if (error) throw new ActionError(error.message || 'فشل تحديث الإشعارات');

  await audit(userId, name, 'notifications_read', 'notifications', null, {});
  revalidatePath('/notifications');
  return { ok: true };
}

// ===========================================================================
// كلمة المرور الشخصية
// ===========================================================================

/**
 * تغيير كلمة المرور للحساب المسجّل حالياً.
 * يتم التأكد من كلمة المرور الحالية بمحاولة تسجيل دخول معزولة (بدون كوكيز)،
 * ثم تُحدَّث عبر GoTrue (٦ خانات أو أكثر) أو عبر دالة قاعدة البيانات للأرقام القصيرة.
 */
export async function changePasswordAction(input: unknown) {
  const parsed = changePasswordSchema.parse(input);
  const { userId, name } = await checkRole(['owner', 'seller', 'storekeeper']);

  const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId);
  const email = userData?.user?.email;
  if (userError || !email) throw new ActionError('تعذّر قراءة بيانات الحساب');

  const verifier = createClient(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const { error: verifyError } = await verifier.auth.signInWithPassword({
    email,
    password: parsed.current,
  });
  if (verifyError) throw new ActionError('كلمة المرور الحالية غير صحيحة');

  const pwErr = await setUserPassword(userId, parsed.next);
  if (pwErr) throw new ActionError(pwErr);

  await audit(userId, name, 'password_change', 'profiles', userId, {});
  return { ok: true };
}

// ===========================================================================
// إعدادات المالك (الصلاحيات والخصائص) + الحضور
// ===========================================================================

/** نبضة حضور — تُحدّث «آخر ظهور/آخر صفحة» للمستخدم الحالي (لا ترمي خطأ للزوار) */
export async function touchPresenceAction(path: string) {
  const profile = await getProfile();
  if (!profile?.id) return { ok: false };
  const { error } = await supabaseServer.rpc('rpc_touch_presence', {
    p_path: typeof path === 'string' ? path.slice(0, 120) : null,
  });
  if (error) return { ok: false };
  return { ok: true };
}

/** حفظ إعدادات الصلاحيات والخصائص — المالك فقط (مفحوصة أيضاً في قاعدة البيانات) */
export async function saveSettingsAction(input: unknown) {
  const parsed = settingsSchema.parse(input);
  const { userId } = await checkRole(['owner']);

  const permissions = parsePermissions(parsed.permissions);
  const features = parseFeatures(parsed.features);

  const { error } = await supabaseServer.rpc('rpc_save_settings', {
    p_permissions: permissions,
    p_features: features,
    p_actor_id: userId,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ الإعدادات');

  revalidatePath('/', 'layout');
  revalidatePath('/settings');
  return { ok: true, permissions, features };
}

/**
 * حفظ إعدادات الطباعة (المقاسات والاتجاه) في app_settings.
 * متاح للمالك وأمين المخزن لأن الطباعة من مهام التشغيل، مع تحقق كامل
 * من المقاسات (10..300 مم) وحد أقصى 20 مقاسًا.
 */
export async function savePrintSettingsAction(input: unknown) {
  const parsed = printSettingsSchema.parse(input);
  const settings = parsePrintSettings(parsed);
  const { userId, name } = await checkRole(['owner', 'storekeeper']);

  const { error } = await supabaseAdmin.from('app_settings').upsert(
    {
      key: 'print',
      value: settings as unknown as never,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) throw new ActionError(error.message || 'فشل حفظ إعدادات الطباعة');

  await audit(userId, name, 'print_settings_update', 'app_settings', null, { print: settings });
  revalidatePath('/qr-studio');
  revalidatePath('/settings');
  return { ok: true, settings };
}

/* ============================================================================
 * المرتجعات (0009) — للمخزون أو هالك
 * ==========================================================================*/
/** دوال RPC التي تُرجع صفاً واحداً ترجع أحياناً مصفوفة من PostgREST */
function firstRow<T = Record<string, unknown>>(data: unknown): T | null {
  if (Array.isArray(data)) return (data[0] as T) ?? null;
  return (data as T) ?? null;
}

export async function registerReturnAction(input: unknown) {
  const parsed = registerReturnSchema.parse(input);
  await checkPermission(['returns', 'cashier']);

  const { data, error } = await supabaseServer.rpc('rpc_register_return', {
    p_sale_id: parsed.sale_id ?? null,
    p_customer_name: parsed.customer_name ?? null,
    p_customer_phone: parsed.customer_phone ?? null,
    p_reason: parsed.reason,
    p_disposition: parsed.disposition,
    p_refund_method: parsed.refund_method,
    p_note: parsed.note ?? null,
    p_items: parsed.items.map((item) => ({
      product_id: item.product_id,
      quantity: roundWeight(item.quantity),
      unit_price: item.unit_price != null ? roundMoney(item.unit_price) : null,
    })),
  });

  if (error) throw new ActionError(error.message || 'فشل تسجيل المرتجع');

  revalidatePath('/returns');
  revalidatePath('/cashier');
  revalidatePath('/inventory');
  revalidatePath('/products');
  revalidatePath('/invoices');
  revalidatePath('/accounts');
  return (data as { id: string; return_no: number; return_total: number }[] | null)?.[0] ?? null;
}

/* ============================================================================
 * الموظفون والحضور (0009)
 * ==========================================================================*/
export async function saveEmployeeAction(input: unknown) {
  const parsed = employeeSchema.parse(input);
  const { role } = await checkPermission(['employees']);
  if (role !== 'owner') throw new ActionError('إدارة الموظفين للمالك فقط');

  const { data, error } = await supabaseServer.rpc('rpc_employee_save', {
    p_employee: {
      id: parsed.id ?? null,
      profile_id: parsed.profile_id ?? null,
      full_name: parsed.full_name,
      job_title: parsed.job_title ?? null,
      phone: parsed.phone ?? null,
      national_id: parsed.national_id ?? null,
      address: parsed.address ?? null,
      birth_date: parsed.birth_date || null,
      hire_date: parsed.hire_date || null,
      salary_type: parsed.salary_type,
      salary_amount: roundMoney(parsed.salary_amount),
      work_hours_per_day: parsed.work_hours_per_day,
      id_card_url: parsed.id_card_url ?? null,
      photo_url: parsed.photo_url ?? null,
      active: parsed.active,
      notes: parsed.notes ?? null,
      hours_mode: parsed.hours_mode,
      monthly_hours: parsed.monthly_hours,
    },
  });

  if (error) throw new ActionError(error.message || 'فشل حفظ بيانات الموظف');

  revalidatePath('/employees');
  const saved = data as { id?: string } | null;
  if (saved?.id) revalidatePath(`/employees/${saved.id}`);
  return saved;
}

export async function attendancePunchAction(input: unknown) {
  const parsed = attendancePunchSchema.parse(input);
  await checkPermission(['employees', 'cashier']);

  const { data, error } = await supabaseServer.rpc('rpc_attendance_punch', {
    p_employee_id: parsed.employee_id,
    p_action: parsed.action,
  });

  if (error) throw new ActionError(error.message || 'فشل تسجيل الحضور');

  revalidatePath('/employees');
  return data;
}

export async function attendanceMarkAction(input: unknown) {
  const parsed = attendanceMarkSchema.parse(input);
  const { role } = await checkPermission(['employees']);
  if (role !== 'owner') throw new ActionError('تعديل الحضور للمالك فقط');

  const { data, error } = await supabaseServer.rpc('rpc_attendance_mark', {
    p_employee_id: parsed.employee_id,
    p_work_date: parsed.work_date,
    p_status: parsed.status,
    p_note: parsed.note ?? null,
  });

  if (error) throw new ActionError(error.message || 'فشل تسجيل حالة الحضور');

  revalidatePath('/employees');
  return data;
}

/** حفظ مسار صورة البطاقة/صورة الموظف بعد رفعها على التخزين الخاص (hr) */
export async function saveEmployeeMediaAction(input: unknown) {
  const parsed = z
    .object({
      id: z.string().uuid(),
      id_card_url: z.string().max(500).optional(),
      photo_url: z.string().max(500).optional(),
    })
    .parse(input);

  const { role } = await checkPermission(['employees']);
  if (role !== 'owner') throw new ActionError('رفع مستندات الموظف للمالك فقط');

  const patch: Record<string, string> = {};
  if (parsed.id_card_url) patch.id_card_url = parsed.id_card_url;
  if (parsed.photo_url) patch.photo_url = parsed.photo_url;
  if (Object.keys(patch).length === 0) throw new ActionError('لا يوجد ملف لرفعه');

  const { error } = await supabaseServer.from('employees').update(patch).eq('id', parsed.id);
  if (error) throw new ActionError(error.message || 'فشل حفظ المستند');

  revalidatePath('/employees');
  revalidatePath(`/employees/${parsed.id}`);
  return true;
}

/* ============================================================================
 * حضور الموظف لنفسه (زر الشريط العلوي) — 0012
 * ==========================================================================*/
export async function punchMyAttendanceAction(input: unknown) {
  const parsed = z.object({ action: z.enum(['in', 'out']) }).parse(input);
  const { userId, name } = await checkPermission(['employees', 'cashier', 'inventory', 'shifts']);

  const { data: employee } = await supabaseServer
    .from('employees')
    .select('id, full_name')
    .eq('profile_id', userId)
    .eq('active', true)
    .maybeSingle();

  if (!employee) throw new ActionError('حسابك غير مربوط بملف موظف — اطلب من المالك ربطه');

  const { data, error } = await supabaseServer.rpc('rpc_attendance_punch', {
    p_employee_id: employee.id,
    p_action: parsed.action,
  });
  if (error) throw new ActionError(error.message || 'فشل تسجيل الحضور');

  await audit(userId, name, parsed.action === 'in' ? 'attendance_in' : 'attendance_out', 'attendance', employee.id, {
    employee_name: employee.full_name,
  });
  revalidatePath('/employees');
  return data;
}

/* ============================================================================
 * الحسابات وحسابات الموظفين (0013)
 * ==========================================================================*/
export async function saveEmployeeAdjustmentAction(input: unknown) {
  const parsed = employeeAdjustmentSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_employee_adjustment_save', {
    p_employee_id: parsed.employee_id,
    p_kind: parsed.kind,
    p_amount: roundMoney(parsed.amount),
    p_reason: parsed.reason ?? null,
    p_effective_date: parsed.effective_date ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل تسجيل الحركة');

  const row = firstRow<{ id?: string }>(data);
  await audit(userId, name, `employee_${parsed.kind}`, 'employee_adjustments', row?.id ?? null, {
    amount: parsed.amount,
    reason: parsed.reason ?? null,
  });
  revalidatePath('/accounts');
  revalidatePath('/employees');
  return data;
}

export async function settlePayrollAction(input: unknown) {
  const parsed = payrollSettleSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_payroll_settle', {
    p_employee_id: parsed.employee_id,
    p_from: parsed.from,
    p_to: parsed.to,
    p_pay_now: parsed.pay_now,
    p_note: parsed.note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل احتساب المرتب');

  const row = firstRow<{ id?: string; net?: number }>(data);
  await audit(userId, name, parsed.pay_now ? 'payroll_pay' : 'payroll_accrue', 'payroll_payments', row?.id ?? null, {
    net: row?.net ?? null,
  });
  revalidatePath('/accounts');
  revalidatePath('/employees');
  return row;
}

export async function markPayrollPaidAction(input: unknown) {
  const parsed = payrollPaySchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_payroll_mark_paid', { p_payment_id: parsed.payment_id });
  if (error) throw new ActionError(error.message || 'فشل صرف المرتب');

  await audit(userId, name, 'payroll_paid', 'payroll_payments', parsed.payment_id, {});
  revalidatePath('/accounts');
  revalidatePath('/employees');
  return firstRow(data);
}

/* ============================================================================
 * 0015 — جلسات الحضور المتعددة · التسريح · صرف الساعات · تصنيفات المصروفات
 * ==========================================================================*/

/** إضافة/تعديل جلسة حضور (المالك) */
export async function attendanceSessionSaveAction(input: unknown) {
  const parsed = attendanceSessionSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_attendance_session_save', {
    p_id: parsed.id ?? null,
    p_employee_id: parsed.employee_id,
    p_work_date: parsed.work_date,
    p_check_in: parsed.check_in,
    p_check_out: parsed.check_out ?? null,
    p_note: parsed.note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ الجلسة');

  await audit(userId, name, 'attendance_session_save', 'attendance_sessions', parsed.id ?? null, {
    employee_id: parsed.employee_id,
    work_date: parsed.work_date,
  });
  revalidatePath('/employees');
  revalidatePath(`/employees/${parsed.employee_id}`);
  return firstRow(data);
}

/** حذف جلسة حضور (المالك) */
export async function attendanceSessionDeleteAction(input: unknown) {
  const parsed = attendanceSessionDeleteSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseServer.rpc('rpc_attendance_session_delete', { p_id: parsed.id });
  if (error) throw new ActionError(error.message || 'فشل حذف الجلسة');

  await audit(userId, name, 'attendance_session_delete', 'attendance_sessions', parsed.id, {});
  revalidatePath('/employees');
  return { ok: true };
}

/** تسريح/طرد موظف (المالك) — مع الاحتفاظ بكل السجلات المالية */
export async function terminateEmployeeAction(input: unknown) {
  const parsed = terminateEmployeeSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_employee_terminate', {
    p_employee_id: parsed.employee_id,
    p_reason: parsed.reason,
    p_date: parsed.date ?? storeDateKey(),
  });
  if (error) throw new ActionError(error.message || 'فشل تسريح الموظف');

  await audit(userId, name, 'employee_terminate', 'employees', parsed.employee_id, {
    reason: parsed.reason,
  });
  revalidatePath('/employees');
  revalidatePath(`/employees/${parsed.employee_id}`);
  return firstRow(data);
}

/** إعادة تعيين موظف مسرّح (المالك) */
export async function rehireEmployeeAction(input: unknown) {
  const parsed = rehireEmployeeSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_employee_rehire', {
    p_employee_id: parsed.employee_id,
    p_date: parsed.date ?? storeDateKey(),
  });
  if (error) throw new ActionError(error.message || 'فشل إعادة التعيين');

  await audit(userId, name, 'employee_rehire', 'employees', parsed.employee_id, {});
  revalidatePath('/employees');
  revalidatePath(`/employees/${parsed.employee_id}`);
  return firstRow(data);
}

/** صرف مستحق الساعات لفترة (المالك) — يسجّل في hourly_payouts وشجرة الحسابات */
export async function payHourlyAction(input: unknown) {
  const parsed = hourlyPaySchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_hourly_pay', {
    p_employee_id: parsed.employee_id,
    p_from: parsed.from,
    p_to: parsed.to,
    p_note: parsed.note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل صرف مستحق الساعات');

  const row = firstRow<{ id?: string; amount?: number; hours?: number }>(data);
  await audit(userId, name, 'hourly_pay', 'hourly_payouts', row?.id ?? null, {
    employee_id: parsed.employee_id,
    hours: row?.hours ?? null,
    amount: row?.amount ?? null,
  });
  revalidatePath('/employees');
  revalidatePath(`/employees/${parsed.employee_id}`);
  revalidatePath('/accounts');
  return row;
}

/** تعديل المبلغ المصروف فعلاً في سجل مرتب (المالك) — يعيد حساب القيود لحظياً */
export async function setPayrollPaidAction(input: unknown) {
  const parsed = payrollSetPaidSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_payroll_set_paid', {
    p_payment_id: parsed.payment_id,
    p_paid_amount: roundMoney(parsed.paid_amount),
  });
  if (error) throw new ActionError(error.message || 'فشل تعديل المبلغ المصروف');

  await audit(userId, name, 'payroll_set_paid', 'payroll_payments', parsed.payment_id, {
    paid_amount: parsed.paid_amount,
  });
  revalidatePath('/employees');
  revalidatePath('/accounts');
  return firstRow(data);
}

/** تعديل سلفة/خصم/مكافأة قائمة (المالك) — يُحدّث كشف الحساب والقيود */
export async function updateEmployeeAdjustmentAction(input: unknown) {
  const parsed = adjustmentUpdateSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_employee_adjustment_update', {
    p_id: parsed.id,
    p_amount: roundMoney(parsed.amount),
    p_reason: parsed.reason ?? null,
    p_effective_date: parsed.effective_date ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل تعديل الحركة');

  await audit(userId, name, 'adjustment_update', 'employee_adjustments', parsed.id, {
    amount: parsed.amount,
  });
  revalidatePath('/employees');
  revalidatePath('/accounts');
  return firstRow(data);
}

/** إضافة/تعديل تصنيف مصروف وربطه بحساب (المالك) */
export async function saveExpenseCategoryAction(input: unknown) {
  const parsed = expenseCategorySchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_expense_category_save', {
    p_id: parsed.id ?? null,
    p_name: parsed.name,
    p_account_code: parsed.account_code,
    p_kind: parsed.kind ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ التصنيف');

  await audit(userId, name, 'expense_category_save', 'expense_categories', firstRow<{ id?: string }>(data)?.id ?? null, {
    name: parsed.name,
    account_code: parsed.account_code,
  });
  revalidatePath('/expenses');
  return firstRow(data);
}

/** حفظ تركيبة منتج مجمّع (المالك) */
export async function saveCompositeAction(input: unknown) {
  const parsed = compositeSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { error } = await supabaseServer.rpc('rpc_composite_save', {
    p_parent_id: parsed.parent_id,
    p_items: parsed.items.map((it) => ({ component_id: it.component_id, quantity: it.quantity })),
    p_is_composite: parsed.is_composite,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ التركيبة');

  await audit(userId, name, 'composite_save', 'products', parsed.parent_id, {
    components: parsed.items.length,
  });
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/cashier');
  return { ok: true };
}

/** إضافة/تعديل مورد (المالك) */
export async function saveSupplierAction(input: unknown) {
  const parsed = supplierSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const payload = {
    name: parsed.name,
    phone: parsed.phone ?? null,
    address: parsed.address ?? null,
    notes: parsed.notes ?? null,
  };

  const { data, error } = parsed.id
    ? await supabaseAdmin.from('suppliers').update(payload).eq('id', parsed.id).select('id').single()
    : await supabaseAdmin.from('suppliers').insert(payload).select('id').single();
  if (error) throw new ActionError(error.message || 'فشل حفظ المورد');

  await audit(userId, name, parsed.id ? 'supplier_update' : 'supplier_create', 'suppliers', data.id, payload);
  revalidatePath('/suppliers');
  revalidatePath('/purchases');
  return { ok: true, id: data.id as string };
}

// ===========================================================================
// شجرة الحسابات — كل التعديلات للمالك فقط (0027)
// ===========================================================================

/** إنشاء أو تعديل حساب في شجرة الحسابات (المالك) — تغيير الكود ينقل القيود */
export async function saveAccountAction(input: unknown) {
  const parsed = accountSaveSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_account_save', {
    p_code: parsed.code,
    p_name: parsed.name,
    p_kind: parsed.kind,
    p_nature: parsed.nature,
    p_parent_code: parsed.parent_code ?? null,
    p_sort_order: parsed.sort_order ?? null,
    p_active: parsed.active ?? true,
    p_old_code: parsed.old_code ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ الحساب');

  await audit(userId, name, parsed.old_code ? 'account_update' : 'account_create', 'accounts', null, {
    code: parsed.code,
    old_code: parsed.old_code ?? null,
    name: parsed.name,
    kind: parsed.kind,
  });
  revalidatePath('/accounts');
  revalidatePath('/expenses');
  return firstRow(data);
}

/** أرشفة/إعادة تنشيط حساب (المالك) — لا حذف نهائي إطلاقاً */
export async function archiveAccountAction(input: unknown) {
  const parsed = accountArchiveSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_account_archive', {
    p_code: parsed.code,
    p_active: parsed.active,
  });
  if (error) throw new ActionError(error.message || 'فشل تغيير حالة الحساب');

  await audit(userId, name, parsed.active ? 'account_activate' : 'account_archive', 'accounts', null, {
    code: parsed.code,
  });
  revalidatePath('/accounts');
  revalidatePath('/expenses');
  return firstRow(data);
}

/** حفظ الاختيارات السريعة لصنف في الكاشير (المالك) */
export async function saveQuickPicksAction(input: unknown) {
  const parsed = quickPicksSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const labels = parsed.quick_picks.map((_, i) => parsed.quick_labels[i] ?? null);

  const { data, error } = await supabaseServer.rpc('rpc_product_quick_picks_save', {
    p_product_id: parsed.product_id,
    p_quick_picks: parsed.quick_picks.length ? parsed.quick_picks : null,
    p_quick_labels: labels.some(Boolean) ? labels : null,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ الاختيار السريع');

  await audit(userId, name, 'product_quick_picks', 'products', parsed.product_id, {
    quick_picks: parsed.quick_picks,
  });
  revalidatePath('/cashier');
  revalidatePath('/products');
  revalidatePath('/orders/public');
  return firstRow(data);
}

// ===========================================================================
// الطلبات الخارجية — إعدادات وكتالوج ومتابعة (0027)
// ===========================================================================

/** حفظ إعدادات السايت العام للطلبات الخارجية (المالك) */
export async function savePublicOrderSettingsAction(input: unknown) {
  const parsed = publicOrderSettingsSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_public_order_settings_save', {
    p_payload: parsed,
  });
  if (error) throw new ActionError(error.message || 'فشل حفظ الإعدادات');

  await audit(userId, name, 'public_order_settings', 'public_order_settings', null, parsed);
  revalidatePath('/orders/public');
  revalidatePath('/orders');
  return firstRow(data);
}

/** إظهار/إخفاء أو ترتيب صنف في السايت العام (المالك) */
export async function setPublicCatalogAction(input: unknown) {
  const parsed = publicCatalogSetSchema.parse(input);
  const { userId, name } = await checkRole(['owner']);

  const { data, error } = await supabaseServer.rpc('rpc_public_catalog_set', {
    p_product_id: parsed.product_id,
    p_visible: parsed.visible,
    p_sort_order: parsed.sort_order,
    p_unit_label: parsed.unit_label ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل تعديل الكتالوج');

  await audit(userId, name, 'public_catalog_set', 'public_order_catalog', parsed.product_id, {
    visible: parsed.visible,
    sort_order: parsed.sort_order,
  });
  revalidatePath('/orders/public');
  revalidatePath('/order');
  return firstRow(data);
}

/** تغيير حالة طلب خارجي + ملاحظة للمالك */
export async function setPublicOrderStatusAction(input: unknown) {
  const parsed = publicOrderStatusSchema.parse(input);
  const { userId, name } = await checkPermission(['orders']);

  const { data, error } = await supabaseServer.rpc('rpc_public_order_status', {
    p_id: parsed.id,
    p_status: parsed.status,
    p_owner_note: parsed.owner_note ?? null,
  });
  if (error) throw new ActionError(error.message || 'فشل تحديث حالة الطلب');

  await audit(userId, name, 'public_order_status', 'public_orders', parsed.id, {
    status: parsed.status,
  });
  revalidatePath('/orders/public');
  return firstRow(data);
}
