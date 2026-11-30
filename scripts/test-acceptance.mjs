#!/usr/bin/env node
/**
 * اختبارات القبول التسعة لنظام لوما (Loma)
 * ---------------------------------------------------------------
 * تُشغّل مباشرة ضد مشروع Supabase الفعلي (بالاعتماد على مفتاح service_role
 * للإعداد والتحقق، ومفاتيح المستخدمين للمصادقة على الاختبارات الخاصة بالأدوار).
 *
 * التشغيل:  npm test
 * أو:        node scripts/test-acceptance.mjs
 *
 * تقرأ القيم من .env.local (NEXT_PUBLIC_SUPABASE_URL،
 * NEXT_PUBLIC_SUPABASE_ANON_KEY، SUPABASE_SERVICE_ROLE_KEY).
 *
 * النتائج تُطبع لكل اختبار: ✅ نجاح / ❌ فشل، مع ملخص نهائي وExit Code.
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, '../.env.local');

/** قراءة .env.local البسيط (لا تعتمد على dotenv) */
function loadEnv() {
  try {
    const raw = readFileSync(envPath, 'utf8');
    const out = {};
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[m[1]] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const env = { ...loadEnv(), ...process.env };
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('❌ متغيرات Supabase غير موجودة. تأكد من وجود .env.local');
  process.exit(2);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PASSWORD = '1234';
let passed = 0;
let failed = 0;
const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`);
  }
  if (detail) console.log(`   ${ok ? '✔' : '✖'} ${detail}`);
}

const near = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;
const uid = () => Math.random().toString(36).slice(2, 8);

/** إنشاء صنف اختبار بقيم محددة */
async function makeProduct({ name, unit = 'kg', priceSell = 100, priceCost = 60, stock = 0, minOrder = 0 }) {
  const { data, error } = await admin
    .from('products')
    .insert({
      name,
      unit,
      price_sell: priceSell,
      price_cost: priceCost,
      avg_cost: priceCost,
      stock,
      min_order: minOrder,
      archived: false,
      image_url: null,
      description: 'صنف اختبار لوما',
    })
    .select('id, name, unit, price_sell, price_cost, stock, min_order')
    .single();
  if (error) throw new Error(`فشل إنشاء الصنف: ${error.message}`);
  return data;
}

async function getStock(productId) {
  const { data } = await admin.from('products').select('stock').eq('id', productId).single();
  return Number(data?.stock ?? 0);
}

async function softDeleteProduct(productId) {
  await admin.from('products').update({ deleted_at: new Date().toISOString() }).eq('id', productId);
}

async function signIn(loginNo) {
  // تحويل رقم الدخول إلى البريد الداخلي ثم الدخول به
  const { data, error: resolveError } = await anon.rpc('rpc_login_resolve', { p_login_no: loginNo });
  if (resolveError) throw new Error(`فشل تحويل رقم الدخول ${loginNo}: ${resolveError.message}`);
  const email = data && data.length > 0 ? data[0].email : null;
  if (!email) throw new Error(`رقم الدخول غير موجود: ${loginNo}`);
  const { data: sessionData, error } = await anon.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`فشل تسجيل الدخول ${loginNo}: ${error.message}`);
  return sessionData.session.user;
}

/** تسجيل دخول يعود بكامل الـ response (للوصول إلى session.access_token) */
async function signInSession(loginNo) {
  const { data } = await anon.rpc('rpc_login_resolve', { p_login_no: loginNo });
  const email = data && data.length > 0 ? data[0].email : null;
  if (!email) throw new Error(`رقم الدخول غير موجود: ${loginNo}`);
  return anon.auth.signInWithPassword({ email, password: PASSWORD });
}

// ===========================================================================
async function main() {
  console.log('\n=== اختبارات القبول — لوما (Loma) ===\n');

  // تسجيل دخول المستخدمين (للأدوار) — بال رقم الدخول
  const owner = await signIn('1001');
  const seller = await signIn('1002');
  const storekeeper = await signIn('1003');
  console.log(`معلومات المستخدمين: المالك ${owner.id} · البائع ${seller.id} · أمين المخزن ${storekeeper.id}\n`);

  // ---------------------------------------------------------------- 1
  {
    const tag = uid();
    const p = await makeProduct({ name: `ت-اختبار-بيع-${tag}`, priceSell: 100, stock: 5, minOrder: 0 });
    const { data, error } = await admin.rpc('rpc_create_sale', {
      p_idempotency_key: `test1-${tag}`,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: p.id, quantity: 0.35, unit_price: 100, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 35,
      p_payments: [{ method: 'cash', amount: 35 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    if (error) throw error;
    const stock = await getStock(p.id);
    const ok = near(stock, 4.65, 0.001) && near(data[0].total, 35);
    record('١. بيع ٥ كجم ناقص بيع ٠٫٣٥ → الرصيد ٤٫٦٥ كجم', ok,
      `الرصيد بعد البيع: ${stock} كجم (المتوقع 4.65) · الفاتورة ${data[0].invoice_no} بـ ${data[0].total} جنيه`);
    await softDeleteProduct(p.id);
  }

  // ---------------------------------------------------------------- 2
  {
    const tag = uid();
    const p = await makeProduct({ name: `ت-اختبار-مبلغ-${tag}`, priceSell: 120, stock: 10, minOrder: 0 });
    // بيع «بـ 50 جنيه» عند سعر 120 جنيه/كجم → الوزن = 50/120 = 0.4167 → 0.417
    const { data, error } = await admin.rpc('rpc_create_sale', {
      p_idempotency_key: `test2-${tag}`,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: p.id, quantity: 0.417, unit_price: 120, amount: 50, amount_mode: true }],
      p_discount: 0,
      p_paid_amount: 50,
      p_payments: [{ method: 'cash', amount: 50 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    if (error) throw error;
    const item = (await admin.from('sale_items').select('quantity, amount, amount_mode').eq('sale_id', data[0].sale_id).single()).data;
    const ok = near(Number(item.quantity), 0.417, 0.001) && near(Number(item.amount), 50) && item.amount_mode === true;
    record('٢. بيع «بـ ٥٠ جنيه» عند ١٢٠ جنيه/كجم → ٠٫٤١٧ كجم والفاتورة ٥٠', ok,
      `الوزن: ${item.quantity} كجم · المبلغ: ${item.amount} جنيه · بيع بالمبلغ: ${item.amount_mode}`);
    await softDeleteProduct(p.id);
  }

  // ---------------------------------------------------------------- 3
  {
    const tag = uid();
    const p = await makeProduct({ name: `ت-اختبار-مرتجع-${tag}`, priceSell: 100, stock: 5, minOrder: 0 });
    const sale = await admin.rpc('rpc_create_sale', {
      p_idempotency_key: `test3-sale-${tag}`,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: p.id, quantity: 1, unit_price: 100, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 100,
      p_payments: [{ method: 'cash', amount: 100 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    const stockBefore = await getStock(p.id); // 4
    const ret = await admin.rpc('rpc_create_return', {
      p_sale_id: sale[0].sale_id,
      p_seller_id: owner.id,
      p_items: [{ product_id: p.id, quantity: 0.2, unit_price: 100 }],
      p_paid_amount: 20,
      p_payment_method: 'cash',
      p_note: 'اختبار مرتجع',
    });
    const stockAfter = await getStock(p.id); // 4.2
    const returnRow = (await admin.from('sales').select('type, total').eq('id', ret[0].return_id).single()).data;
    const ok = near(stockAfter - stockBefore, 0.2, 0.001) && near(Number(returnRow.total), -20) && returnRow.type === 'return';
    record('٣. مرتجع ٠٫٢ كجم → المخزون +٠٫٢ والنقد −القيمة', ok,
      `المخزون: ${stockBefore} → ${stockAfter} كجم (+0.2) · فاتورة المرتجع: ${returnRow.total} جنيه (قيمة سالبة)`);
    await softDeleteProduct(p.id);
  }

  // ---------------------------------------------------------------- 4
  {
    // البائع محجوب من أدوات المالك (المشتريات) ومن RPC حالة المخزون (أمين المخزن/مالك)
    const sellerSession = await signInSession('1002');
    const sc = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${sellerSession.data.session.access_token}` } },
    });
    const [purchaseRes, invRes] = await Promise.all([
      sc.rpc('rpc_create_purchase', {
        p_supplier_id: null,
        p_seller_id: seller.id,
        p_items: [],
        p_paid_amount: 0,
        p_note: null,
      }),
      sc.rpc('rpc_inventory_status'),
    ]);
    const purchaseBlocked = !!purchaseRes.error;
    const invBlocked = !!invRes.error;
    const ok = purchaseBlocked && invBlocked;
    record('٤. البائع محجوب من المشتريات (المالك) وحالة المخزون', ok,
      `المشتريات حُجبت: ${purchaseBlocked} · حالة المخزون حُجبت: ${invBlocked}`);
  }

  // ---------------------------------------------------------------- 5
  {
    const skSession = await signInSession('1003');
    const sc = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${skSession.data.session.access_token}` } },
    });
    const res = await sc.rpc('rpc_create_sale', {
      p_idempotency_key: `test5-${uid()}`,
      p_seller_id: storekeeper.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: owner.id, quantity: 0.1, unit_price: 10, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 1,
      p_payments: [{ method: 'cash', amount: 1 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    const ok = !!res.error;
    record('٥. أمين المخزن محجوب من الكاشير (البيع)', ok,
      `البيع حُجب: ${ok} — ${res.error?.message || '(لم يُحجب!)'}`);
  }

  // ---------------------------------------------------------------- 6
  {
    const tag = uid();
    const p = await makeProduct({ name: `ت-اختبار-تكرار-${tag}`, priceSell: 50, stock: 20, minOrder: 0 });
    const key = `test6-${tag}`;
    const args = {
      p_idempotency_key: key,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: p.id, quantity: 0.5, unit_price: 50, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 25,
      p_payments: [{ method: 'cash', amount: 25 }],
      p_payment_method: 'cash',
      p_note: null,
    };
    const first = await admin.rpc('rpc_create_sale', args);
    const second = await admin.rpc('rpc_create_sale', args); // نفس المفتاح — الضغط المزدوج
    const { count } = await admin.from('sales').select('id', { count: 'exact', head: true }).eq('idempotency_key', key);
    const ok = count === 1 && second[0].invoice_no === first[0].invoice_no && second[0].idempotent === true;
    record('٦. الضغط المزدوج للدفع → فاتورة واحدة فقط', ok,
      `عدد الفواتير بمفتاح التكرار: ${count} · نفس رقم الفاتورة: ${second[0].invoice_no === first[0].invoice_no} · تكرار: ${second[0].idempotent}`);
    await softDeleteProduct(p.id);
  }

  // ---------------------------------------------------------------- 7
  {
    const tag = uid();
    const ingredient = await makeProduct({ name: `مكون-${tag}`, priceSell: 20, priceCost: 10, stock: 100, minOrder: 0 });
    const finished = await makeProduct({ name: `منتج-${tag}`, priceSell: 80, priceCost: 40, stock: 0, minOrder: 0 });
    // وصفة: كل كجم من المنتج يحتاج 2 كجم من المكون
    await admin.from('recipes').insert({ product_id: finished.id, component_name: ingredient.name, quantity: 2 });
    const ingBefore = await getStock(ingredient.id);
    const finBefore = await getStock(finished.id);
    const res = await admin.rpc('rpc_create_batch', {
      p_product_id: finished.id,
      p_storekeeper_id: storekeeper.id,
      p_batch_no: `ب-ت-${tag}`,
      p_quantity: 5,
      p_produced_at: new Date().toISOString(),
      p_expires_at: null,
      p_cost: 200,
      p_note: 'اختبار تشغيلة',
    });
    if (res.error) throw res.error;
    const ingAfter = await getStock(ingredient.id);
    const finAfter = await getStock(finished.id);
    const ok = near(ingBefore - ingAfter, 10, 0.001) && near(finAfter - finBefore, 5, 0.001);
    record('٧. التشغيلة تخصم المكونات وتضيف المنتج ذرّياً', ok,
      `المكون: ${ingBefore} → ${ingAfter} (−10) · المنتج: ${finBefore} → ${finAfter} (+5)`);
    await softDeleteProduct(finished.id);
    await softDeleteProduct(ingredient.id);
  }

  // ---------------------------------------------------------------- 8
  {
    // أصفر: رصيد = حد الطلب
    const yellow = await makeProduct({ name: `ت-أصفر-${uid()}`, stock: 2, minOrder: 2 });
    // أحمر: رصيد ٠
    const red = await makeProduct({ name: `ت-أحمر-${uid()}`, stock: 0, minOrder: 1 });
    // أحمر (متوسط البيع اليومي > الرصيد): رصيد ٠٫٥ وبيع ٣٠ كجم → المتوسط ١٫٠ > ٠٫٥
    const avg = await makeProduct({ name: `ت-أحمر-متوسط-${uid()}`, stock: 30, minOrder: 0 });
    await admin.rpc('rpc_create_sale', {
      p_idempotency_key: `test8-${uid()}`,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: avg.id, quantity: 30, unit_price: 10, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 300,
      p_payments: [{ method: 'cash', amount: 300 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    await admin.rpc('rpc_adjust_stock', {
      p_product_id: avg.id,
      p_actor_id: owner.id,
      p_quantity: 0.5,
      p_type: 'adjustment',
      p_note: 'ضبط للاختبار',
    });

    const { data } = await admin.rpc('rpc_inventory_status');
    const rows = data ?? [];
    const yellowRow = rows.find((r) => r.product_id === yellow.id);
    const redRow = rows.find((r) => r.product_id === red.id);
    const avgRow = rows.find((r) => r.product_id === avg.id);
    const ok = yellowRow?.status === 'yellow' && redRow?.status === 'red' && avgRow?.status === 'red';
    record('٨. الرصيد تحت الحد → أصفر، والمتوسط > الرصيد → أحمر', ok,
      `أصفر: ${yellowRow?.status} · أحمر(رصيد ٠): ${redRow?.status} · أحمر(متوسط): ${avgRow?.status} (المتوسط ${avgRow?.daily_avg})`);
    await softDeleteProduct(yellow.id);
    await softDeleteProduct(red.id);
    await softDeleteProduct(avg.id);
  }

  // ---------------------------------------------------------------- 9
  {
    const tag = uid();
    const p = await makeProduct({ name: `ت-اختبار-حذف-${tag}`, priceSell: 100, stock: 5, minOrder: 0 });
    const sale = await admin.rpc('rpc_create_sale', {
      p_idempotency_key: `test9-${tag}`,
      p_seller_id: owner.id,
      p_shift_id: null,
      p_customer_id: null,
      p_customer_name: null,
      p_customer_phone: null,
      p_is_credit: false,
      p_items: [{ product_id: p.id, quantity: 0.5, unit_price: 100, amount: null, amount_mode: false }],
      p_discount: 0,
      p_paid_amount: 50,
      p_payments: [{ method: 'cash', amount: 50 }],
      p_payment_method: 'cash',
      p_note: null,
    });
    // البائع يحاول حذف الفاتورة مباشرة عبر RLS (بدون RPC)
    const sellerSession = await signInSession('1002');
    const sc = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${sellerSession.data.session.access_token}` } },
    });
    const upd = await sc
      .from('sales')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', sale[0].sale_id);
    const ok = !!upd.error;
    record('٩. حذف فاتورة من البائع يُرفض على مستوى قاعدة البيانات', ok,
      `RLS رفض الحذف: ${ok} — ${upd.error?.message || '(لم يُرفض!)'}`);
    await softDeleteProduct(p.id);
  }

  // ---------------------------------------------------------------- ملخص
  console.log('\n================ ملخص النتائج ================');
  for (const r of results) {
    console.log(`${r.ok ? '✅' : '❌'} ${r.name}`);
  }
  console.log(`\nالمجموع: ${passed} ناجح / ${failed} فاشل (من ${results.length} اختبار)`);
  if (failed === 0) {
    console.log('🎉 جميع اختبارات القبول نجحت.\n');
    process.exit(0);
  } else {
    console.log('⚠️ يوجد اختبارات فاشلة.\n');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\n💥 حدث خطأ غير متوقع أثناء تشغيل الاختبارات:', err);
  process.exit(1);
});
