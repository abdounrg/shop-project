import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT: string = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);

export const NODE_TS_FLAGS: readonly string[] = [
  '--experimental-strip-types',
  '--no-warnings=ExperimentalWarning',
];

export const BASE_URL: string = (
  process.env.SHOP_URL ?? 'http://localhost:8080'
).replace(/\/$/, '');

export const TEST_ORDER_FULFILLMENT = {
  phone: '+213555000000',
  wilaya: '16 · Alger',
  wilaya_code: '16',
  commune: 'Alger-centre',
  commune_code: '1601',
  address: 'Automated test address, Algiers',
  shipping_method: 'home_delivery',
  payment_method: 'cash_on_delivery',
  delivery_fee_cents: 50000,
  delivery_fee_note:
    'Delivery estimates are based on distance from Algiers and may be confirmed by the courier before dispatch.',
} as const;

export function assertDestructiveTestAllowed(): void {
  if (
    process.env.SHOP_ALLOW_DESTRUCTIVE_TESTS !== '1' ||
    !process.argv.includes('--confirm-destructive')
  ) {
    throw new Error(
      'This test can mutate the running stack. Set SHOP_ALLOW_DESTRUCTIVE_TESTS=1 and pass --confirm-destructive to continue.',
    );
  }

  const target = new URL(BASE_URL);
  const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
    target.hostname,
  );
  if (!isLoopback && process.env.SHOP_ALLOW_REMOTE_TEST_TARGET !== '1') {
    throw new Error(
      'Destructive tests are restricted to localhost. Set SHOP_ALLOW_REMOTE_TEST_TARGET=1 only for an explicitly approved test environment.',
    );
  }
}

export type ProbeOpType = 'read' | 'write';

export interface ProbeRecord {
  ts_ms: number;
  op_type: ProbeOpType;
  status: number;
  latency_ms: number;
  lb_node: string;
  app_node: string;
  db_node: string;
  db_route: string;
  req_id: string;
  order_number?: string | null;
}

export interface ProbeMarker {
  ts_ms: number;
  label: string;
  color: string;
}

export interface ProbeSummary {
  total: number;
  ok: number;
  errors: number;
  error_rate_pct: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
}

export interface BulkProduct {
  id: number;
  sku: string;
  name: string;
  price_cents: number;
  stock: number;
}

export interface ContinuousProbeOptions {
  concurrency?: number;
  intervalMs?: number;
  writeToken?: string | null;
  bulkProduct?: BulkProduct | null;
}

export interface AuthUserSummary {
  id: number;
  username?: string;
  email: string;
  display_name?: string;
  role?: string;
}

export interface AuthLoginResponse {
  token: string;
  user?: AuthUserSummary;
}

export interface CartItemPayload {
  product_id: number;
  sku?: string;
  quantity: number;
  unit_price_cents?: number;
  line_total_cents?: number;
}

export interface CartResponse {
  items: CartItemPayload[];
  total_quantity?: number;
  total_cents: number;
  total_dzd?: number;
}

export interface OrderSummaryPayload {
  order_number: string;
  total: number;
  total_cents: number;
  served_by: string;
  accepted_by_db: string;
  commit_lsn: string | null;
}

export interface OrderConfirmationResponse {
  order?: OrderSummaryPayload;
  replayed?: boolean;
}

export interface ProductDetailResponse {
  product: BulkProduct;
}

export interface LbBackendTelemetry {
  pool: string;
  server: string;
  status: string;
  scur: number;
  stot: number;
  check_status?: string;
}

export interface LbNodeTelemetry {
  id: string;
  host: string;
  reachable: boolean;
  vip_active_guess: boolean;
  frontend_stot: number;
  backends?: LbBackendTelemetry[];
}

export interface DbNodeTelemetry {
  node_id: string;
  ip: string;
  reachable: boolean;
  in_recovery: boolean | null;
  role: 'primary' | 'standby' | 'fenced' | 'offline' | string;
  timeline_id: number | null;
  wal_lsn: string | null;
  replay_lag_bytes: number | null;
  replay_lag_ms: number | null;
  sync_mode?: string | null;
  fenced: boolean;
}

export interface PrimaryNodeSummary {
  id: string;
  ip: string;
  timeline_id: number | null;
  wal_lsn: string | null;
  sync_mode: string | null;
}

export interface StandbyNodeSummary {
  id: string;
  ip: string;
  timeline_id: number | null;
  wal_lsn: string | null;
  replay_lag_bytes: number;
  replay_lag_ms: number;
}

export interface TelemetrySnapshot {
  app_node: string;
  mode: 'read_write' | 'degraded_read_only' | 'offline' | string;
  primary_node: PrimaryNodeSummary | null;
  standby_node: StandbyNodeSummary | null;
  replication_lag_bytes: number | null;
  replication_lag_ms: number | null;
  db_nodes?: DbNodeTelemetry[];
  lb_nodes?: LbNodeTelemetry[];
  server_time_utc?: string;
}

