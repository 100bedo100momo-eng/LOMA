import { z } from 'zod';
import { printerProfileSchema } from './label-schema';

/**
 * مخططات التحقق (zod) — تُطبق على السيرفر في Server Actions و Route Handlers.
 * الأوزان والأسعار والكميات أرقام موجبة منطقية، والنصوص بطول محدود.
 */

/** كمية (وزن بالكيلو أو عدد قطع) */
export const quantitySchema = z
  .union([z.number(), z.string()])
  .transform((v) => parseFloat(String(v)))
  .pipe(z.number().positive('الكمية يجب أن تكون أكبر من صفر'))
  .transform((v) => Math.round((v + Number.EPSILON) * 1000) / 1000);

/** كمية تسمح بالصفر (جرد) */
export const nonNegativeQtySchema = z
  .union([z.number(), z.string()])
  .transform((v) => parseFloat(String(v)))
  .pipe(z.number().nonnegative('الكمية لا يمكن أن تكون سالبة'))
  .transform((v) => Math.round((v + Number.EPSILON) * 1000) / 1000);

/** مبلغ (جنيه) */
export const moneySchema = z
  .union([z.number(), z.string()])
  .transform((v) => parseFloat(String(v)))
  .pipe(z.number().nonnegative('المبلغ لا يمكن أن يكون سالباً'))
  .transform((v) => Math.round((v + Number.EPSILON) * 100) / 100);

/** سعر (يجب أن يكون موجباً في البيع والشراء) */
export const priceSchema = z
  .union([z.number(), z.string()])
  .transform((v) => parseFloat(String(v)))
  .pipe(z.number().positive('السعر يجب أن يكون أكبر من صفر'))
  .transform((v) => Math.round((v + Number.EPSILON) * 100) / 100);

/** نص بطول محدود */
export const textSchema = (max: number) =>
  z.string().trim().min(1, 'يجب كتابة قيمة').max(max, `الحد الأقصى ${max} حرف`);

/** إضافة صنف للفاتورة */
export const cartItemSchema = z.object({
  product_id: z.string().uuid('معرف الصنف غير صالح'),
  quantity: quantitySchema,
  unit_price: priceSchema,
  amount: z.number().optional(),
  amount_mode: z.boolean().optional(),
  /** نوع السعر — الافتراضي قطاعي (توافق مع الشاشات القديمة) */
  price_type: z.enum(['retail', 'wholesale']).default('retail'),
  /** وحدة البيع — اختيارية للتوافق، وتُتحقق على السيرفر مقابل وحدة المنتج */
  unit: z.enum(['kg', 'piece']).optional(),
});

/** إنشاء بيع */
export const createSaleSchema = z.object({
  idempotency_key: z.string().min(1, 'مفتاح التكرار مطلوب').max(128),
  seller_id: z.string().uuid(),
  shift_id: z.string().uuid().nullable().optional(),
  customer_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().max(100).nullable().optional(),
  customer_phone: z.string().max(30).nullable().optional(),
  is_credit: z.boolean().default(false),
  items: z.array(cartItemSchema).min(1, 'الفاتورة يجب أن تحتوي على صنف واحد على الأقل'),
  discount: moneySchema.default(0),
  paid_amount: moneySchema.default(0),
  payments: z.array(z.object({ method: z.string(), amount: moneySchema })).default([]),
  payment_method: z.enum(['cash', 'wallet', 'instapay', 'card', 'credit']),
  note: z.string().max(255).nullable().optional(),
});

/** مرتجع */
export const createReturnSchema = z.object({
  sale_id: z.string().uuid(),
  seller_id: z.string().uuid(),
  items: z.array(cartItemSchema).min(1),
  paid_amount: moneySchema.default(0),
  payment_method: z.enum(['cash', 'wallet', 'instapay', 'card', 'credit']).default('cash'),
  note: z.string().max(255).nullable().optional(),
});

/** شراء */
export const createPurchaseSchema = z.object({
  supplier_id: z.string().uuid().nullable().optional(),
  seller_id: z.string().uuid(),
  items: z.array(
    z.object({
      product_id: z.string().uuid(),
      quantity: quantitySchema,
      unit_cost: z.union([z.number(), z.string()]).transform((v) => parseFloat(String(v)))
        .pipe(z.number().nonnegative())
        .transform((v) => Math.round((v + Number.EPSILON) * 100) / 100),
      purchase_unit: z.string().max(50).nullable().optional(),
    })
  ).min(1),
  paid_amount: moneySchema.default(0),
  note: z.string().max(255).nullable().optional(),
});

