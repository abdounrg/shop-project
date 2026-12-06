#!/usr/bin/env node
/**
 * demo.ts — Interactive Narrated University Defense Presentation Script
 * Press [Enter] between stages while showing http://localhost:8080 (with NOC Drawer open!)
 */

import { execFileSync } from 'node:child_process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { promoteStandby } from './ops/promote-standby.ts';
import { rejoinOldPrimary } from './ops/rejoin-old-primary.ts';
import { NODE_TS_FLAGS } from './tests/lib/probe.ts';

const SHOPCTL_SCRIPT = fileURLToPath(new URL('./shopctl.ts', import.meta.url));

function runShopctl(args: readonly string[]): void {
  execFileSync(
    process.execPath,
    [...NODE_TS_FLAGS, SHOPCTL_SCRIPT, ...args],
    { stdio: 'inherit' },
  );
}

function docker(args: readonly string[], allowFail = false): void {
  try {
    execFileSync('docker', args, { stdio: 'inherit' });
  } catch (e: unknown) {
    if (!allowFail) throw e;
  }
}

async function main(): Promise<void> {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/demo.ts',
    );
    return;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const pause = async (promptText: string): Promise<void> => {
    await rl.question(`\n>>> ${promptText} [Press ENTER to execute] `);
  };

  try {
    console.log('================================================================================');
    console.log(' PIXEL JINX — M1-RSE UNIVERSITY DEFENSE LIVE INTERACTIVE DEMONSTRATION');
    console.log(' Tip: Open http://localhost:8080 and click the top-right NOC pill (Ctrl+J)!');
    console.log('================================================================================');

    await pause('Stage 1: Inspect Healthy 3-Zone Cluster Topology (VRRP LB + App + WAL DB)');
    runShopctl(['status']);

    await pause('Stage 2: Place Idempotent CLI Order & Verify Causal X-Min-LSN Read Routing');
    runShopctl(['order', '--user', 'user01', '--sku', 'BULK-500', '--qty', '1']);

    await pause('Stage 3: Simulate App Server Failure (docker pause app-1 — silent freeze)');
    docker(['pause', 'app-1']);
    console.log('   app-1 is frozen (zero packets). Placing order -> HAProxy isolates app-1 & routes to app-2:');
    await new Promise((r) => setTimeout(r, 3500));
    runShopctl(['order', '--user', 'user02', '--sku', 'BULK-500', '--qty', '1']);
    docker(['unpause', 'app-1']);
    console.log('   app-1 unpaused and automatically healed back into app_pool.');

    await pause('Stage 4: Simulate Primary Load-Balancer Death (docker kill lb-1 — Unicast VRRP VIP Takeover)');
    docker(['kill', 'lb-1']);
    await new Promise((r) => setTimeout(r, 2200));
    console.log('   lb-1 is dead! Checking status via localhost:8080 -> lb-2 now owns VIP 10.10.10.100:');
    runShopctl(['status']);
    docker(['start', 'lb-1']);

    await pause('Stage 5: Simulate Primary DB Crash (docker kill pg-1 -> Degraded Read-Only Mode)');
    docker(['kill', 'pg-1']);
    await new Promise((r) => setTimeout(r, 2000));
    console.log('   pg-1 is offline! Notice on http://localhost:8080 the Degraded Read-Only Banner appears,');
    console.log('   while Catalogue & Order History remain 100% online via Hot Standby pg-2!');
    runShopctl(['status']);

    await pause('Stage 6: Execute Epoch-Fenced Promotion of Hot Standby pg-2 -> New Primary (Timeline 2)');
    await promoteStandby('pg-2', 'pg-1');
    console.log('   Verifying writes resumed automatically with zero app restarts:');
    runShopctl(['order', '--user', 'user03', '--sku', 'BULK-500', '--qty', '1']);

    await pause('Stage 7: Re-integrate Old Primary pg-1 as Hot Standby via pg_rewind (Zero Disk Wipe!)');
    await rejoinOldPrimary('pg-1', 'pg-2');
    runShopctl(['status']);

    await pause('Stage 8: Run Full Cryptographic SHA-256 Ledger & Stock Reconciliation Audit');
    runShopctl(['audit']);

    console.log('\n[DEMO COMPLETE] All 8 stages verified live.');
  } finally {
    rl.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[demo] ERROR: ${message}`);
  process.exit(1);
});
