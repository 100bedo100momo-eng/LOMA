/** أنواع لوما المشتركة */

export type Role = 'owner' | 'seller' | 'storekeeper';

export interface Profile {
  id: string;
  role: Role;
  full_name: string | null;
  phone: string | null;
  login_no: string | null;
  active: boolean;
}

/** نوع السعر المختار لسطر البيع — القطاعي هو الافتراضي */
export type PriceType = 'retail' | 'wholesale';

export interface PosProduct {
  id: string;
  name: string;
  unit: 'kg' | 'piece';
  price_sell: number;
  /** سعر الجملة الاختياري لوحدة الصنف نفسها — null/undefined = غير متاح */
  price_wholesale?: number | null;
  stock: number;
  min_order: number;
  image_url: string | null;
  barcode: string | null;
  /** اختيار سريع يظهر عند مرور الماوس (0027) — بوحدة الصنف */
  quick_picks: number[] | null;
  quick_labels: string[] | null;
  category: string | null;
}

export interface InventoryProduct {
  id: string;
  name: string;
  unit: 'kg' | 'piece';
  stock: number;
  min_order: number;
  image_url: string | null;
  description: string | null;
}

export interface InventoryStatusRow {
  product_id: string;
  name: string;
  unit: string;
  stock: number;
  min_order: number;
  image_url: string | null;
  daily_avg: number;
  status: 'green' | 'yellow' | 'red';
}

export interface Sale {
  id: string;
  invoice_no: number;
  type: 'sale' | 'return' | 'suspended';
  seller_id: string;
  shift_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  is_credit: boolean;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  change_amount: number;
  payments: Payment[];
  payment_method: string;
  status: 'completed' | 'suspended' | 'voided';
  return_of: string | null;
  note: string | null;
  created_at: string;
  deleted_at: string | null;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;
  unit: string;
  unit_price: number;
  unit_cost: number;
  quantity: number;
  amount: number;
  discount: number;
  returned_qty: number;
  amount_mode: boolean;
  /** نوع السعر المحفوظ وقت البيع — السجلات القديمة قد تكون null (تُعامل كقطاعي) */
  price_type?: PriceType | null;
}

export interface Payment {
  method: 'cash' | 'wallet' | 'instapay' | 'card' | 'credit';
  amount: number;
}

export interface Product {
  id: string;
  name: string;
  name_en: string | null;
  category: string | null;
  barcode: string | null;
  unit: 'kg' | 'piece';
  price_sell: number;
  /** سعر الجملة الاختياري (لكل وحدة البيع) — null = غير متاح */
  price_wholesale?: number | null;
  price_cost: number;
  avg_cost: number;
  stock: number;
  min_order: number;
  image_url: string | null;
  description: string | null;
  archived: boolean;
  deleted_at: string | null;
  /** اختيار سريع في الكاشير (0027) — بوحدة الصنف */
  quick_picks?: number[] | null;
  quick_labels?: string[] | null;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  archived: boolean;
}

export interface PurchaseUnit {
  id: string;
  name: string;
  /** مضاعف الوحدة مقابل الوحدة الأساسية للمنتج (جوال = 25 كجم) — العمود في القاعدة اسمه ratio */
  ratio: number;
}

export interface Purchase {
  id: string;
  invoice_no: number;
  supplier_id: string | null;
  seller_id: string;
  total: number;
  paid_amount: number;
  status: string;
  received_at: string;
  note: string | null;
}

export interface PurchaseItem {
  id: string;
  purchase_id: string;
  product_id: string;
  product_name: string;
  unit: string;
  purchase_unit: string | null;
  quantity: number;
  unit_cost: number;
  amount: number;
}

export interface Batch {
  id: string;
  product_id: string;
  batch_no: string;
  produced_at: string;
  expires_at: string | null;
  quantity: number;
  cost: number;
  storekeeper_id: string;
  note: string | null;
}

export interface StockMovement {
  id: string;
  product_id: string;
  type: string;
  quantity: number;
  unit: string;
  reference: string | null;
  note: string | null;
  created_at: string;
}

export interface Shift {
  id: string;
  seller_id: string;
  /** اسم من فتح الوردية (البائع / الكاشير) — يُقرأ من profiles */
  seller_name?: string | null;
  /** الفترة المحفوظة عند الفتح: صباحية / مسائية (تُحسب من الوقت إذا كانت NULL) */
  period?: 'morning' | 'evening' | null;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  closing_cash: number | null;
  expected_cash: number | null;
  difference: number | null;
  status: 'open' | 'closed';
  notes: string | null;
}

