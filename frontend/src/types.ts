export type Route =
  | 'shop'
  | 'wishlist'
  | 'cart'
  | 'checkout'
  | 'account'
  | 'register'
  | 'orders'
  | 'support'
  | 'confirmation'
  | 'admin';

export type AdminSection =
  | 'overview'
  | 'news'
  | 'noc'
  | 'audit'
  | 'orders'
  | 'inventory'
  | 'customers'
  | 'support'
  | 'reports';

export interface Product {
  id: number;
  sku: string;
  slug?: string;
  name: string;
  category: string;
  price: number; // DZD display integer (price_cents / 100)
  price_cents: number;
  previousPrice?: number;
  previous_price_cents?: number;
  stock: number;
  rating: number;
  review_count?: number;
  tag: string;
  icon: string;
  theme: string;
  description: string;
  platform?: string;
  image?: string;
  images?: string[];
  details?: ProductDetails;
  sourceUrl?: string;
  featured_rank?: number;
}

export interface ProductDetails {
  edition?: string;
  region?: string;
  condition?: string;
  warranty?: string;
  returns?: string;
}

export interface ProductReview {
  id: number;
  customer_name: string;
  rating: number;
  body: string;
  created_at: string;
  verified_purchase: boolean;
}

export interface StorefrontNewsItem {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  productId?: number;
}

export type SupportCategory = 'order_delivery' | 'product_question' | 'payment' | 'account_help' | 'other';

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  order_delivery: 'Order or delivery',
  product_question: 'Product question',
  payment: 'Payment',
  account_help: 'Account help',
  other: 'Other',
};

export interface SupportTicket {
  id: number;
  ticket_number: string;
  category: SupportCategory;
  order_number?: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  admin_reply: string;
  created_at: string;
  updated_at: string;
  customer_name?: string;
  email?: string;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  order_count?: number;
}

export interface CartLineItem {
  product_id: number;
  sku: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  product: Product;
}

export interface CartState {
  items: CartLineItem[];
  total_quantity: number;
  total_cents: number;
  total_dzd: number;
}

export interface OrderItem {
  productId: string;
  product_id: number;
  sku: string;
  name: string;
  icon: string;
  quantity: number;
  unit_price_cents: number;
  unit_price_dzd: number;
}

export type OrderStatus =
  | 'processing'
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export interface FulfillmentDetails {
  phone: string;
  wilaya: string;
  wilaya_code?: string;
  commune: string;
  commune_code?: string;
  address: string;
  shipping_method: 'home_delivery' | 'desk_delivery';
  payment_method: 'cash_on_delivery';
  delivery_fee_cents: number | null;
  delivery_fee_note: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  message: string;
  created_at: string;
}

export interface Order {
  id: string;
  numeric_id?: number;
  order_number: string;
  idempotency_key?: string;
  customer: { name: string; email: string };
  createdAt: string;
  total: number;
  total_cents: number;
  status: string;
  raw_status?: OrderStatus;
  fulfillment?: FulfillmentDetails;
  status_history?: OrderStatusEvent[];
  served_by?: string;
  accepted_by_db?: string;
  commit_lsn?: string | null;
  replayed?: boolean;
  items: OrderItem[];
}

export interface HopTrace {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  edgeRouter?: string;
  lbNode?: string;
  webNode?: string;
  appNode?: string;
  dbNode?: string;
  dbRole?: string;
  dbRoute?: string;
  dbLsn?: string;
  writeLsn?: string;
  minLsnSent?: string;
  systemMode?: string;
  requestId?: string;
  replayed?: boolean;
}

export interface DbNodeStatus {
  node_id: string;
  ip: string;
  reachable: boolean;
  in_recovery: boolean | null;
  role: 'primary' | 'standby' | 'fenced' | 'offline';
  timeline_id: number | null;
  wal_lsn: string | null;
  receive_lsn?: string | null;
  replay_lag_bytes: number | null;
  replay_lag_ms: number | null;
  sync_mode: string | null;
  fenced: boolean;
  latency_ms: number;
}

export interface LbBackendStat {
  pool: string;
  server: string;
  status: string;
  scur: number;
  stot: number;
  check_status: string;
}

export interface LbNodeStatus {
  id: string;
  host: string;
  reachable: boolean;
  vip_active_guess: boolean;
  frontend_stot: number;
  backends: LbBackendStat[];
}

export interface ClusterTelemetry {
  app_node: string;
  mode: 'read_write' | 'degraded_read_only' | 'offline';
  primary_node: {
    id: string;
    ip: string;
    timeline_id: number | null;
    wal_lsn: string | null;
    sync_mode: string | null;
  } | null;
  standby_node: {
    id: string;
    ip: string;
    timeline_id: number | null;
    wal_lsn: string | null;
    replay_lag_bytes: number;
    replay_lag_ms: number;
  } | null;
  replication_lag_bytes: number | null;
  replication_lag_ms: number | null;
  db_nodes: DbNodeStatus[];
  lb_nodes: LbNodeStatus[];
  pools: Array<{ host: string; total: number; idle: number; waiting: number }>;
  server_time_utc: string;
}

export interface AuditReport {
  status: 'PASS' | 'FAIL';
  generated_at_utc: string;
  invariants: {
    I1_no_negative_stock: boolean;
    I2_stock_equals_ledger_sum: boolean;
    I3_order_totals_match_items: boolean;
    I4_sha256_hash_chain_intact: boolean;
  };
  ledger: {
    total_entries: number;
    chain_valid: boolean;
    broken_at_seq: number | null;
    tip_hash: string;
  };
  summary: {
    total_products: number;
    total_remaining_stock: number;
    total_units_sold: number;
    total_confirmed_orders: number;
    total_revenue_cents: number;
    total_revenue_dzd: number;
  };
  inventory: Array<{
    product_id: number;
    sku: string;
    name: string;
    category: string;
    price_cents: number;
    remaining_stock: number;
    units_sold: number;
    ledger_delta_sum: number;
    ledger_latest_balance: number;
    ledger_entries: number;
    is_archived: boolean;
    invariant_ok: boolean;
  }>;
  orders: Array<{
    order_id: number;
    order_number: string;
    customer_email: string;
    item_units: number;
    total_cents: number;
    total_dzd: number;
    computed_cents: number;
    total_invariant_ok: boolean;
    served_by: string;
    accepted_by_db: string;
    commit_lsn: string | null;
    created_at: string;
  }>;
}

export interface AdminCustomer {
  id: number;
  username: string;
  name: string;
  email: string;
  order_count: number;
  total_spent_cents: number;
  total_spent_dzd: number;
  latest_order_at: string | null;
  created_at: string;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'warning' | 'error' | 'info';
  badge?: string;
}
