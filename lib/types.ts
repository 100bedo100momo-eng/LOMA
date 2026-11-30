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

export interface PosProduct {
  id: string;
  name: string;
  unit: 'kg' | 'piece';
  price_sell: number;
  stock: number;
  min_order: number;
  image_url: string | null;
  barcode: string | null;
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
  price_cost: number;
  avg_cost: number;
  stock: number;
  min_order: number;
  image_url: string | null;
  description: string | null;
  archived: boolean;
  deleted_at: string | null;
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
  factor: number;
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
