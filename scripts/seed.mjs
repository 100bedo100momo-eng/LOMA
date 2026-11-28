/**
 * لوما — سكربت seed: إنشاء حسابات المستخدمين التجريبية
 *
 * الاستخدام:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/seed.mjs
 *
 * يُنشئ: حساب مالك، حساب بائع، حساب أمين مخزن (مع كلمة مرور تجريبية).
 * ملاحظة: إنشاء المستخدمين يحتاج service_role key (ينصح بتشغيله محلياً فقط).
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('يجب تحديد SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY كمتغيرات بيئية.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const DEMO_PASSWORD = '1234';
// GoTrue يشترط 6 أحرف فأكثر في createUser/updateUserById، لذا نُنشئ الحساب
// بكلمة مرور انتقالية ثم نضبط كلمة المرور التجريبية (4 أرقام) عبر RPC
// الذي يضع hash bcrypt صالحاً يقبلها sign-in.
const BOOTSTRAP_PASSWORD = '123456';

const USERS = [
  { loginNo: '1001', email: 'owner@loma.local',       role: 'owner',       fullName: 'المالك / المدير', phone: '01000000001' },
  { loginNo: '1002', email: 'seller@loma.local',      role: 'seller',      fullName: 'البائع / الكاشير', phone: '01000000002' },
  { loginNo: '1003', email: 'storekeeper@loma.local', role: 'storekeeper', fullName: 'أمين المخزن', phone: '01000000003' },
];

async function ensureUser(user) {
  // إنشاء المستخدم في Auth (أو إعادة استخدامه إذا وُجد)
  let userId = null;

  const { data: existing } = await supabase.auth.admin.listUsers();
  const found = (existing?.users || []).find((u) => u.email === user.email);

  if (found) {
    userId = found.id;
    console.log(`موجود بالفعل: ${user.email}`);
  } else {
    // كلمة مرور انتقالية (6 أحرف) لتجاوز تحقق GoTrue، ثم ضبط 1234 لاحقاً
    const { data, error } = await supabase.auth.admin.createUser({
      email: user.email,
      password: BOOTSTRAP_PASSWORD,
      email_confirmed_at: new Date().toISOString(),
      user_metadata: { full_name: user.fullName },
    });
    if (error) {
      console.error(`فشل إنشاء ${user.email}:`, error.message);
      return;
    }
    userId = data.user.id;
    console.log(`تم إنشاء المستخدم: ${user.email}`);
  }

  // ضبط كلمة المرور التجريبية (4 أرقام) بهامش bcrypt صالح
  const { error: pwError } = await supabase.rpc('rpc_set_user_password', {
    p_uid: userId,
    p_password: DEMO_PASSWORD,
  });
  if (pwError) {
    console.error(`فشل كلمة المرور لـ ${user.email}:`, pwError.message);
  }

  // إنشاء/تحديث ملف الدور
  const { error: profileError } = await supabase
    .from('profiles')
      .upsert(
      {
        id: userId,
        role: user.role,
        full_name: user.fullName,
        phone: user.phone,
        login_no: user.loginNo,
        active: true,
      },
      { onConflict: 'id' }
    );

  if (profileError) {
    console.error(`فشل ملف ${user.email}:`, profileError.message);
  } else {
    console.log(`تم تعيين الدور ${user.role} لـ ${user.email}`);
  }
}

console.log('=== بدء seed حسابات لوما ===');
for (const user of USERS) {
  await ensureUser(user);
}

console.log('=== اكتمل seed ===');
console.log('حسابات تجريبية (كلمة المرور: ' + DEMO_PASSWORD + '):');
for (const u of USERS) {
  console.log(`  - ${u.loginNo}  (${u.role})`);
}
