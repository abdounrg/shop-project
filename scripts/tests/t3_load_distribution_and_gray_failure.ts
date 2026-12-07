#!/usr/bin/env node
/**
 * t3_load_distribution_and_gray_failure.ts — PDF §5 Scenario 3
 *   3a: Normal load distribution across web_pool (roundrobin) and app_pool (leastconn)
 *   3b: Gray Failure Proof: inject 650ms tc netem delay on app-1 under 24 concurrent
 *       workers -> prove HAProxy `leastconn` shifts >= 75% of traffic to healthy app-2!
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertDestructiveTestAllowed,
  BASE_URL,
  docker,
  ensureEvidenceDir,
  isDirectRun,
  percentile,
  singleReadProbe,
  type ProbeRecord,
  type TestScenarioResult,
} from './lib/probe.ts';
import { writeTimelineSvg } from './lib/chart-svg.ts';

export interface T3ScenarioResult extends TestScenarioResult {
  app2GraySharePct: number;
}

function detectAppNetIface(container: string): string {
  return docker([
    'exec',
    container,
    'sh',
    '-c',
    "ip -o -4 addr show | awk '$4 ~ /^10\\.10\\.20\\./ {print $2; exit}'",
  ]);
}

export async function runT3(
  evidenceDir: string = ensureEvidenceDir(),
): Promise<T3ScenarioResult> {
  console.log('\n================================================================================');
  console.log(' TEST T3 — LOAD DISTRIBUTION & GRAY-FAILURE (tc netem 650ms) PROOF');
  console.log('================================================================================');

  // --- 3a: Normal Distribution (120 API requests + 40 Web static requests) ---
  console.log('[T3.3a] Measuring normal load distribution across web_pool & app_pool...');
  const webCounts: Record<string, number> = {};
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${BASE_URL}/`);
    await r.arrayBuffer();
    const w = r.headers.get('x-web-node') ?? 'unknown';
    webCounts[w] = (webCounts[w] ?? 0) + 1;
  }

  const tOrigin = performance.now();
  const normalRecords: ProbeRecord[] = [];
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      for (let i = 0; i < 10; i++) {
        normalRecords.push(await singleReadProbe(tOrigin));
      }
    }),
  );

  const normalAppCounts: Record<string, number> = {};
  for (const r of normalRecords) {
    normalAppCounts[r.app_node] = (normalAppCounts[r.app_node] ?? 0) + 1;
  }

  // --- 3b: Gray Failure (650ms latency injected on app-1's app_net interface) ---
  const iface = detectAppNetIface('app-1') || 'eth0';
  console.log(
    `[T3.3b] Injecting 650ms gray-failure latency on app-1 (${iface}) under 24 concurrent workers...`,
  );

  const grayRecords: ProbeRecord[] = [];
  const grayMarkerTs = Math.round(performance.now() - tOrigin);
  try {
    docker([
      'exec',
      'app-1',
      'tc',
      'qdisc',
      'replace',
      'dev',
      iface,
      'root',
      'netem',
      'delay',
      '650ms',
    ]);

    const stopAt = Date.now() + 4500;
    await Promise.all(
      Array.from({ length: 24 }, async () => {
        while (Date.now() < stopAt) {
          grayRecords.push(await singleReadProbe(tOrigin));
        }
      }),
    );
  } finally {
    docker(['exec', 'app-1', 'tc', 'qdisc', 'del', 'dev', iface, 'root'], true);
  }

  const grayAppCounts: Record<string, number> = {};
  for (const r of grayRecords) {
    grayAppCounts[r.app_node] = (grayAppCounts[r.app_node] ?? 0) + 1;
  }

  const app1Normal = normalAppCounts['app-1'] ?? 0;
  const app2Normal = normalAppCounts['app-2'] ?? 0;
  const app1Gray = grayAppCounts['app-1'] ?? 0;
  const app2Gray = grayAppCounts['app-2'] ?? 0;
  const grayTotal = Math.max(1, app1Gray + app2Gray);
  const app2GraySharePct = Math.round((app2Gray / grayTotal) * 1000) / 10;

  const allRecords = [...normalRecords, ...grayRecords].sort(
    (a, b) => a.ts_ms - b.ts_ms,
  );

  const svgPath = path.join(evidenceDir, 't3_load_and_gray_failure.svg');
  const mdPath = path.join(evidenceDir, 't3_load_and_gray_failure.md');

  writeTimelineSvg(svgPath, {
    title: 'T3 — Normal Load Distribution vs 650ms Gray-Failure Adaptive Routing (leastconn)',
    subtitle: `Normal: app-1=${app1Normal}, app-2=${app2Normal} | Under 650ms Delay on app-1: app-1=${app1Gray}, app-2=${app2Gray} (${app2GraySharePct}% routed to healthy app-2!)`,
    records: allRecords,
    markers: [
      { ts_ms: grayMarkerTs, label: 'tc netem 650ms on app-1', color: '#f59e0b' },
    ],
  });

  const passed =
    app1Normal > 20 &&
    app2Normal > 20 &&
    (webCounts['web-1'] ?? 0) > 10 &&
    (webCounts['web-2'] ?? 0) > 10 &&
    app2GraySharePct >= 75.0;

  const md = [
    `# T3 — Load Distribution & Gray-Failure Engineering (\`leastconn\`)`,
    `- **Verdict:** **${passed ? 'PASS' : 'FAIL'}**`,
    `- **Tier 1 (\`web_pool\` roundrobin, 40 reqs):** \`web-1 = ${webCounts['web-1'] ?? 0}\`, \`web-2 = ${webCounts['web-2'] ?? 0}\``,
    `- **Tier 2 Normal (\`app_pool\` leastconn, 120 reqs):** \`app-1 = ${app1Normal}\`, \`app-2 = ${app2Normal}\` (p95 = \`${percentile(normalRecords.map((r) => r.latency_ms), 95)} ms\`)`,
    `- **Tier 2 Under 650ms Gray Failure on \`app-1\` (${grayRecords.length} reqs):** \`app-1 = ${app1Gray}\`, **\`app-2 = ${app2Gray}\` (\`${app2GraySharePct}%\` automatically shifted to healthy \`app-2\`!)**`,
  ].join('\n');
  fs.writeFileSync(mdPath, md + '\n', 'utf-8');

  console.log(md);
  if (!passed) throw new Error('T3 failed load distribution / gray failure assertions');
  return {
    name: 'T3 Load Distribution & Gray Failure',
    passed,
    app2GraySharePct,
  };
}

if (isDirectRun(import.meta.url)) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      'Usage: set SHOP_ALLOW_DESTRUCTIVE_TESTS=1, then run node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t3_load_distribution_and_gray_failure.ts --confirm-destructive',
    );
    process.exit(0);
  }
  assertDestructiveTestAllowed();
  runT3().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
