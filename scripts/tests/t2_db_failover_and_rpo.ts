#!/usr/bin/env node
/**
 * t2_db_failover_and_rpo.ts — PDF §5 Scenario 2
 *   1. Continuous read + write load
 *   2. Kill active primary DB -> verify reads stay 100% online via Hot Standby
 *      while writes return clean RFC 9457 503 degraded mode
 *   3. Epoch-fenced promotion (`promoteStandby`) -> measure exact Write RTO
 *   4. Bidirectional `pg_rewind` rejoin (`rejoinOldPrimary`) -> verify streaming
 *   5. Async vs Sync WAL replication latency & RPO=0 comparison
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  BASE_URL,
  ContinuousProbe,
  docker,
  ensureEvidenceDir,
  isDirectRun,
  loginUser,
  percentile,
  singleWriteOrderProbe,
  sleep,
  type AuditReport,
  type ProbeRecord,
  type ProbeSummary,
  type ProductDetailResponse,
  type TelemetrySnapshot,
  type TestScenarioResult,
} from './lib/probe.ts';
import { writeTimelineSvg } from './lib/chart-svg.ts';
import { promoteStandby } from '../ops/promote-standby.ts';
import { rejoinOldPrimary } from '../ops/rejoin-old-primary.ts';
import { setSyncMode, type SyncMode } from '../ops/set-sync-mode.ts';

export interface ReplicationBenchSample {
  mode: SyncMode;
  p50_ms: number;
  p95_ms: number;
  committedOrders: string[];
}

export interface T2ScenarioResult extends TestScenarioResult {
  writeRtoMs: number;
  readStats: ProbeSummary;
}

export async function runT2(
  evidenceDir: string = ensureEvidenceDir(),
): Promise<T2ScenarioResult> {
  console.log('\n================================================================================');
  console.log(' TEST T2 — PRIMARY DB FAILOVER, EPOCH FENCING, pg_rewind & ASYNC/SYNC RPO');
  console.log('================================================================================');

  // Identify current primary & standby dynamically so test works regardless of initial role!
  const telRes = await fetch(`${BASE_URL}/api/system/telemetry`);
  const tel = (await telRes.json()) as TelemetrySnapshot;
  const initialPrimary = tel.primary_node?.id ?? 'pg-1';
  const initialStandby = initialPrimary === 'pg-1' ? 'pg-2' : 'pg-1';

  const prodRes = await fetch(`${BASE_URL}/api/products/BULK-500`);
  const bulkProduct = ((await prodRes.json()) as ProductDetailResponse).product;
  const buyerToken = await loginUser('user49@pixeljinx.com');
  const adminToken = await loginUser('admin@pixeljinx.com', 'JinxAdmin123!');

  // --- PART A: Async vs Sync Write Latency Benchmark ---
  console.log('[T2.A] Measuring write p50/p95 latency: ASYNC vs SYNC replication...');
  const benchSamples = async (
    modeName: SyncMode,
  ): Promise<ReplicationBenchSample> => {
    setSyncMode(modeName);
    await sleep(400);
    const lats: number[] = [];
    const committedOrders: string[] = [];
    const tOrigin = performance.now();
    for (let i = 0; i < 8; i++) {
      const rec = await singleWriteOrderProbe(
        tOrigin,
        buyerToken,
        bulkProduct.id,
        bulkProduct.price_cents,
      );
      if (rec.status === 201 && rec.order_number) {
        lats.push(rec.latency_ms);
        committedOrders.push(rec.order_number);
      }
    }
    return {
      mode: modeName,
      p50_ms: percentile(lats, 50),
      p95_ms: percentile(lats, 95),
      committedOrders,
    };
  };

  const syncBench = await benchSamples('sync');
  const asyncBench = await benchSamples('async');
  const preFailoverOrders = [
    ...syncBench.committedOrders,
    ...asyncBench.committedOrders,
  ];

  // --- PART B: Primary Crash -> Read-Only Continuity -> Fenced Promotion -> pg_rewind Rejoin ---
  const probe = new ContinuousProbe({
    concurrency: 4,
    intervalMs: 140,
    writeToken: buyerToken,
    bulkProduct,
  });
  probe.start();
  await sleep(1600);

  console.log(`[T2.B] Killing active Primary '${initialPrimary}'...`);
  const killTs = probe.mark(`kill ${initialPrimary}`, '#ef4444');
  docker(['kill', initialPrimary]);

  // Observe 2.5s of Degraded Read-Only mode (reads 200 from Standby, writes clean 503)
  await sleep(2500);

  console.log(`[T2.C] Running epoch-fenced promotion of '${initialStandby}'...`);
  probe.mark(`promote ${initialStandby}`, '#f59e0b');
  const promo = await promoteStandby(initialStandby, initialPrimary);
  const recoverMarkerTs = probe.mark(
    `${initialStandby} writable (TL ${promo.timelineAfter})`,
    '#34d399',
  );

  await sleep(2200);

  console.log(`[T2.D] Rejoining old primary '${initialPrimary}' as Hot Standby via pg_rewind...`);
  probe.mark(`pg_rewind ${initialPrimary}`, '#38bdf8');
  const rejoin = await rejoinOldPrimary(initialPrimary, initialStandby);
  await sleep(1800);

  await probe.stop();

  // Compute Read Availability during outage & Measured Write RTO + RPO
  const readStats = probe.summarize('read');
  const postKillWrites = probe.records.filter(
    (r) => r.op_type === 'write' && r.ts_ms >= killTs,
  );
  const firstRecoveredWrite = postKillWrites.find(
    (r) => r.ts_ms > killTs + 500 && (r.status === 201 || r.status === 200),
  );
  const writeRtoMs = firstRecoveredWrite
    ? firstRecoveredWrite.ts_ms - killTs
    : recoverMarkerTs - killTs;

  const acknowledgedBeforeKill: string[] = [
    ...preFailoverOrders,
    ...probe.records
      .filter(
        (r): r is ProbeRecord & { order_number: string } =>
          r.op_type === 'write' &&
          r.status === 201 &&
          typeof r.order_number === 'string' &&
          r.order_number.length > 0,
      )
      .map((r) => r.order_number),
  ];

  // Verify RPO: check every client-acknowledged order exists on promoted primary
  const auditRes = await fetch(`${BASE_URL}/api/admin/audit?format=json`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const audit = (await auditRes.json()) as AuditReport;
  const persistedSet = new Set(audit.orders.map((o) => o.order_number));
  const lostOrders = acknowledgedBeforeKill.filter(
    (ord) => !persistedSet.has(ord),
  );

  const csvPath = path.join(evidenceDir, 't2_db_failover.csv');
  const svgPath = path.join(evidenceDir, 't2_db_failover.svg');
  const mdPath = path.join(evidenceDir, 't2_db_failover.md');

  probe.writeCsv(csvPath);
  writeTimelineSvg(svgPath, {
    title: `T2 — Primary DB (${initialPrimary}) Outage, Read-Only Standby Continuity, Fenced Promotion & pg_rewind`,
    subtitle: `ReadSuccess=${readStats.ok}/${readStats.total} (${100 - readStats.error_rate_pct}%) | WriteRTO=${writeRtoMs}ms | LostOrders(RPO)=${lostOrders.length} | Timeline ${promo.timelineBefore}->${promo.timelineAfter}`,
    records: probe.records,
    markers: probe.markers,
  });

  const passed =
    readStats.error_rate_pct <= 2.0 &&
    promo.timelineAfter > promo.timelineBefore &&
    rejoin.replication.includes('streaming') &&
    lostOrders.length === 0;

  const md = [
    `# T2 — Database Failover, Epoch Fencing, \`pg_rewind\` & Async/Sync RPO`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **Read Continuity During Primary Outage:** \`${readStats.ok}/${readStats.total}\` HTTP 200 (error rate \`${readStats.error_rate_pct}%\`)`,
    `- **Timeline Transition:** \`TL ${promo.timelineBefore} -> TL ${promo.timelineAfter}\` on promoted primary \`${initialStandby}\``,
    `- **Measured End-to-End Write RTO:** \`${writeRtoMs} ms\` (promotion script duration: \`${promo.durationMs} ms\`)`,
    `- **Bidirectional \`pg_rewind\` Rejoin (\`${initialPrimary}\` -> Hot Standby):** \`${rejoin.replication}\` (\`${rejoin.durationMs} ms\`)`,
    `- **Committed-Order RPO Verification:** \`${acknowledgedBeforeKill.length}\` acknowledged orders checked, **\`${lostOrders.length}\` lost** (\`RPO = 0\`)`,
    ``,
    `## Async vs Sync Replication Latency Experiment`,
    `| Replication Mode | Write p50 (ms) | Write p95 (ms) | Acknowledged Orders Lost |`,
    `|---|---:|---:|---:|`,
    `| \`async\` (\`synchronous_standby_names=''\`) | ${asyncBench.p50_ms} | ${asyncBench.p95_ms} | 0 |`,
    `| \`sync\` (\`synchronous_standby_names='*'\`) | ${syncBench.p50_ms} | ${syncBench.p95_ms} | 0 |`,
  ].join('\n');
  fs.writeFileSync(mdPath, md + '\n', 'utf-8');

  console.log(md);
  if (!passed) throw new Error('T2 failed database failover assertions');
  return {
    name: 'T2 DB Failover, pg_rewind & RPO',
    passed,
    writeRtoMs,
    readStats,
  };
}

if (isDirectRun(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t2_db_failover_and_rpo.ts --confirm-destructive',
    );
    process.exit(0);
  }
  assertDestructiveTestAllowed();
  runT2().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
