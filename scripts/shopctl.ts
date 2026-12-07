#!/usr/bin/env node
/**
 * shopctl.ts — Pixel Jinx Distributed Platform Interoperability & Admin CLI
 *
 * Commands:
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit [--export csv|json|md] [--out <filepath>]
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts order --user user01 --sku BULK-500 --qty 1 [--key <uuid>]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditReport,
  AuthLoginResponse,
  AuthUserSummary,
  CartResponse,
  OrderConfirmationResponse,
  TelemetrySnapshot,
} from './tests/lib/probe.ts';

export type CliFlags = Record<string, string | undefined>;

export interface ParsedCliArgs {
  cmd: string;
  flags: CliFlags;
}

interface LoginSession {
  token: string;
  user?: AuthUserSummary;
  res: Response;
}

const BASE_URL = (process.env.SHOP_URL ?? 'http://localhost:8080').replace(
  /\/$/,
  '',
);
const productionMode = process.env.APP_ENV === 'production';
const ADMIN_EMAIL =
  process.env.SHOP_ADMIN_EMAIL ??
  (productionMode ? '' : 'admin@pixeljinx.com');
const ADMIN_PASS =
  process.env.SHOP_ADMIN_PASS ?? (productionMode ? '' : 'JinxAdmin123!');
const DEFAULT_USER_PASS =
  process.env.SHOP_USER_PASS ?? (productionMode ? '' : 'Player123!');

function parseArgs(argv: readonly string[]): ParsedCliArgs {
  const [cmd = 'status', ...rest] = argv;
  const flags: CliFlags = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = 'true';
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return { cmd, flags };
}

function pad(str: string | number | boolean | null | undefined, len: number): string {
  const s = String(str ?? '');
  return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

function printHopHeaders(label: string, res: Response): void {
  console.log(`\n  [${label}] HTTP ${res.status}`);
  const keys = [
    'x-request-id',
    'x-edge-router',
    'x-lb-node',
    'x-app-node',
    'x-app-instance',
    'x-db-node',
    'x-db-role',
    'x-db-route',
    'x-db-lsn',
    'x-write-lsn',
    'x-system-mode',
    'x-response-time-ms',
    'idempotent-replayed',
  ];
  for (const k of keys) {
    const val = res.headers.get(k);
    if (val) console.log(`    ${pad(k, 22)} : ${val}`);
  }
}

async function cmdStatus(): Promise<void> {
  const res = await fetch(`${BASE_URL}/api/system/telemetry`, {
    headers: { Accept: 'application/json' },
  });
  const snap = (await res.json()) as TelemetrySnapshot;

  console.log('================================================================================');
  console.log(' PIXEL JINX DISTRIBUTED CLUSTER TOPOLOGY STATUS');
  console.log('================================================================================');
  console.log(` Endpoint        : ${BASE_URL}`);
  console.log(` Edge Gateway    : ${res.headers.get('x-edge-router') ?? 'direct'}`);
  console.log(` VRRP LB Node    : ${res.headers.get('x-lb-node') ?? 'n/a'}`);
  console.log(` Answering App   : ${snap.app_node}`);
  console.log(` Cluster Mode    : ${snap.mode.toUpperCase()}`);
  console.log(
    ` Replication Lag : ${snap.replication_lag_bytes ?? 'n/a'} bytes (${snap.replication_lag_ms ?? 'n/a'} ms)`,
  );
  console.log('--------------------------------------------------------------------------------');
  console.log(' ZONE 1 & 2 — HAPROXY + KEEPALIVED VRRP LOAD BALANCERS');
  console.log('--------------------------------------------------------------------------------');
  for (const lb of snap.lb_nodes ?? []) {
    const role = !lb.reachable
      ? 'OFFLINE'
      : lb.vip_active_guess
        ? 'VRRP MASTER (VIP 10.10.10.100)'
        : 'VRRP BACKUP';
    console.log(
      `  ${pad(lb.id, 8)} | ${pad(lb.host, 14)} | ${pad(role, 32)} | total_reqs=${lb.frontend_stot}`,
    );
    for (const b of lb.backends ?? []) {
      console.log(
        `    -> ${pad(b.pool, 10)} / ${pad(b.server, 8)} | status=${pad(b.status, 10)} | active=${pad(b.scur, 4)} | stot=${b.stot}`,
      );
    }
  }
  console.log('--------------------------------------------------------------------------------');
  console.log(' ZONE 3 — REPLICATED POSTGRESQL 16 DATA FABRIC (data_net 10.10.30.0/24)');
  console.log('--------------------------------------------------------------------------------');
  console.log(
    `  ${pad('NODE', 7)} | ${pad('IP', 13)} | ${pad('ROLE', 14)} | ${pad('TL', 4)} | ${pad('WAL LSN', 14)} | ${pad('LAG (B)', 8)} | FENCED`,
  );
  for (const db of snap.db_nodes ?? []) {
    console.log(
      `  ${pad(db.node_id, 7)} | ${pad(db.ip, 13)} | ${pad(String(db.role).toUpperCase(), 14)} | ${pad(db.timeline_id ?? '-', 4)} | ${pad(db.wal_lsn ?? '-', 14)} | ${pad(db.replay_lag_bytes ?? '-', 8)} | ${db.fenced}`,
    );
  }
  console.log('================================================================================');
}

async function login(userOrEmail: string, password: string): Promise<LoginSession> {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: userOrEmail, password }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Login failed (${res.status}): ${body}`);
  }
  const data = (await res.json()) as AuthLoginResponse;
  return { token: data.token, user: data.user, res };
}

async function cmdAudit(flags: CliFlags): Promise<void> {
  if (!ADMIN_EMAIL || !ADMIN_PASS) {
    throw new Error(
      'Production CLI use requires SHOP_ADMIN_EMAIL and SHOP_ADMIN_PASS.',
    );
  }
  const { token } = await login(ADMIN_EMAIL, ADMIN_PASS);
  const exportFmt = (flags.export ?? '').toLowerCase();

  if (exportFmt === 'csv') {
    const csvRes = await fetch(`${BASE_URL}/api/admin/audit?format=csv`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const csvText = await csvRes.text();
    const outPath = flags.out ?? path.resolve(`audit-report-${Date.now()}.csv`);
    fs.writeFileSync(outPath, csvText, 'utf-8');
    console.log(`[shopctl] Exported CSV reconciliation audit -> ${outPath}`);
    return;
  }

  const res = await fetch(`${BASE_URL}/api/admin/audit?format=json`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Audit endpoint returned ${res.status}: ${await res.text()}`);
  }
  const rep = (await res.json()) as AuditReport;

  if (exportFmt === 'json') {
    const outPath = flags.out ?? path.resolve(`audit-report-${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify(rep, null, 2), 'utf-8');
    console.log(`[shopctl] Exported JSON reconciliation audit -> ${outPath}`);
    return;
  }

  const mdLines = [
    `# Pixel Jinx Cryptographic & Inventory Reconciliation Audit`,
    `- **Global Invariant Verdict:** \`${rep.status}\``,
    `- **Generated (UTC):** \`${rep.generated_at_utc}\``,
    `- **SHA-256 Ledger Chain Valid:** \`${rep.ledger.chain_valid}\` (${rep.ledger.total_entries} entries, tip \`${rep.ledger.tip_hash.slice(0, 24)}...\`)`,
    `- **Confirmed Orders:** \`${rep.summary.total_confirmed_orders}\` | **Units Sold:** \`${rep.summary.total_units_sold}\` | **Remaining Stock:** \`${rep.summary.total_remaining_stock}\``,
    ``,
    `## Per-SKU Remaining Stock vs Ledger Sum`,
    `| SKU | Name | Remaining Stock | Sold | Ledger Sum | Invariant |`,
    `|---|---|---:|---:|---:|:---:|`,
    ...rep.inventory.map(
      (i) =>
        `| \`${i.sku}\` | ${i.name} | ${i.remaining_stock} | ${i.units_sold} | ${i.ledger_delta_sum} | **${i.invariant_ok ? 'PASS' : 'FAIL'}** |`,
    ),
    ``,
    `## Placed Orders & Distributed Provenance`,
    `| Order # | Customer | Units | Total (DZD) | Served By | DB Primary | Commit WAL LSN |`,
    `|---|---|---:|---:|---|---|---|`,
    ...rep.orders.map(
      (o) =>
        `| \`${o.order_number}\` | ${o.customer_email} | ${o.item_units} | ${o.total_dzd} DZD | \`${o.served_by}\` | \`${o.accepted_by_db}\` | \`${o.commit_lsn ?? '-'}\` |`,
    ),
  ];

  if (exportFmt === 'md') {
    const outPath = flags.out ?? path.resolve(`audit-report-${Date.now()}.md`);
    fs.writeFileSync(outPath, mdLines.join('\n') + '\n', 'utf-8');
    console.log(`[shopctl] Exported Markdown reconciliation audit -> ${outPath}`);
    return;
  }

  console.log('================================================================================');
  console.log(` CRYPTOGRAPHIC LEDGER & INVENTORY AUDIT — GLOBAL VERDICT: [${rep.status}]`);
  console.log('================================================================================');
  console.log(`  I1 No Negative Stock        : ${rep.invariants.I1_no_negative_stock ? 'PASS' : 'FAIL'}`);
  console.log(`  I2 Stock == Sum(Ledger)     : ${rep.invariants.I2_stock_equals_ledger_sum ? 'PASS' : 'FAIL'}`);
  console.log(`  I3 Order Totals == Items    : ${rep.invariants.I3_order_totals_match_items ? 'PASS' : 'FAIL'}`);
  console.log(`  I4 SHA-256 Chain Intact     : ${rep.invariants.I4_sha256_hash_chain_intact ? 'PASS' : 'FAIL'}`);
  console.log(`  Ledger Entries / Tip SHA256 : ${rep.ledger.total_entries} / ${rep.ledger.tip_hash.slice(0, 28)}...`);
  console.log('--------------------------------------------------------------------------------');
  console.log(`  ${pad('SKU', 18)} | ${pad('STOCK', 6)} | ${pad('SOLD', 6)} | ${pad('LEDGER', 7)} | STATUS`);
  for (const item of rep.inventory) {
    console.log(
      `  ${pad(item.sku, 18)} | ${pad(item.remaining_stock, 6)} | ${pad(item.units_sold, 6)} | ${pad(item.ledger_delta_sum, 7)} | ${item.invariant_ok ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log('--------------------------------------------------------------------------------');
  console.log(`  Confirmed Orders (${rep.orders.length}) | Revenue: ${rep.summary.total_revenue_dzd} DZD`);
  for (const ord of rep.orders.slice(0, 15)) {
    console.log(
      `    ${pad(ord.order_number, 20)} | ${pad(ord.customer_email, 22)} | ${pad(ord.total_dzd + ' DZD', 11)} | ${ord.served_by} -> ${ord.accepted_by_db} (LSN ${ord.commit_lsn ?? '-'})`,
    );
  }
  console.log('================================================================================');
}

async function cmdOrder(flags: CliFlags): Promise<void> {
  const user = flags.user ?? 'user01';
  const pass = flags.password ?? DEFAULT_USER_PASS;
  const sku = flags.sku ?? 'BULK-500';
  const qty = Number(flags.qty ?? 1);
  const ikey = flags.key ?? crypto.randomUUID();

  console.log(
    `[shopctl] Placing idempotent CLI order: user=${user} sku=${sku} qty=${qty} Idempotency-Key=${ikey}`,
  );

  const { token, res: loginRes } = await login(user, pass);
  printHopHeaders('1. POST /api/auth/login', loginRes);

  // Stage exact cart quantity idempotently
  const cartRes = await fetch(`${BASE_URL}/api/cart/${encodeURIComponent(sku)}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ quantity: qty }),
  });
  printHopHeaders(`2. PUT /api/cart/${sku}`, cartRes);
  if (!cartRes.ok) {
    throw new Error(`Cart stage failed: ${await cartRes.text()}`);
  }
  const cart = (await cartRes.json()) as CartResponse;
  const writeLsnAfterCart = cartRes.headers.get('x-write-lsn');

  // Causal Read-Your-Writes verification read with X-Min-LSN
  const readHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (writeLsnAfterCart) readHeaders['X-Min-LSN'] = writeLsnAfterCart;
  const verifyCartRes = await fetch(`${BASE_URL}/api/cart`, { headers: readHeaders });
  printHopHeaders('3. GET /api/cart (with X-Min-LSN causal watermark)', verifyCartRes);

  // Confirm order via Idempotency-Key
  const orderRes = await fetch(`${BASE_URL}/api/orders`, {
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
      expected_total_cents: cart.total_cents,
    }),
  });
  printHopHeaders('4. POST /api/orders', orderRes);
  const body = (await orderRes.json()) as OrderConfirmationResponse;
  if (!orderRes.ok || !body.order) {
    throw new Error(`Order failed (${orderRes.status}): ${JSON.stringify(body)}`);
  }

  console.log('\n  Order Confirmed:');
  console.log(`    Order Number   : ${body.order.order_number}`);
  console.log(`    Total          : ${body.order.total} DZD (${body.order.total_cents} centimes)`);
  console.log(`    Replayed?      : ${Boolean(body.replayed)}`);
  console.log(`    Served By App  : ${body.order.served_by}`);
  console.log(`    Primary DB IP  : ${body.order.accepted_by_db}`);
  console.log(`    Commit WAL LSN : ${body.order.commit_lsn ?? '-'}`);
}

function printUsage(): void {
  console.log('Usage:');
  console.log('  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status');
  console.log('  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit [--export csv|json|md] [--out file]');
  console.log('  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts order --user user01 --sku BULK-500 --qty 1 [--key uuid]');
}

async function main(): Promise<void> {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (
    cmd === '--help' ||
    cmd === '-h' ||
    cmd === 'help' ||
    flags.help === 'true'
  ) {
    printUsage();
    return;
  }
  if (cmd === 'status') await cmdStatus();
  else if (cmd === 'audit') await cmdAudit(flags);
  else if (cmd === 'order') await cmdOrder(flags);
  else {
    printUsage();
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[shopctl] ERROR: ${message}`);
  process.exit(1);
});
