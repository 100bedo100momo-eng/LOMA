# نشر لوما (Vercel + Supabase)

## الروابط

| الخدمة | الرابط |
| --- | --- |
| الموقع (Production) | https://loma-flax.vercel.app |
| Vercel Project | https://vercel.com/body-75a1/loma |
| Supabase Project | https://supabase.com/dashboard/project/gveolvfdzxasfsjqxuub |

## بيانات الدخول

| الكود | الدور | الرقم السري |
| --- | --- | --- |
| `1001` | مالك (owner) | `1234` |
| `1002` | بائع (seller) | `1234` |
| `1003` | أمين مخزن (storekeeper) | `1234` |

## إعدادات مشروع Vercel

- Framework: `nextjs`
- Install Command: `sh install.sh`
- Build Command: `npm run build`
- Node: 26.x

### لماذا `sh install.sh`؟

حساب Vercel غير مرتبط بـ GitHub (لا يوجد Login Connection)، لذلك لا يستطيع Vercel سحب
الكود من المستودع مباشرة. الملف `install.sh` (الموجود في جذر الـ deployment) يقوم بـ:

1. `git clone` للمستودع من GitHub (لازم يكون المستودع **عامًا** وقت البناء).
2. نسخ الملفات إلى جذر البناء.
3. `npm install`.

بعد أول نشر، يمكن إرجاع المستودع إلى **Private**؛ الموقع يبقى شغّالًا، لكن أي إعادة نشر
تحتاج إما إرجاعه عامًا مؤقتًا أو ربط GitHub.

### للحصول على نشر تلقائي (مستحسن)

1. افتح https://vercel.com/account/login-connections واربط GitHub.
2. من إعدادات مشروع `loma` → **Git** → اربط مستودع `100bedo100momo-eng/LOMA`.
3. بعدها عطّل Install Command المخصص (اجعله فاضيًا) وأعد النشر — Vercel سيبني من الفرع مباشرة.
4. إن ظهرت شاشة تسجيل دخول Vercel عند فتح الموقع: Settings → **Deployment Protection** → Disable.

## متغيّرات البيئة المضبوطة على Vercel

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (مشفّر)

## قاعدة البيانات

المخطط + سياسات RLS + 17 دالة RPC موجودة في `supabase/migrations/0001..0003`،
وتم تطبيقها على مشروع Supabase `gveolvfdzxasfsjqxuub` مع بيانات تجريبية
(14 منتج، 44 وصفة، 3 موردين، 3 مستخدمين).

## الميزات المضافة (0004)

- **الطلبيات** `/orders` — إنشاء طلب عميل بأصناف متعددة، ومتابعة الحالة (مفتوح / جاهز / تم التسليم / ملغي).
- **فاتورة جديدة** `/invoices/new` — تبويبان:
  - **استخراج (بيع)**: اختيار المنتجات وكمياتها مباشرة، مع الخصم وطريقة الدفع والمدفوع والباقي، ثم إصدار فاتورة بيع تخصم المخزون وتُصدر إشعاراً للمالك (البديل الكامل هو شاشة الكاشير).
  - **تحصيل (سداد)**: استلام مبلغ من عميل ويُخصم من رصيده.
- **إشعارات المالك** `/notifications` + جرس في الشريط العلوي — إشعار تلقائي لكل: فاتورة بيع/مرتجع، تحصيل، توريد، طلب جديد (Triggers في قاعدة البيانات).
- **تغيير كلمة المرور** `/password` — للحساب الحالي (4 أرقام أو أكثر)، والمالك يقدر يغيّر كلمة مرور أي مستخدم من `/users`.
- **زر إجراءات سريعة** عائم (طلب جديد / فاتورة جديدة / منتج جديد) للمالك، و(طلب + فاتورة) للبائع.

الجداول: `orders`, `order_items`, `collections`, `notifications` — مع RLS: الطلبيات والتحصيل للمالك والبائع، والإشعارات للمالك فقط.