export interface AuditInvariants {
  I1_no_negative_stock: boolean;
  I2_stock_equals_ledger_sum: boolean;
  I3_order_totals_match_items: boolean;
  I4_sha256_hash_chain_intact: boolean;
}

export interface AuditLedgerSummary {
  total_entries: number;
  chain_valid: boolean;
  broken_at_seq: number | null;
  tip_hash: string;
}

export interface AuditGlobalSummary {
  total_products: number;
  total_remaining_stock: number;
  total_units_sold: number;
  total_confirmed_orders: number;
  total_revenue_cents: number;
  total_revenue_dzd: number;
}

export interface AuditInventoryItem {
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
}

export interface AuditOrderItem {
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
}

export interface AuditReport {
  status: 'PASS' | 'FAIL' | string;
  generated_at_utc: string;
  invariants: AuditInvariants;
  ledger: AuditLedgerSummary;
  summary: AuditGlobalSummary;
  inventory: AuditInventoryItem[];
  orders: AuditOrderItem[];
}

export interface TestScenarioResult {
  name: string;
  passed: boolean;
}

interface ExecErrorWithStderr extends Error {
  stderr?: Buffer | string;
}

export function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function isDirectRun(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry).toLowerCase() === fileURLToPath(metaUrl).toLowerCase();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function docker(args: readonly string[], allowFail = false): string {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err: unknown) {
    if (allowFail) return '';
    const execErr = err as ExecErrorWithStderr;
    const stderr = execErr?.stderr
      ? String(execErr.stderr).trim()
      : formatError(err);
    throw new Error(`docker ${args.join(' ')} failed: ${stderr}`);
  }
}

export function ensureEvidenceDir(customDir?: string): string {
  if (customDir) {
    fs.mkdirSync(customDir, { recursive: true });
    return customDir;
  }
  const stamp =
    new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19) + 'Z';
  const dir = path.join(REPO_ROOT, 'docs', 'evidence', stamp);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 10) / 10;
}

export async function loginUser(
  userOrEmail: string,
  password = 'Player123!',
): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (process.env.LOAD_TEST_BYPASS_TOKEN) {
    headers['X-Load-Test-Bypass'] = process.env.LOAD_TEST_BYPASS_TOKEN;
  }
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: userOrEmail, password }),
  });
  if (!res.ok) {
    throw new Error(`Login failed for ${userOrEmail}: HTTP ${res.status}`);
  }
  const data = (await res.json()) as AuthLoginResponse;
  return data.token;
}

export async function singleReadProbe(tOrigin: number): Promise<ProbeRecord> {
  const tsMs = Math.round(performance.now() - tOrigin);
  const t0 = performance.now();
  try {
    const res = await fetch(`${BASE_URL}/api/products`, {
      signal: AbortSignal.timeout(6500),
    });
    await res.arrayBuffer();
    const latencyMs = Math.round((performance.now() - t0) * 10) / 10;
    return {
      ts_ms: tsMs,
      op_type: 'read',
      status: res.status,
      latency_ms: latencyMs,
      lb_node: res.headers.get('x-lb-node') ?? '',
      app_node:
        res.headers.get('x-app-node') ??
        res.headers.get('x-app-instance') ??
        '',
      db_node: res.headers.get('x-db-ip') ?? res.headers.get('x-db-node') ?? '',
      db_route: res.headers.get('x-db-route') ?? '',
      req_id: res.headers.get('x-request-id') ?? '',
    };
  } catch {
    return {
      ts_ms: tsMs,
      op_type: 'read',
      status: 0,
      latency_ms: Math.round((performance.now() - t0) * 10) / 10,
      lb_node: '',
      app_node: '',
      db_node: '',
      db_route: 'network_error',
      req_id: '',
    };
  }
}

