#!/usr/bin/env node
/**
 * t5_stock_race.ts — PDF §4 Negative-Stock Prevention Under 50-Buyer Contention
 *   Synchronizes 50 concurrent buyers (user01..user50) on an exact barrier racing
 *   for SKU `RACE-10` (stock = 10).
 *   Asserts:
 *     - Exact 10 × HTTP 201 Created
 *     - Exact 40 × HTTP 409 Conflict (urn:shop:out-of-stock)
 *     - Final stock = 0 (never negative)
 *     - 0 PostgreSQL deadlocks in container logs
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  BASE_URL,
  docker,
  ensureEvidenceDir,
  isDirectRun,
  loginUser,
  type CartResponse,
  type ProductDetailResponse,
  TEST_ORDER_FULFILLMENT,
  type TestScenarioResult,
} from './lib/probe.ts';

interface StagedBuyer {
  email: string;
  token: string;
  ikey: string;
}

interface RaceOutcome {
  email: string;
  status: number;
  latency_ms: number;
  app_node: string;
}

export interface T5ScenarioResult extends TestScenarioResult {
  created201: number;
  conflict409: number;
  finalStock: number;
}

export async function runT5(
  evidenceDir: string = ensureEvidenceDir(),
): Promise<T5ScenarioResult> {
  if (!process.env.LOAD_TEST_BYPASS_TOKEN) {
    throw new Error(
      'T5 needs LOAD_TEST_BYPASS_TOKEN to authenticate 50 test buyers under the login rate limit.',
    );
  }

  console.log('\n================================================================================');
  console.log(' TEST T5 — 50-BUYER BARRIER STOCK RACE ON SKU RACE-10 (STOCK = 10)');
  console.log('================================================================================');

  const adminToken = await loginUser('admin@pixeljinx.com', 'JinxAdmin123!');
  const prodRes = await fetch(`${BASE_URL}/api/products/RACE-10`);
  const raceProd = ((await prodRes.json()) as ProductDetailResponse).product;

  // Ensure RACE-10 starts at exact stock = 10 via ledger-backed admin endpoint if previously run
  if (raceProd.stock !== 10) {
    const delta = 10 - raceProd.stock;
    await fetch(`${BASE_URL}/api/admin/products/${raceProd.id}/stock`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ delta }),
    });
  }

  console.log(
    '[T5.1] Authenticating 50 buyers (user01..user50) & staging 1 × RACE-10 in each cart...',
  );
  const buyers: StagedBuyer[] = await Promise.all(
    Array.from({ length: 50 }, async (_, i): Promise<StagedBuyer> => {
      const tag = String(i + 1).padStart(2, '0');
      const email = `user${tag}@pixeljinx.com`;
      const token = await loginUser(email);

      // Clear any leftover items first, then stage exact 1 × RACE-10
      const curCartRes = await fetch(`${BASE_URL}/api/cart`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const curCart = (await curCartRes.json()) as CartResponse;
      for (const item of curCart.items ?? []) {
        await fetch(`${BASE_URL}/api/cart/${item.product_id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      }

      const stageRes = await fetch(`${BASE_URL}/api/cart/${raceProd.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ quantity: 1 }),
      });
      if (!stageRes.ok) {
        throw new Error(
          `Failed staging cart for ${email}: HTTP ${stageRes.status}`,
        );
      }
      return {
        email,
        token,
        ikey: crypto.randomUUID(),
      };
    }),
  );

  // Synchronized barrier release!
  console.log('[T5.2] Releasing all 50 concurrent checkout requests on barrier...');
  let releaseBarrier: () => void = () => undefined;
  const barrier = new Promise<void>((resolve) => {
    releaseBarrier = resolve;
  });

  const tasks = buyers.map(async (b): Promise<RaceOutcome> => {
    await barrier;
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${b.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': b.ikey,
      },
      body: JSON.stringify({
        expected_items: [{ product_id: raceProd.id, quantity: 1 }],
        expected_total_cents: raceProd.price_cents,
        fulfillment: TEST_ORDER_FULFILLMENT,
      }),
    });
    await res.arrayBuffer();
    return {
      email: b.email,
      status: res.status,
      latency_ms: Math.round((performance.now() - t0) * 10) / 10,
      app_node: res.headers.get('x-app-node') ?? '',
    };
  });

  releaseBarrier();
  const outcomes = await Promise.all(tasks);

  const created201 = outcomes.filter((o) => o.status === 201).length;
  const conflict409 = outcomes.filter((o) => o.status === 409).length;
  const otherStatuses = outcomes.filter(
    (o) => o.status !== 201 && o.status !== 409,
  );

  // Verify final stock == 0 and 0 deadlocks in Postgres logs
  const afterRes = await fetch(`${BASE_URL}/api/products/RACE-10`, {
    headers: { 'X-Min-LSN': 'FF/FFFFFFFF' }, // force read from Primary for instant authoritative check
  });
  const finalStock = ((await afterRes.json()) as ProductDetailResponse).product
    .stock;

  const pg1Logs = docker(['logs', '--tail', '250', 'pg-1'], true);
  const pg2Logs = docker(['logs', '--tail', '250', 'pg-2'], true);
  const deadlockDetected =
    /deadlock detected/i.test(pg1Logs) || /deadlock detected/i.test(pg2Logs);

  const passed =
    created201 === 10 &&
    conflict409 === 40 &&
    otherStatuses.length === 0 &&
    finalStock === 0 &&
    !deadlockDetected;

  const md = [
    `# T5 — 50-Client Synchronized Stock Contention Race (\`RACE-10\`)`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **Initial Stock:** \`10\``,
    `- **Concurrent Buyers Released on Barrier:** \`50\``,
    `- **HTTP 201 Created (Winners):** **\`${created201}\`** (expected \`10\`)`,
    `- **HTTP 409 Conflict (Out-of-Stock Rejected):** **\`${conflict409}\`** (expected \`40\`)`,
    `- **Unexpected Status Codes:** \`${otherStatuses.length}\``,
    `- **Final Authoritative Stock:** **\`${finalStock}\`** (expected \`0\`, never \`< 0\`)`,
    `- **PostgreSQL Deadlocks Detected:** **\`${deadlockDetected ? 1 : 0}\`** (Global-order \`ORDER BY id FOR UPDATE\`)`,
  ].join('\n');

  fs.writeFileSync(path.join(evidenceDir, 't5_stock_race.md'), md + '\n', 'utf-8');
  console.log(md);
  if (!passed) throw new Error('T5 failed stock race assertions');
  return {
    name: 'T5 50-Buyer Stock Race',
    passed,
    created201,
    conflict409,
    finalStock,
  };
}

if (isDirectRun(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t5_stock_race.ts --confirm-destructive',
    );
    process.exit(0);
  }
  assertDestructiveTestAllowed();
  runT5().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
