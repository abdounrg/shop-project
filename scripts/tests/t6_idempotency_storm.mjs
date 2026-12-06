#!/usr/bin/env node
/**
 * t6_idempotency_storm.mjs — PDF §4 Duplicate Order Submission Prevention
 *   1. Fires 25 concurrent identical POST /api/orders requests carrying the
 *      exact same UUID `Idempotency-Key`
 *   2. Asserts:
 *        - Exact 1 × HTTP 201 Created
 *        - Exact 24 × HTTP 200 OK with header `Idempotent-Replayed: true`
 *        - Exactly 1 order row created; stock decremented strictly once!
 *   3. Reuses the same `Idempotency-Key` with a mutated payload -> asserts
 *      HTTP 422 Unprocessable Content (`urn:shop:idempotency-payload-mismatch`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BASE_URL,
  ensureEvidenceDir,
  loginUser,
} from './lib/probe.mjs';

export async function runT6(evidenceDir = ensureEvidenceDir()) {
  console.log('\n================================================================================');
  console.log(' TEST T6 — 25-REQUEST CONCURRENT IDEMPOTENCY STORM & 422 PAYLOAD GUARD');
  console.log('================================================================================');

  const token = await loginUser('user50@pixeljinx.com');
  const beforeProdRes = await fetch(`${BASE_URL}/api/products/BULK-500`, {
    headers: { 'X-Min-LSN': 'FF/FFFFFFFF' },
  });
  const bulkBefore = (await beforeProdRes.json()).product;

  // Clear user50 cart and stage exact 2 units of BULK-500
  const curCart = await (
    await fetch(`${BASE_URL}/api/cart`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  for (const item of curCart.items ?? []) {
    await fetch(`${BASE_URL}/api/cart/${item.product_id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  const stageRes = await fetch(`${BASE_URL}/api/cart/${bulkBefore.id}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ quantity: 2 }),
  });
  if (!stageRes.ok) {
    throw new Error(`Cart stage failed: HTTP ${stageRes.status}`);
  }

  const sharedKey = crypto.randomUUID();
  const payload = {
    expected_items: [{ product_id: bulkBefore.id, quantity: 2 }],
    expected_total_cents: bulkBefore.price_cents * 2,
  };

  console.log(`[T6.1] Firing 25 concurrent identical POST /api/orders with Idempotency-Key=${sharedKey}...`);
  let release;
  const barrier = new Promise((r) => {
    release = r;
  });

  const storm = Array.from({ length: 25 }, async () => {
    await barrier;
    const res = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': sharedKey,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    return {
      status: res.status,
      replayedHeader: res.headers.get('idempotent-replayed') === 'true',
      orderNumber: body.order?.order_number ?? null,
    };
  });

  release();
  const results = await Promise.all(storm);

  const count201 = results.filter((r) => r.status === 201 && !r.replayedHeader).length;
  const count200Replayed = results.filter(
    (r) => r.status === 200 && r.replayedHeader,
  ).length;
  const uniqueOrderNumbers = new Set(results.map((r) => r.orderNumber).filter(Boolean));

  const afterProdRes = await fetch(`${BASE_URL}/api/products/BULK-500`, {
    headers: { 'X-Min-LSN': 'FF/FFFFFFFF' },
  });
  const bulkAfter = (await afterProdRes.json()).product;
  const stockDelta = bulkBefore.stock - bulkAfter.stock;

  // Test mutated payload reuse -> must reject with HTTP 422
  console.log('[T6.2] Verifying HTTP 422 rejection when reusing Idempotency-Key with mutated payload...');
  const mismatchRes = await fetch(`${BASE_URL}/api/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': sharedKey,
    },
    body: JSON.stringify({
      expected_items: [{ product_id: bulkBefore.id, quantity: 9 }],
      expected_total_cents: bulkBefore.price_cents * 9,
    }),
  });

  const passed =
    count201 === 1 &&
    count200Replayed === 24 &&
    uniqueOrderNumbers.size === 1 &&
    stockDelta === 2 &&
    mismatchRes.status === 422;

  const md = [
    `# T6 — 25-Request Concurrent Idempotency Storm & Payload Mismatch Guard`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **Shared \`Idempotency-Key\`:** \`${sharedKey}\``,
    `- **HTTP 201 Created:** **\`${count201}\`** (expected \`1\`)`,
    `- **HTTP 200 OK (\`Idempotent-Replayed: true\`):** **\`${count200Replayed}\`** (expected \`24\`)`,
    `- **Unique Order Numbers Returned Across 25 Responses:** **\`${uniqueOrderNumbers.size}\`** (\`${[...uniqueOrderNumbers][0]}\`)`,
    `- **Stock Decremented Once (\`qty = 2\`):** \`${bulkBefore.stock} -> ${bulkAfter.stock}\` (delta = \`${stockDelta}\`)`,
    `- **Mutated Payload Reuse Guard:** **\`HTTP ${mismatchRes.status}\`** (expected \`422 Unprocessable Content\`)`,
  ].join('\n');

  fs.writeFileSync(path.join(evidenceDir, 't6_idempotency_storm.md'), md + '\n', 'utf-8');
  console.log(md);
  if (!passed) throw new Error('T6 failed idempotency storm assertions');
  return { name: 'T6 Idempotency Storm', passed };
}

if (process.argv[1]?.endsWith('t6_idempotency_storm.mjs')) {
  runT6().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