/** تشغيلة إنتاج */
export const createBatchSchema = z.object({
  product_id: z.string().uuid(),
  storekeeper_id: z.string().uuid(),
  batch_no: textSchema(50),
  quantity: quantitySchema,
  produced_at: z.string().max(40).nullable().optional(),
  expires_at: z.string().max(20).nullable().optional(),
  cost: moneySchema.default(0),
  note: z.string().max(255).nullable().optional(),
});

/** تسوية مخزون / هالك */
export const adjustStockSchema = z.object({
  product_id: z.string().uuid(),
  actor_id: z.string().uuid(),
  quantity: z.union([z.number(), z.string()]).transform((v) => parseFloat(String(v)))
    .pipe(z.number().refine((v) => v !== 0, 'الكمية لا يمكن أن تكون صفراً'))
    .transform((v) => Math.round((v + Number.EPSILON) * 1000) / 1000),
  type: z.enum(['adjustment', 'waste']).default('adjustment'),
  note: z.string().max(255).nullable().optional(),
});

/** جرد */
export const countStockSchema = z.object({
  product_id: z.string().uuid(),
  actor_id: z.string().uuid(),
  actual_qty: nonNegativeQtySchema,
  note: z.string().max(255).nullable().optional(),
});

/** مصروف */
export const expenseSchema = z.object({
  amount: moneySchema,
  category: textSchema(50),
  note: z.string().max(255).nullable().optional(),
  seller_id: z.string().uuid(),
  shift_id: z.string().uuid().nullable().optional(),
});

/** ورديات — اسم الوردية يُحسب من الفترة (صباحية/مسائية) على السيرفر */
export const openShiftSchema = z.object({
  seller_id: z.string().uuid(),
  opening_cash: moneySchema.default(0),
  /** الفترة المختارة في الكاشير — تُستخدم لتسمية الوردية، والافتراضي = الفترة الحالية */
  period: z.enum(['morning', 'evening']).nullable().optional(),
});

export const closeShiftSchema = z
  .object({
    shift_id: z.string().uuid(),
    seller_id: z.string().uuid(),
    /** النقدية المعدودة في الدرج — إجبارية لأن التسليم يوازي الخزنة */
    closing_cash: moneySchema,
    /** سبب العجز/الفائض — إجباري عند وجود فرق */
    note: z.string().max(255).nullable().optional(),
  })
  .strict();

/** تقارير اليومية والوردية (المالك) */
export const saveDailyReportSchema = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح')
    .optional()
    .nullable(),
  note: z.string().max(500).nullable().optional(),
});

export const saveShiftReportSchema = z.object({
  shift_id: z.string().uuid(),
  note: z.string().max(500).nullable().optional(),
});

export const deleteReportSchema = z.object({
  kind: z.enum(['daily', 'shift']),
  id: z.string().uuid(),
});

/** إدارة المستخدمين (المالك) */
export const createUserSchema = z.object({
  login_no: z
    .string()
    .regex(/^\d+$/, 'رقم الدخول يجب أن يكون أرقاماً')
    .min(1, 'رقم الدخول مطلوب')
    .max(20),
  password: z.string().min(4, 'كلمة المرور يجب أن تكون 4 أحرف على الأقل').max(128),
  role: z.enum(['seller', 'storekeeper', 'owner']),
  full_name: z.string().max(100).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
});

export const updateRoleSchema = z.object({
  profile_id: z.string().uuid(),
  role: z.enum(['seller', 'storekeeper', 'owner']),
});

/** تعديل سعر بيع (المالك) */
export const updatePriceSchema = z.object({
  product_id: z.string().uuid(),
  price_sell: priceSchema,
  actor_id: z.string().uuid(),
});

/** تعديل منتج (المالك) */
export const updateProductSchema = z.object({
  product_id: z.string().uuid(),
  name: textSchema(100),
  unit: z.enum(['kg', 'piece']),
  price_sell: priceSchema,
  /** سعر جملة اختياري: null/غائب = مسح السعر الحالي */
  price_wholesale: priceSchema.nullable().optional(),
  price_cost: moneySchema,
  min_order: nonNegativeQtySchema,
  barcode: z.string().max(30).nullable().optional(),
  category: z.string().max(50).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  image_url: z.string().max(500).nullable().optional(),
  archived: z.boolean().default(false),
});

