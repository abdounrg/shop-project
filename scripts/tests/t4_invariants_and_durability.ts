#!/usr/bin/env node
/**
 * t4_invariants_and_durability.ts — PDF §5 Consistency & Durability
 *   Verifies 5 mathematical & cryptographic invariants across BOTH pg-1 and pg-2:
 *     (I1) Zero negative stock
 *     (I2) products.stock == SUM(stock_ledger.delta) == latest balance_after
 *     (I3) orders.total_cents == SUM(qty * unit_price_cents)
 *     (I4) Full SHA-256 cryptographic hash-chain integrity from GENESIS to tip
 *     (I5) Identical cross-node MD5 state fingerprint & ledger tip across Primary & Standby
 *   Plus full `docker compose down && docker compose up -d` volume durability test!
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  BASE_URL,
  docker,
  ensureEvidenceDir,
  isDirectRun,
  loginUser,
  REPO_ROOT,
  sleep,
  type AuditReport,
  type TelemetrySnapshot,
  type TestScenarioResult,
} from './lib/probe.ts';

export interface NodeStateFingerprint {
  negCount: number;
  stockMd5: string;
  ordersMd5: string;
  tipHash: string;
  orderCount: number;
}

const DB_NAME = process.env.POSTGRES_DB ?? 'shop';

function queryNodeFingerprint(container: string): NodeStateFingerprint {
  const sql = `
    SELECT
      (SELECT COUNT(*) FROM products WHERE stock < 0) || '|' ||
      (SELECT md5(COALESCE(string_agg(id || ':' || stock, ',' ORDER BY id), 'empty')) FROM products) || '|' ||
      (SELECT md5(COALESCE(string_agg(order_number || ':' || total_cents, ',' ORDER BY id), 'empty')) FROM orders WHERE status = 'confirmed') || '|' ||
      COALESCE((SELECT entry_hash FROM stock_ledger ORDER BY seq DESC LIMIT 1), 'GENESIS') || '|' ||
      (SELECT COUNT(*) FROM orders WHERE status = 'confirmed');
  `;
  const raw = docker([
    'exec',
    '-u',
    'postgres',
    container,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    sql,
  ]);
  const [
    negCount = '0',
    stockMd5 = '',
    ordersMd5 = '',
    tipHash = 'GENESIS',
    orderCount = '0',
  ] = raw.split('|');
  return {
    negCount: Number(negCount),
    stockMd5,
    ordersMd5,
    tipHash,
    orderCount: Number(orderCount),
  };
}

export async function runT4(
  evidenceDir: string = ensureEvidenceDir(),
): Promise<TestScenarioResult> {
  console.log('\n================================================================================');
  console.log(' TEST T4 — CRYPTOGRAPHIC INVARIANTS (I1..I5) & VOLUME DURABILITY');
  console.log('================================================================================');

  // Allow async WAL stream 1s to settle at tip
  await sleep(1000);

  const adminToken = await loginUser('admin@pixeljinx.com', 'JinxAdmin123!');
  const auditRes = await fetch(`${BASE_URL}/api/admin/audit?format=json`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (!auditRes.ok) {
    throw new Error(`Audit failed: HTTP ${auditRes.status}`);
  }
  const auditBefore = (await auditRes.json()) as AuditReport;

  const pg1Before = queryNodeFingerprint('pg-1');
  const pg2Before = queryNodeFingerprint('pg-2');

  const crossNodeMatchBefore =
    pg1Before.stockMd5 === pg2Before.stockMd5 &&
    pg1Before.ordersMd5 === pg2Before.ordersMd5 &&
    pg1Before.tipHash === pg2Before.tipHash;

  console.log(
    `[T4.1] Pre-restart audit=${auditBefore.status} | cross-node match=${crossNodeMatchBefore} | tip=${pg1Before.tipHash.slice(0, 20)}...`,
  );

  // Full Docker Compose teardown (preserving volumes) and cold boot durability check
  console.log(
    '[T4.2] Executing full `docker compose down && docker compose up -d` volume durability check...',
  );
  execFileSync('docker', ['compose', 'down'], {
    stdio: 'inherit',
    cwd: REPO_ROOT,
  });
  execFileSync('docker', ['compose', 'up', '-d'], {
    stdio: 'inherit',
    cwd: REPO_ROOT,
  });

  // Wait for Edge VIP + App + DB readiness
  const deadline = Date.now() + 35000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/system/telemetry`, {
        signal: AbortSignal.timeout(1500),
      });
      if (r.ok) {
        const snap = (await r.json()) as TelemetrySnapshot;
        if (snap.mode === 'read_write' && snap.standby_node) {
          ready = true;
          break;
        }
      }
    } catch {
      // wait for boot
    }
    await sleep(600);
  }
  if (!ready) {
    throw new Error(
      'Cluster did not return to read_write + standby state within 35s after compose restart.',
    );
  }

  await sleep(1000);
  const pg1After = queryNodeFingerprint('pg-1');
  const pg2After = queryNodeFingerprint('pg-2');

  const durableExactMatch =
    pg1After.stockMd5 === pg1Before.stockMd5 &&
    pg1After.ordersMd5 === pg1Before.ordersMd5 &&
    pg1After.tipHash === pg1Before.tipHash &&
    pg2After.tipHash === pg1After.tipHash;

  const passed =
    auditBefore.status === 'PASS' &&
    pg1Before.negCount === 0 &&
    pg2Before.negCount === 0 &&
    crossNodeMatchBefore &&
    durableExactMatch;

  const md = [
    `# T4 — Mathematical Invariants, SHA-256 Hash Chain & Volume Durability`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **I1 Zero Negative Stock:** \`${auditBefore.invariants.I1_no_negative_stock}\``,
    `- **I2 \`products.stock == SUM(stock_ledger.delta)\`:** \`${auditBefore.invariants.I2_stock_equals_ledger_sum}\``,
    `- **I3 \`orders.total_cents == SUM(qty * unit_price_cents)\`:** \`${auditBefore.invariants.I3_order_totals_match_items}\``,
    `- **I4 SHA-256 Chain Intact (\`seq=1..${auditBefore.ledger.total_entries}\`):** \`${auditBefore.invariants.I4_sha256_hash_chain_intact}\``,
    `- **I5 Cross-Node State Fingerprint Match (\`pg-1\` == \`pg-2\`):** \`${crossNodeMatchBefore}\``,
    `  - Stock MD5: \`${pg1Before.stockMd5}\``,
    `  - Orders MD5: \`${pg1Before.ordersMd5}\``,
    `  - Ledger Tip SHA-256: \`${pg1Before.tipHash}\``,
    `- **Full \`docker compose down && up -d\` Durability Preserved:** \`${durableExactMatch}\` (\`${pg1After.orderCount}\` confirmed orders intact)`,
  ].join('\n');

  fs.writeFileSync(
    path.join(evidenceDir, 't4_invariants_and_durability.md'),
    md + '\n',
    'utf-8',
  );
  console.log(md);
  if (!passed) throw new Error('T4 failed invariant or durability assertions');
  return { name: 'T4 Invariants & Durability', passed };
}

if (isDirectRun(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t4_invariants_and_durability.ts --confirm-destructive',
    );
    process.exit(0);
  }
  assertDestructiveTestAllowed();
  runT4().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
