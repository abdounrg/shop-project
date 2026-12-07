#!/usr/bin/env node
/**
 * t1_app_resilience.ts — PDF §5 Scenario 1 (4 Real Linux Sysadmin Fault Modes!)
 *   1a: docker kill app-1    (crash-stop -> HAProxy L7 retry/redispatch)
 *   1b: docker pause app-1   (silent cgroup freeze -> active /health/ready isolation)
 *   1c: iptables DROP        (data_net 10.10.30.0/24 partition -> /health/ready 503 isolation)
 *   1d: docker kill lb-1     (Edge Load Balancer Unicast VRRP VIP 10.10.10.100 failover!)
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  ContinuousProbe,
  docker,
  ensureEvidenceDir,
  isDirectRun,
  sleep,
  type ProbeSummary,
  type TestScenarioResult,
} from './lib/probe.ts';
import { writeTimelineSvg } from './lib/chart-svg.ts';

export interface T1ScenarioResult extends TestScenarioResult {
  stats: ProbeSummary;
}

export async function runT1(
  evidenceDir: string = ensureEvidenceDir(),
): Promise<T1ScenarioResult> {
  console.log('\n================================================================================');
  console.log(' TEST T1 — APP & EDGE LOAD-BALANCER RESILIENCE (4 FAULT MODES)');
  console.log('================================================================================');

  const probe = new ContinuousProbe({ concurrency: 4, intervalMs: 90 });
  probe.start();

  try {
    // Baseline
    await sleep(1500);

    // 1a: Hard Crash-Stop (docker kill app-1)
    console.log('[T1.1a] Injecting hard crash: docker kill app-1...');
    probe.mark('1a: kill app-1', '#f43f5e');
    docker(['kill', 'app-1']);
    await sleep(3000);
    docker(['start', 'app-1']);
    probe.mark('1a: start app-1', '#34d399');
    await sleep(3500);

    // 1b: Silent Freeze (docker pause app-1 -> zero TCP RST packets!)
    console.log('[T1.1b] Injecting silent freeze: docker pause app-1...');
    probe.mark('1b: pause app-1', '#f59e0b');
    docker(['pause', 'app-1']);
    await sleep(4200);
    docker(['unpause', 'app-1']);
    probe.mark('1b: unpause app-1', '#34d399');
    await sleep(3500);

    // 1c: Data-Zone Network Partition (iptables DROP to 10.10.30.0/24 inside app-1)
    console.log(
      '[T1.1c] Injecting data_net partition: iptables -I OUTPUT -d 10.10.30.0/24 -j DROP on app-1...',
    );
    probe.mark('1c: iptables DROP data_net', '#a855f7');
    docker([
      'exec',
      'app-1',
      'iptables',
      '-I',
      'OUTPUT',
      '-d',
      '10.10.30.0/24',
      '-j',
      'DROP',
    ]);
    await sleep(4500);
    docker([
      'exec',
      'app-1',
      'iptables',
      '-D',
      'OUTPUT',
      '-d',
      '10.10.30.0/24',
      '-j',
      'DROP',
    ]);
    probe.mark('1c: iptables heal', '#34d399');
    await sleep(3500);

    // 1d: Primary Load Balancer Murder (Unicast VRRP VIP 10.10.10.100 takeover by lb-2!)
    console.log(
      '[T1.1d] Injecting primary LB crash: docker kill lb-1 (testing Unicast VRRP VIP takeover)...',
    );
    probe.mark('1d: kill lb-1 (VRRP)', '#ec4899');
    docker(['kill', 'lb-1']);
    await sleep(4000);
    docker(['start', 'lb-1']);
    probe.mark('1d: lb-1 restored', '#38bdf8');
    await sleep(2500);
  } finally {
    // Guaranteed cleanup even if interrupted
    docker(['unpause', 'app-1'], true);
    docker(['start', 'app-1'], true);
    docker(
      ['exec', 'app-1', 'iptables', '-D', 'OUTPUT', '-d', '10.10.30.0/24', '-j', 'DROP'],
      true,
    );
    docker(['start', 'lb-1'], true);
  }

  await probe.stop();

  const csvPath = path.join(evidenceDir, 't1_app_resilience.csv');
  const svgPath = path.join(evidenceDir, 't1_app_resilience.svg');
  const mdPath = path.join(evidenceDir, 't1_app_resilience.md');

  probe.writeCsv(csvPath);
  const stats = probe.summarize('read');
  const sawLb1 = probe.records.some((r) => r.lb_node === 'lb-1');
  const sawLb2 = probe.records.some((r) => r.lb_node === 'lb-2');
  const sawApp2 = probe.records.some((r) => r.app_node.includes('app-2'));

  writeTimelineSvg(svgPath, {
    title: 'T1 — App & Edge Load-Balancer Chaos Resilience (kill, pause, iptables, VRRP)',
    subtitle: `Requests=${stats.total} | Success=${stats.ok} | ErrorRate=${stats.error_rate_pct}% | p50=${stats.p50_ms}ms | p95=${stats.p95_ms}ms | VRRP lb-1->lb-2=${sawLb1 && sawLb2}`,
    records: probe.records,
    markers: probe.markers,
  });

  // Pass criteria: >=98% availability across all 4 brutal fault modes + confirmed VRRP LB failover + app-2 isolation routing
  const passed = stats.error_rate_pct <= 2.0 && sawLb2 && sawApp2;

  const md = [
    `# T1 — Application & Edge Load Balancer Resilience`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **Total Requests:** \`${stats.total}\` (\`${stats.ok}\` HTTP 200, \`${stats.errors}\` failed, error rate \`${stats.error_rate_pct}%\`)`,
    `- **Latency:** p50 = \`${stats.p50_ms} ms\`, p95 = \`${stats.p95_ms} ms\`, p99 = \`${stats.p99_ms} ms\``,
    `- **Unicast VRRP Failover Observed (\`lb-1\` -> \`lb-2\`):** \`${sawLb1 && sawLb2}\``,
    `- **HAProxy Failover to \`app-2\` Observed:** \`${sawApp2}\``,
    `- **Timeline Chart:** \`t1_app_resilience.svg\``,
  ].join('\n');
  fs.writeFileSync(mdPath, md + '\n', 'utf-8');

  console.log(md);
  if (!passed) throw new Error('T1 failed resilience assertions');
  return { name: 'T1 App & VRRP LB Resilience', passed, stats };
}

if (isDirectRun(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t1_app_resilience.ts --confirm-destructive',
    );
    process.exit(0);
  }
  assertDestructiveTestAllowed();
  runT1().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