/** تنظيف نص حر قبل الحفظ: يشيل أحرف التحكم ويضغط المسافات ويقص الطول */
const labelText = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().max(max, `الحد الأقصى ${max} حرفًا`));

/**
 * بيانات الليبل الثابتة للمنتج (المكونات / العبوة / الوزن / الباركود).
 * تُحفظ على المنتج نفسه، والسيرفر يتحقق من الصلاحية والملكية (المنتج غير محذوف).
 */
export const updateProductLabelSchema = z.object({
  product_id: z.string().uuid(),
  label_ingredients: labelText(160).nullable().optional(),
  label_pack_type: labelText(30).nullable().optional(),
  label_weight: labelText(20).nullable().optional(),
  /** أرقام فقط 8–20 أو فارغ (فارغ = مسح الباركود) */
  barcode: z
    .string()
    .trim()
    .regex(/^\d{8,20}$/, 'الباركود لازم أرقام فقط (8–20 رقمًا)')
    .or(z.literal(''))
    .nullable()
    .optional(),
});

/** حذف فاتورة ناعم (المالك) */
export const softDeleteSaleSchema = z.object({
  sale_id: z.string().uuid(),
  actor_id: z.string().uuid(),
});

/** إضافة منتج جديد (المالك) */
export const createProductSchema = z.object({
  name: textSchema(100),
  unit: z.enum(['kg', 'piece']),
  price_sell: priceSchema,
  /** سعر جملة اختياري: null/غائب = غير متاح */
  price_wholesale: priceSchema.nullable().optional(),
  price_cost: moneySchema,
  min_order: nonNegativeQtySchema,
  barcode: z.string().max(30).nullable().optional(),
  category: z.string().max(50).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  image_url: z.string().max(500).nullable().optional(),
});

/** العميل */
export const customerSchema = z.object({
  name: textSchema(100),
  phone: z.string().max(30).nullable().optional(),
  notes: z.string().max(255).nullable().optional(),
});

/** تسجيل سداد عميل آجل */
export const customerPaymentSchema = z.object({
  customer_id: z.string().uuid(),
  amount: moneySchema,
});

// ===========================================================================
// الطلبيات والتحصيل وكلمة المرور (0004)
// ===========================================================================

/** صنف داخل طلب */
export const orderItemSchema = z.object({
  product_id: z.string().uuid().nullable().optional(),
  product_name: textSchema(120),
  quantity: quantitySchema,
  unit_price: moneySchema,
  amount: moneySchema.optional(),
});

/** إنشاء طلب جديد */
export const createOrderSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().trim().max(100).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  items: z.array(orderItemSchema).min(1, 'أضف صنفاً واحداً على الأقل').max(100),
});

/** حالة الطلب */
export const orderStatusSchema = z.object({
  order_id: z.string().uuid(),
  status: z.enum(['open', 'ready', 'done', 'cancelled']),
});

/** فاتورة تحصيل (سداد من عميل) */
export const createCollectionSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().trim().max(100).nullable().optional(),
  amount: priceSchema,
  method: z.enum(['cash', 'wallet', 'instapay', 'card', 'credit']).default('cash'),
  note: z.string().trim().max(500).nullable().optional(),
});

/** تغيير كلمة المرور الشخصية */
export const changePasswordSchema = z.object({
  current: z.string().min(1, 'اكتب كلمة المرور الحالية').max(72),
  next: z.string().min(4, 'كلمة المرور 4 خانات على الأقل').max(72),
});

/** حذف فاتورة (المالك فقط) — يقبل معرّف بيع أو معرّف تحصيل */
export const voidInvoiceSchema = z.object({
  id: z.string().uuid('معرّف الفاتورة غير صحيح'),
});

/** إعدادات المالك: صلاحيات الأدوار + خصائص النظام */
export const settingsSchema = z.object({
  permissions: z.record(z.string(), z.record(z.string(), z.boolean())).optional().default({}),
  features: z.record(z.string(), z.boolean()).optional().default({}),
});

/** مقاس ليبل — كل المقاسات بالمليمتر (10..300) */
export const labelSizeSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(40),
  widthMm: z.coerce.number().min(10, 'أصغر مقاس 10 مم').max(300, 'أكبر مقاس 300 مم'),
  heightMm: z.coerce.number().min(10, 'أصغر مقاس 10 مم').max(300, 'أكبر مقاس 300 مم'),
});

