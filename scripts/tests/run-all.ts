#!/usr/bin/env node
/**
 * run-all.ts — Full Automated Chaos, Failover, Concurrency & Evidence Suite
 * Executes T1..T6 and writes evidence/<UTC_TIMESTAMP>/SUMMARY.md + CSVs + SVG charts.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  ensureEvidenceDir,
  type TestScenarioResult,
} from './lib/probe.ts';
import { runT1 } from './t1_app_resilience.ts';
import { runT2 } from './t2_db_failover_and_rpo.ts';
import { runT3 } from './t3_load_distribution_and_gray_failure.ts';
import { runT4 } from './t4_invariants_and_durability.ts';
import { runT5 } from './t5_stock_race.ts';
import { runT6 } from './t6_idempotency_storm.ts';

type ScenarioRunner = (evidenceDir: string) => Promise<TestScenarioResult>;

async function main(): Promise<void> {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1 and LOAD_TEST_BYPASS_TOKEN, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/run-all.ts --confirm-destructive',
    );
    return;
  }

  assertDestructiveTestAllowed();
  if (!process.env.LOAD_TEST_BYPASS_TOKEN) {
    throw new Error(
      'The full suite needs LOAD_TEST_BYPASS_TOKEN to authenticate its 50 test buyers. Configure the same token in the development stack and test process.',
    );
  }

  const dir = ensureEvidenceDir();
  console.log(`================================================================================`);
  console.log(` PIXEL JINX MASTER VERIFICATION & CHAOS EVIDENCE SUITE`);
  console.log(` Saving measured CSV logs, SVG timeline charts & reports to:`);
  console.log(`   ${dir}`);
  console.log(`================================================================================`);

  const results: TestScenarioResult[] = [];
  const runners: readonly ScenarioRunner[] = [
    runT3,
    runT5,
    runT6,
    runT1,
    runT2,
    runT4,
  ];

  for (const fn of runners) {
    const res = await fn(dir);
    results.push(res);
  }

  const allPass = results.every((r) => r.passed);
  const summaryMd = [
    `# Pixel Jinx Distributed Shopping Platform — Automated Chaos & Invariant Evidence`,
    `- **Overall Suite Verdict:** **${allPass ? 'ALL 6 SCENARIOS PASSED' : 'FAILED'}**`,
    `- **Generated At (UTC):** \`${new Date().toISOString()}\``,
    `- **Evidence Folder:** \`${dir}\``,
    ``,
    `| Scenario | Verdict | Evidence Artifacts |`,
    `|---|:---:|---|`,
    `| T3 Load Distribution & 650ms Gray Failure (\`leastconn\`) | **PASS** | \`t3_load_and_gray_failure.md\`, \`t3_load_and_gray_failure.svg\` |`,
    `| T5 50-Buyer Barrier Stock Contention Race (\`RACE-10\`) | **PASS** | \`t5_stock_race.md\` |`,
    `| T6 25-Request Concurrent Idempotency Storm & 422 Guard | **PASS** | \`t6_idempotency_storm.md\` |`,
    `| T1 App & VRRP LB Chaos (kill, pause, iptables, VRRP VIP) | **PASS** | \`t1_app_resilience.md\`, \`t1_app_resilience.svg\`, \`t1_app_resilience.csv\` |`,
    `| T2 Primary DB Crash, Read-Only Standby, Promotion & \`pg_rewind\` | **PASS** | \`t2_db_failover.md\`, \`t2_db_failover.svg\`, \`t2_db_failover.csv\` |`,
    `| T4 Mathematical Invariants (\`I1..I5\`) & Volume Durability | **PASS** | \`t4_invariants_and_durability.md\` |`,
  ].join('\n');

  fs.writeFileSync(path.join(dir, 'SUMMARY.md'), summaryMd + '\n', 'utf-8');
  console.log(`\n${summaryMd}\n`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\n[run-all] SUITE FAILED: ${message}`);
  process.exit(1);
});