export interface Expense {
  id: string;
  amount: number;
  category: string;
  note: string;
  shift_id: string | null;
  seller_id: string;
  created_at: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  balance: number;
  archived: boolean;
}

export interface AuditLog {
  id: string;
  actor_id: string;
  actor_name: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

// ===========================================================================
// الطلبيات والتحصيل والإشعارات (0004)
// ===========================================================================

export type OrderStatus = 'open' | 'ready' | 'done' | 'cancelled';

export interface OrderItem {
  id?: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface Order {
  id: string;
  order_no: string;
  customer_id: string | null;
  customer_name: string | null;
  phone: string | null;
  status: OrderStatus;
  total: number;
  note: string | null;
  created_at: string;
  order_items?: OrderItem[];
}

export type PaymentMethod = 'cash' | 'wallet' | 'instapay' | 'card' | 'credit';

export interface Collection {
  id: string;
  collection_no: string;
  customer_id: string | null;
  customer_name: string | null;
  amount: number;
  method: PaymentMethod;
  note: string | null;
  created_by?: string | null;
  created_at: string;
}

export type NotificationKind = 'invoice' | 'collection' | 'supply' | 'order';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  amount: number | null;
  ref_table: string | null;
  ref_id: string | null;
  read_at: string | null;
  created_at: string;
}

// ===== الخزنة والتقارير (0010) =====

/** حركة خزنة (الدرج) — داخل/خارج */
export interface VaultEntry {
  id: string;
  occurred_at: string;
  day: string;
  type: 'shift_open' | 'sale' | 'return' | 'expense' | 'collection' | 'shift_handover' | 'adjustment';
  direction: 'in' | 'out';
  amount: number;
  method: 'cash' | 'wallet' | 'instapay' | 'card' | 'credit';
  kind: 'shortfall' | 'surplus' | null;
  shift_id: string | null;
  sale_id: string | null;
  expense_id: string | null;
  actor_id: string | null;
  note: string | null;
  created_at: string;
}

/** رصيد الخزنة الحالي */
export interface VaultBalance {
  cash_balance: number;
  entries_count: number;
  last_entry_at: string | null;
}

/** ملخص وردية (يُستخدم في التسليم والتقارير) */
export interface ShiftSummary {
  shift_id: string;
  period: 'morning' | 'evening' | null;
  label: string;
  seller_id: string;
  seller_name: string | null;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  sales_total: number;
  cash_sales: number;
  non_cash_sales: number;
  returns_total: number;
  expenses_total: number;
  collections_total: number;
  expected_cash: number;
  closing_cash: number | null;
  handover_total: number;
  /** فرق العد: سالب = عجز، موجب = فائض */
  variance: number;
  shortfall: number;
  surplus: number;
  invoice_count: number;
  status: 'open' | 'closed';
}

/** لقطة تقرير اليومية المحفوظة (جدول استرجاعي) */
export interface DailyReportRow {
  id: string;
  day: string;
  label: string;
  sales_total: number;
  returns_total: number;
  expenses_total: number;
  collections_total: number;
  shortfall_total: number;
  surplus_total: number;
  profit: number;
  opening_cash: number;
  closing_expected: number;
  closing_actual: number;
  vault_balance: number;
  status: 'draft' | 'closed' | 'locked';
  note: string | null;
  /** اللقطة الكاملة (يومية) — تُملأ عند الجلب المفرد */
  snapshot?: DailyReportSnapshot;
  created_at: string;
  updated_at: string;
}

/** لقطة تقرير الوردية المحفوظة (جدول استرجاعي) */
export interface ShiftReportRow {
  id: string;
  shift_id: string;
  day: string;
  period: 'morning' | 'evening' | null;
  label: string;
  seller_name: string | null;
  opened_at: string | null;
  closed_at: string | null;
  opening_cash: number;
  cash_sales: number;
  non_cash_sales: number;
  returns_total: number;
  expenses_total: number;
  collections_total: number;
  expected_cash: number;
  closing_cash: number;
  shortfall: number;
  surplus: number;
  invoice_count: number;
  status: 'draft' | 'closed' | 'locked';
  note: string | null;
  created_at: string;
}

/** بنود لقطة اليومية (jsonb snapshot) */
export interface DailyReportSnapshot {
  day?: string;
  sales_total?: number;
  cash_sales?: number;
  returns_total?: number;
  expenses_total?: number;
  collections_total?: number;
  cost_total?: number;
  profit?: number;
  shortfall_total?: number;
  surplus_total?: number;
  variance_total?: number;
  drawer_matched?: boolean;
  open_shifts?: number;
  invoice_count?: number;
  opening_cash?: number;
  closing_expected?: number;
  closing_actual?: number;
  vault_balance?: number;
  shifts?: Array<{
    shift_id: string;
    label: string;
    seller_name: string | null;
    period: 'morning' | 'evening' | null;
    opened_at: string;
    closed_at: string | null;
    status: 'open' | 'closed';
    opening_cash: number | null;
    closing_cash: number | null;
    expected_cash: number | null;
    difference: number | null;
    notes: string | null;
  }>;
  top_items?: Array<{ product_name: string; quantity: number; amount: number }>;
  expense_categories?: Array<{ category: string; amount: number }>;
  payment_methods?: Array<{ method: string; amount: number }>;
  saved_at?: string;
}

/* ===== المرتجعات (0009) ===== */
export type ReturnDisposition = 'stock' | 'waste' | 'reuse';

export interface ReturnLine {
  name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface ReturnRow {
  id: string;
  return_no: number;
  created_at: string;
  customer_name: string | null;
  reason: string;
  disposition: ReturnDisposition;
  return_total: number;
  refund_method: string;
  created_by_name: string;
  sale_invoice: number | null;
  items: ReturnLine[];
}

/* ===== الموظفون والحضور (0009) ===== */
export type SalaryType = 'monthly' | 'daily' | 'hourly';
export type AttendanceStatus = 'present' | 'absent' | 'leave' | 'late';

export interface Employee {
  id: string;
  profile_id: string | null;
  full_name: string;
  job_title: string;
  phone: string | null;
  national_id: string | null;
  address: string | null;
  birth_date: string | null;
  hire_date: string | null;
  salary_type: SalaryType;
  salary_amount: number;
  work_hours_per_day: number;
  id_card_url: string | null;
  photo_url: string | null;
  active: boolean;
  notes: string | null;
  today_status: AttendanceStatus | null;
  today_check_in: string | null;
  today_check_out: string | null;
  /** حالة الموظف: نشط / مفصول (0015) */
  status?: EmployeeStatus;
  terminated_at?: string | null;
  termination_reason?: string | null;
  /** نظام الساعات: يومي أو شهري (0015) */
  hours_mode?: HoursMode;
  monthly_hours?: number;
  /** ساعات اليوم المجمّعة من الجلسات */
  today_hours?: number;
  sessions_count?: number;
  open_session?: boolean;
}

export type EmployeeStatus = 'active' | 'terminated';
export type HoursMode = 'daily' | 'monthly';

/** جلسة حضور (دخول/خروج) — عدة جلسات في اليوم (0015) */
export interface AttendanceSessionRow {
  id: string;
  employee_id: string;
  full_name: string;
  work_date: string;
  check_in: string;
  check_out: string | null;
  hours: number | null;
  note: string | null;
  created_at: string;
}

/** مستحقات الساعات لموظف في فترة (0015) */
export interface EmployeeHoursRow {
  employee_id: string;
  full_name: string;
  hours_mode: HoursMode;
  days_in_range: number;
  target_hours: number;
  hours_worked: number;
  hours_balance: number;
  hourly_rate: number;
  due_hours: number;
  due_amount: number;
  paid_hours: number;
  paid_amount: number;
}

/** صف مستحقات الساعات لكل الموظفين (0015) */
export interface HourlyDueRow {
  employee_id: string;
  full_name: string;
  job_title: string;
  salary_type: SalaryType;
  hours_mode: HoursMode;
  hours_worked: number;
  paid_hours: number;
  due_hours: number;
  hourly_rate: number;
  due_amount: number;
  paid_amount: number;
}

/** تصنيف مصروف مرتبط بشجرة الحسابات (0015) */
export interface ExpenseCategoryRow {
  id: string;
  name: string;
  account_code: string;
  kind: string | null;
  sort_order: number;
  active: boolean;
}

/** منتج مجمّع ومكوناته (0015) */
export interface CompositeRow {
  parent_id: string;
  parent_name: string;
  parent_unit: string;
  price_sell: number;
  components: CompositeComponent[];
  available: number;
  components_value: number;
}

export interface CompositeComponent {
  component_id: string;
  name: string;
  unit: string;
  quantity: number;
  stock: number;
  available: number;
  avg_cost: number;
}

/** حضور المستخدم الحالي اليوم (0012) */
export interface MyAttendance {
  employee_id: string;
  full_name: string;
  job_title: string;
  work_date: string | null;
  status: AttendanceStatus | null;
  check_in: string | null;
  check_out: string | null;
  hours: number | null;
  sessions_count?: number;
  open_session?: boolean;
  today_hours?: number;
}

/** صف في سجل الحضور بالتوقيتات (0012) */
export interface AttendanceLogRow {
  work_date: string;
  employee_id: string;
  full_name: string;
  job_title: string;
  status: AttendanceStatus;
  check_in: string | null;
  check_out: string | null;
  hours: number | null;
  note: string | null;
  marked_at: string | null;
}

export interface AttendanceSummaryRow {
  employee_id: string;
  full_name: string;
  job_title: string;
  salary_type: SalaryType;
  salary_amount: number;
  days_present: number;
  days_absent: number;
  days_leave: number;
  hours_total: number;
  hours_avg: number;
}

export interface PayrollRow {
  employee_id: string;
  full_name: string;
  job_title: string;
  salary_type: SalaryType;
  salary_amount: number;
  daily_rate: number;
  hourly_rate: number;
  days_in_range: number;
  days_present: number;
  days_absent: number;
  days_leave: number;
  hours_total: number;
  gross: number;
  deduction: number;
  net: number;
  /** سقف الفترة = الراتب الشهري × (أيام الفترة / 30) — null لغير الشهري */
  cap_amount?: number | null;
  /** قيمه الساعات قبل تطبيق السقف = الساعات × أجر الساعة */
  hours_pay?: number;
  /** true إن ضرب الأجر الساعاتُ سقفَ الراتب فتم تقييده */
  capped?: boolean;
  hours_mode?: HoursMode;
  monthly_hours?: number;
  target_hours?: number;
  hours_balance?: number;
}

/* ===== شجرة الحسابات ودفتر اليومية (0013) ===== */
export type AccountKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'contra';

export interface AccountRow {
  code: string;
  name: string;
  kind: AccountKind;
  nature: 'debit' | 'credit';
  parent_code: string | null;
  sort_order: number;
  debit: number;
  credit: number;
  balance: number;
  /** من rpc_accounts_admin (0027) — غير متاحة في rpc_accounts_overview */
  active?: boolean;
  is_system?: boolean;
  ledger_count?: number;
  category_count?: number;
  child_count?: number;
  /** صحيح إذا كان الكود مرتبطاً بمحرّك القيود ولا يجوز تغييره */
  code_locked?: boolean;
}

/* ===== الطلبات الخارجية العامة (0027) ===== */
export type PublicOrderStatus = 'new' | 'confirmed' | 'ready' | 'delivered' | 'cancelled';
export type DeliveryMethod = 'delivery' | 'pickup';
/** طريقة دفع الطلب الأونلاين (0029): كاش عند الاستلام أو فيزا (تسجيل نية فقط، بدون بوابة دفع) */
export type PublicPaymentMethod = 'cash' | 'visa';
export const PUBLIC_PAYMENT_LABEL: Record<PublicPaymentMethod, string> = {
  cash: 'كاش عند الاستلام',
  visa: 'فيزا',
};

export interface PublicOrderSettings {
  enabled: boolean;
  shop_name: string;
  headline: string;
  subheadline: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  notes: string | null;
  min_order: number;
  show_prices: boolean;
  allow_delivery: boolean;
  allow_pickup: boolean;
  delivery_note: string | null;
}

export interface PublicCatalogItem {
  product_id: string;
  name: string;
  category: string | null;
  unit: 'kg' | 'piece';
  price: number;
  image_url: string | null;
  unit_label: string;
  min_order: number;
  in_stock: boolean;
  quick_picks: number[] | null;
  quick_labels: string[] | null;
  sort_order: number;
}

export interface PublicCatalogAdminRow {
  product_id: string;
  name: string;
  category: string | null;
  unit: 'kg' | 'piece';
  price: number;
  visible: boolean;
  sort_order: number;
  unit_label: string | null;
  archived: boolean;
  /** اختيارات سريعة للكاشير (0027) — تُدار من نفس الشاشة */
  quick_picks: number[] | null;
  quick_labels: string[] | null;
}

export interface PublicOrderLine {
  product_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface PublicOrderRow {
  id: string;
  public_no: string;
  customer_name: string;
  phone: string;
  area: string | null;
  address: string | null;
  delivery_method: DeliveryMethod;
  payment_method: PublicPaymentMethod;
  preferred_time: string | null;
  note: string | null;
  total: number;
  items_count: number;
  status: PublicOrderStatus;
  owner_note: string | null;
  created_at: string;
  items: PublicOrderLine[];
}

export interface AccountsSummary {
  from_date: string;
  to_date: string;
  sales_revenue: number;
  sales_returns: number;
  net_revenue: number;
  cogs: number;
  waste: number;
  salaries: number;
  bonuses: number;
  other_income: number;
  operating_expenses: number;
  gross_profit: number;
  total_expenses: number;
  net_profit: number;
  cash_balance: number;
  receivables: number;
  payables: number;
  inventory_value: number;
  employee_advances: number;
  salaries_due: number;
  entries_count: number;
}

export type AdjustmentKind = 'advance' | 'deduction' | 'bonus';

export interface EmployeeAdjustment {
  id: string;
  employee_id: string;
  kind: AdjustmentKind;
  amount: number;
  reason: string | null;
  effective_date: string;
  settled_amount: number;
  remaining: number;
  status: 'open' | 'settled' | 'cancelled';
  created_at: string;
}

export interface EmployeeStatement {
  employee_id: string;
  full_name: string;
  job_title: string;
  salary_type: SalaryType;
  salary_amount: number;
  bonuses_total: number;
  deductions_total: number;
  advances_total: number;
  advances_settled: number;
  advances_open: number;
  payroll_accrued: number;
  payroll_paid: number;
  payroll_remaining: number;
  payroll_status: 'none' | 'paid' | 'unpaid' | 'partial';
  net_due: number;
  last_paid_at: string | null;
  open_adjustments: number;
}

export interface PayrollPaymentRow {
  id: string;
  employee_id: string;
  full_name: string;
  period_from: string;
  period_to: string;
  gross: number;
  absence_deduction: number;
  bonuses: number;
  deductions: number;
  advances: number;
  net: number;
  paid_amount: number;
  remaining: number;
  status: 'unpaid' | 'paid';
  paid_at: string | null;
  note: string | null;
}

/* ===== المرتجعات من الفواتير (0013) ===== */
export interface InvoiceSearchRow {
  id: string;
  invoice_no: number;
  customer_name: string | null;
  total: number;
  status: string;
  created_at: string;
  items_count: number;
  returned_total: number;
  fully_returned: boolean;
}

export interface SaleItemForReturn {
  sale_item_id: string;
  product_id: string;
  product_name: string;
  unit: string;
  unit_price: number;
  quantity: number;
  returned_qty: number;
  remaining: number;
}

export const SALE_STATUS_LABEL: Record<string, string> = {
  completed: 'نُفذت',
  partially_returned: 'مرتجع جزئي',
  returned: 'مرتجع',
  voided: 'ملغاة',
};

/* ============================================================================
 * تقرير الساعات لفترة زمنية (0025)
 * ==========================================================================*/

/** ساعات موظف واحد داخل الفترة */
export interface HoursReportEmployee {
  employee_id: string;
  full_name: string;
  job_title: string | null;
  hours: number;
  sessions: number;
  open_sessions: number;
  first_in: string | null;
  last_out: string | null;
}

/** ساعات يوم واحد (كل الموظفين أو موظف مختار) */
export interface HoursReportDay {
  day: string;
  hours: number;
}

/** ساعات يوم لموظف واحد — للتفصيل المتقاطع */
export interface HoursReportDayEmployee extends HoursReportDay {
  employee_id: string;
  full_name: string;
}

/** نتيجة rpc_hours_report الكاملة */
export interface HoursReport {
  from: string;
  to: string;
  total_hours: number;
  sessions_count: number;
  open_sessions: number;
  total_days: number;
  tz: string;
  employees: HoursReportEmployee[];
  daily: HoursReportDay[];
  daily_by_employee: HoursReportDayEmployee[];
}

/** صف واحد من rpc_hours_sessions (سجل بسجل) */
export interface HoursSessionRow {
  session_id: string;
  employee_id: string;
  full_name: string | null;
  check_in: string;
  check_out: string | null;
  hours: number;
  is_open: boolean;
  /** true = الجلسة بدأت قبل الفترة أو انتهت بعدها فحُسب جزء منها فقط */
  clipped: boolean;
}

/** المستحق الكلي لموظف في فترة (0026) — rpc_payroll_due */
export interface PayrollDueRow {
  employee_id: string;
  full_name: string;
  hours_total: number;
  hourly_rate: number;
  due_amount: number;
  cap_amount: number | null;
  capped: boolean;
  paid_amount: number;
  remaining: number;
}