/**
 * إعدادات الطباعة: المقاس الافتراضي + الاتجاه + المقاسات + ملف الطابعة.
 * نقبل version 1 القديمة (بدون printer) ونرحّلها في parsePrintSettings،
 * حتى يظل صف app_settings القديم مقروءًا بدون migration.
 */
export const printSettingsSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]).optional(),
  defaultSizeId: z.string().trim().min(1).max(40),
  /** اختياري ومتجاهَل: الاتجاه ثابت (LABEL_ORIENTATION) — نقبله فقط لتوافق النسخ القديمة */
  orientation: z.enum(['portrait', 'landscape']).optional(),
  sizes: z.array(labelSizeSchema).min(1, 'لازم يكون فيه مقاس واحد').max(20, 'الحد الأقصى 20 مقاس'),
  printer: printerProfileSchema.optional(),
});

/* ===== المرتجعات (للمخزون / هالك) ===== */
export const registerReturnSchema = z.object({
  sale_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().trim().max(100).nullable().optional(),
  customer_phone: z.string().trim().max(30).nullable().optional(),
  reason: textSchema(300),
  disposition: z.enum(['stock', 'waste', 'reuse']),
  refund_method: z.enum(['cash', 'wallet', 'instapay', 'card', 'credit', 'none']).default('cash'),
  note: z.string().trim().max(300).nullable().optional(),
  items: z
    .array(
      z.object({
        product_id: z.string().uuid('معرف الصنف غير صالح'),
        quantity: quantitySchema,
        unit_price: priceSchema.optional(),
      })
    )
    .min(1, 'أضف صنفاً واحداً على الأقل'),
});

/* ===== الموظفون ===== */
export const employeeSchema = z.object({
  id: z.string().uuid().optional(),
  profile_id: z.string().uuid().nullable().optional(),
  full_name: textSchema(120),
  job_title: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(30).optional(),
  national_id: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  birth_date: z.string().trim().max(10).optional(),
  hire_date: z.string().trim().max(10).optional(),
  salary_type: z.enum(['monthly', 'daily', 'hourly']).default('monthly'),
  salary_amount: moneySchema.default(0),
  work_hours_per_day: z.coerce.number().min(1).max(24).default(8),
  id_card_url: z.string().max(500).optional(),
  photo_url: z.string().max(500).optional(),
  active: z.boolean().default(true),
  notes: z.string().trim().max(300).optional(),
  /** نظام الساعات: يومي أو شهري (0015) */
  hours_mode: z.enum(['daily', 'monthly']).default('daily'),
  /** الساعات الشهرية المطلوبة — تُستخدم في نظام الساعات الشهري */
  monthly_hours: z.coerce.number().min(1).max(744).default(208),
});

export const attendancePunchSchema = z.object({
  employee_id: z.string().uuid(),
  action: z.enum(['in', 'out']),
});

export const attendanceMarkSchema = z.object({
  employee_id: z.string().uuid(),
  work_date: z.string().trim().min(10).max(10),
  status: z.enum(['present', 'absent', 'leave', 'late']),
  note: z.string().trim().max(200).optional(),
});

export const payrollRangeSchema = z.object({
  from: z.string().trim().min(10).max(10),
  to: z.string().trim().min(10).max(10),
});

/* ===== حسابات الموظفين (0013) ===== */
export const employeeAdjustmentSchema = z.object({
  employee_id: z.string().uuid(),
  kind: z.enum(['advance', 'deduction', 'bonus']),
  amount: moneySchema.refine((v) => v > 0, 'المبلغ لازم يكون أكبر من صفر'),
  reason: z.string().trim().max(300).optional(),
  effective_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح')
    .optional(),
});

export const payrollSettleSchema = z.object({
  employee_id: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
  pay_now: z.boolean().default(true),
  note: z.string().trim().max(300).optional(),
});

export const payrollPaySchema = z.object({ payment_id: z.string().uuid() });

/* ===== ميزات 0015: جلسات الحضور · التسريح · صرف الساعات · تصنيفات المصاريف · التركيبات ===== */

/** جلسة حضور واحدة (دخول/خروج) — التوقيتات ISO كاملة */
export const attendanceSessionSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid(),
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
  check_in: z.string().min(10, 'وقت الدخول مطلوب'),
  check_out: z.string().min(10).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

export const attendanceSessionDeleteSchema = z.object({ id: z.string().uuid() });

