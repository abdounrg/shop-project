import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const BASE_URL = (process.env.SHOP_URL ?? 'http://localhost:8080').replace(
  /\/$/,
  '',
);

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function docker(args, allowFail = false) {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    if (allowFail) return '';
    const stderr = err.stderr ? String(err.stderr).trim() : err.message;
    throw new Error(`docker ${args.join(' ')} failed: ${stderr}`);
  }
}

export function ensureEvidenceDir(customDir) {
  if (customDir) {
    fs.mkdirSync(customDir, { recursive: true });
    return customDir;
  }
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .slice(0, 19) + 'Z';
  const dir = path.resolve('docs', 'evidence', stamp);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 10) / 10;
}

export async function loginUser(userOrEmail, password = 'Player123!') {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Load-Test-Bypass': 'pixel-jinx-bench',
    },
    body: JSON.stringify({ email: userOrEmail, password }),
  });
  if (!res.ok) {
    throw new Error(`Login failed for ${userOrEmail}: HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.token;
}

export async function singleReadProbe(tOrigin) {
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

export async function singleWriteOrderProbe(tOrigin, token, bulkProductId, bulkUnitPriceCents) {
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
        app_node: cartRes.headers.get('x-app-node') ?? cartRes.headers.get('x-app-instance') ?? '',
        db_node: cartRes.headers.get('x-db-ip') ?? '',
        db_route: cartRes.headers.get('x-db-route') ?? 'degraded',
        req_id: cartRes.headers.get('x-request-id') ?? '',
        order_number: null,
      };
    }

    const cart = await cartRes.json();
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
        expected_total_cents:
          cart.total_cents ?? bulkUnitPriceCents,
      }),
      signal: AbortSignal.timeout(6000),
    });
    let orderNumber = null;
    if (ordRes.status === 201 || ordRes.status === 200) {
      const body = await ordRes.json();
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
  constructor({ concurrency = 4, intervalMs = 120, writeToken = null, bulkProduct = null } = {}) {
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

  mark(label, color = '#f348a1') {
    const ts_ms = Math.round(performance.now() - this.tOrigin);
    this.markers.push({ ts_ms, label, color });
    return ts_ms;
  }

  start() {
    this.running = true;
    this.tOrigin = performance.now();
    for (let w = 0; w < this.concurrency; w++) {
      const isWriter = Boolean(this.writeToken && this.bulkProduct && w === 0);
      this.workers.push(
        (async () => {
          while (this.running) {
            const rec = isWriter
              ? await singleWriteOrderProbe(
                  this.tOrigin,
                  this.writeToken,
                  this.bulkProduct.id,
                  this.bulkProduct.price_cents,
                )
              : await singleReadProbe(this.tOrigin);
            this.records.push(rec);
            await sleep(this.intervalMs);
          }
        })(),
      );
    }
  }

  async stop() {
    this.running = false;
    await Promise.allSettled(this.workers);
    this.records.sort((a, b) => a.ts_ms - b.ts_ms);
    return this.records;
  }

  writeCsv(filePath) {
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

  summarize(opFilter = null) {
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