export async function singleWriteOrderProbe(
  tOrigin: number,
  token: string,
  bulkProductId: number,
  bulkUnitPriceCents: number,
): Promise<ProbeRecord> {
  const tsMs = Math.round(performance.now() - tOrigin);
  const t0 = performance.now();
  try {
    // Stage 1 unit in cart
    const cartRes = await fetch(`${BASE_URL}/api/cart/${bulkProductId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ quantity: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    if (!cartRes.ok) {
      await cartRes.arrayBuffer();
      return {
        ts_ms: tsMs,
        op_type: 'write',
        status: cartRes.status,
        latency_ms: Math.round((performance.now() - t0) * 10) / 10,
        lb_node: cartRes.headers.get('x-lb-node') ?? '',
        app_node:
          cartRes.headers.get('x-app-node') ??
          cartRes.headers.get('x-app-instance') ??
          '',
        db_node: cartRes.headers.get('x-db-ip') ?? '',
        db_route: cartRes.headers.get('x-db-route') ?? 'degraded',
        req_id: cartRes.headers.get('x-request-id') ?? '',
        order_number: null,
      };
    }

    const cart = (await cartRes.json()) as CartResponse;
    const ikey = crypto.randomUUID();
    const ordRes = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': ikey,
      },
      body: JSON.stringify({
        expected_items: cart.items.map((i) => ({
          product_id: i.product_id,
          quantity: i.quantity,
        })),
        expected_total_cents: cart.total_cents ?? bulkUnitPriceCents,
        fulfillment: TEST_ORDER_FULFILLMENT,
      }),
      signal: AbortSignal.timeout(6000),
    });
    let orderNumber: string | null = null;
    if (ordRes.status === 201 || ordRes.status === 200) {
      const body = (await ordRes.json()) as OrderConfirmationResponse;
      orderNumber = body.order?.order_number ?? null;
    } else {
      await ordRes.arrayBuffer();
    }

    return {
      ts_ms: tsMs,
      op_type: 'write',
      status: ordRes.status,
      latency_ms: Math.round((performance.now() - t0) * 10) / 10,
      lb_node: ordRes.headers.get('x-lb-node') ?? '',
      app_node:
        ordRes.headers.get('x-app-node') ??
        ordRes.headers.get('x-app-instance') ??
        '',
      db_node: ordRes.headers.get('x-db-ip') ?? '',
      db_route: ordRes.headers.get('x-db-route') ?? '',
      req_id: ordRes.headers.get('x-request-id') ?? '',
      order_number: orderNumber,
    };
  } catch {
    return {
      ts_ms: tsMs,
      op_type: 'write',
      status: 0,
      latency_ms: Math.round((performance.now() - t0) * 10) / 10,
      lb_node: '',
      app_node: '',
      db_node: '',
      db_route: 'network_error',
      req_id: '',
      order_number: null,
    };
  }
}

export class ContinuousProbe {
  readonly concurrency: number;
  readonly intervalMs: number;
  readonly writeToken: string | null;
  readonly bulkProduct: BulkProduct | null;
  tOrigin: number;
  records: ProbeRecord[];
  markers: ProbeMarker[];
  running: boolean;
  workers: Array<Promise<void>>;

  constructor({
    concurrency = 4,
    intervalMs = 120,
    writeToken = null,
    bulkProduct = null,
  }: ContinuousProbeOptions = {}) {
    this.concurrency = concurrency;
    this.intervalMs = intervalMs;
    this.writeToken = writeToken;
    this.bulkProduct = bulkProduct;
    this.tOrigin = performance.now();
    this.records = [];
    this.markers = [];
    this.running = false;
    this.workers = [];
  }

  mark(label: string, color = '#f348a1'): number {
    const ts_ms = Math.round(performance.now() - this.tOrigin);
    this.markers.push({ ts_ms, label, color });
    return ts_ms;
  }

  start(): void {
    this.running = true;
    this.tOrigin = performance.now();
    const writeToken = this.writeToken;
    const bulkProduct = this.bulkProduct;

    for (let w = 0; w < this.concurrency; w++) {
      const isWriter = w === 0 && writeToken !== null && bulkProduct !== null;
      this.workers.push(
        (async () => {
          while (this.running) {
            const rec =
              isWriter && writeToken !== null && bulkProduct !== null
                ? await singleWriteOrderProbe(
                    this.tOrigin,
                    writeToken,
                    bulkProduct.id,
                    bulkProduct.price_cents,
                  )
                : await singleReadProbe(this.tOrigin);
            this.records.push(rec);
            await sleep(this.intervalMs);
          }
        })(),
      );
    }
  }

  async stop(): Promise<ProbeRecord[]> {
    this.running = false;
    await Promise.allSettled(this.workers);
    this.records.sort((a, b) => a.ts_ms - b.ts_ms);
    return this.records;
  }

  writeCsv(filePath: string): void {
    const header =
      'ts_ms,op_type,status,latency_ms,lb_node,app_node,db_node,db_route,req_id';
    const rows = this.records.map((r) =>
      [
        r.ts_ms,
        r.op_type,
        r.status,
        r.latency_ms,
        r.lb_node,
        r.app_node,
        r.db_node,
        r.db_route,
        r.req_id,
      ].join(','),
    );
    fs.writeFileSync(filePath, [header, ...rows].join('\n') + '\n', 'utf-8');
  }

  summarize(opFilter: ProbeOpType | null = null): ProbeSummary {
    const list = opFilter
      ? this.records.filter((r) => r.op_type === opFilter)
      : this.records;
    const ok = list.filter((r) => r.status >= 200 && r.status < 300);
    const errs = list.filter((r) => r.status < 200 || r.status >= 300);
    const lats = list.map((r) => r.latency_ms);
    return {
      total: list.length,
      ok: ok.length,
      errors: errs.length,
      error_rate_pct: list.length
        ? Math.round((errs.length / list.length) * 10000) / 100
        : 0,
      p50_ms: percentile(lats, 50),
      p95_ms: percentile(lats, 95),
      p99_ms: percentile(lats, 99),
    };
  }
}