/** تسريح موظف */
export const terminateEmployeeSchema = z.object({
  employee_id: z.string().uuid(),
  reason: textSchema(300),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح')
    .optional(),
});

export const rehireEmployeeSchema = z.object({
  employee_id: z.string().uuid(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح')
    .optional(),
});

/** صرف مستحق الساعات لفترة */
export const hourlyPaySchema = z.object({
  employee_id: z.string().uuid(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
  note: z.string().trim().max(300).optional(),
});

/** تعديل المبلغ المصروف من سجل مرتب */
export const payrollSetPaidSchema = z.object({
  payment_id: z.string().uuid(),
  paid_amount: moneySchema,
});

/** تعديل سلفة/خصم/مكافأة */
export const adjustmentUpdateSchema = z.object({
  id: z.string().uuid(),
  amount: z.coerce.number().positive('المبلغ لازم يكون أكبر من صفر'),
  reason: z.string().trim().max(300).optional(),
  effective_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح')
    .optional(),
});

/** تصنيف مصروف مرتبط بشجرة الحسابات */
export const expenseCategorySchema = z.object({
  id: z.string().uuid().optional(),
  name: textSchema(60),
  account_code: z.string().trim().min(3).max(10),
  kind: z.string().trim().max(20).optional(),
});

/** مكوّن داخل تركيبة منتج */
export const compositeComponentSchema = z.object({
  component_id: z.string().uuid(),
  quantity: z.coerce.number().positive('كمية المكوّن لازم تكون أكبر من صفر'),
});

export const compositeSchema = z.object({
  parent_id: z.string().uuid(),
  is_composite: z.boolean().default(true),
  items: z.array(compositeComponentSchema).default([]),
});

/** مورد */
export const supplierSchema = z.object({
  id: z.string().uuid().optional(),
  name: textSchema(120),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(300).optional(),
});

/* ===========================================================================
 * شجرة الحسابات — تعديل المالك (0027)
 * =========================================================================== */
export const accountSaveSchema = z.object({
  /** الكود الجديد (أو الكود الحالي عند عدم تغييره) */
  code: z.string().trim().regex(/^[0-9]{3,6}$/, 'كود الحساب لازم أرقام من ٣ إلى ٦ خانات'),
  name: textSchema(80),
  kind: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense', 'contra']),
  nature: z.enum(['debit', 'credit']),
  parent_code: z.string().trim().max(10).nullable().optional(),
  sort_order: z.coerce.number().int().min(0).max(9999).optional(),
  active: z.coerce.boolean().optional(),
  /** الكود القديم — يُمرَّر عند التعديل فقط (وبدونه = إنشاء حساب جديد) */
  old_code: z.string().trim().max(10).nullable().optional(),
});

export const accountArchiveSchema = z.object({
  code: z.string().trim().min(3).max(10),
  active: z.coerce.boolean().default(false),
});

/** اختيار سريع للكاشير — كميات وتسميات بنفس الترتيب (حد أقصى ٦) */
export const quickPicksSchema = z.object({
  product_id: z.string().uuid(),
  quick_picks: z
    .array(z.coerce.number().positive('الكمية لازم تكون أكبر من صفر').max(500))
    .max(6, '٦ اختيارات كحد أقصى')
    .default([]),
  quick_labels: z.array(z.string().trim().max(20)).max(6).default([]),
});

/** إعدادات السايت العام للطلبات الخارجية */
export const publicOrderSettingsSchema = z.object({
  enabled: z.coerce.boolean().optional(),
  shop_name: textSchema(60).optional(),
  headline: z.string().trim().max(120).optional(),
  subheadline: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  whatsapp: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(600).nullable().optional(),
  min_order: moneySchema.optional(),
  show_prices: z.coerce.boolean().optional(),
  allow_delivery: z.coerce.boolean().optional(),
  allow_pickup: z.coerce.boolean().optional(),
  delivery_note: z.string().trim().max(200).nullable().optional(),
});

/** إظهار/ترتيب صنف في كتالوج السايت العام */
export const publicCatalogSetSchema = z.object({
  product_id: z.string().uuid(),
  visible: z.coerce.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).max(9999).default(0),
  unit_label: z.string().trim().max(20).nullable().optional(),
});

export const publicOrderStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['new', 'confirmed', 'ready', 'delivered', 'cancelled']),
  owner_note: z.string().trim().max(300).nullable().optional(),
});
