#!/usr/bin/env node
/**
 * rejoin-old-primary.ts — Zero-Data-Wipe pg_rewind Re-Integration as Hot Standby
 *
 * Usage:
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts [rejoin_node=pg-1] [current_primary=pg-2]
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RejoinOldPrimaryResult {
  rejoin: string;
  primary: string;
  replication: string;
  durationMs: number;
}

interface ExecErrorWithStderr extends Error {
  stderr?: Buffer | string;
}

const rejoinNode = process.argv[2] ?? 'pg-1';
const currentPrimary =
  process.argv[3] ?? (rejoinNode === 'pg-1' ? 'pg-2' : 'pg-1');
const DB_NAME = process.env.POSTGRES_DB ?? 'shop';
const PG_SUPER_PASS = process.env.POSTGRES_PASSWORD ?? 'postgres_super_2026';
const REP_USER = process.env.REPLICATOR_USER ?? 'replicator';
const REP_PASS = process.env.REPLICATOR_PASSWORD ?? 'replicator_secret_2026';

function docker(args: readonly string[], allowFail = false): string {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err: unknown) {
    if (allowFail) return '';
    const execErr = err as ExecErrorWithStderr;
    const stderr = execErr?.stderr
      ? String(execErr.stderr).trim()
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(`docker ${args.join(' ')} failed: ${stderr}`);
  }
}

function getNodeIp(node: string): string {
  return node === 'pg-1' ? '10.10.30.21' : '10.10.30.22';
}

function getVolumeName(container: string): string {
  const out = docker(
    [
      'inspect',
      '-f',
      '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}',
      container,
    ],
    true,
  );
  if (out) return out;
  return container === 'pg-1' ? 'pixel-jinx_pg1_data' : 'pixel-jinx_pg2_data';
}

function getDataNetwork(container: string): string {
  const out = docker(
    [
      'inspect',
      '-f',
      '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}',
      container,
    ],
    true,
  );
  return out || 'pixel-jinx_data_net';
}

function getDbImage(container: string): string {
  return (
    docker(['inspect', '-f', '{{.Config.Image}}', container], true) ||
    'postgres:16-alpine'
  );
}

export async function rejoinOldPrimary(
  rejoin: string = rejoinNode,
  primary: string = currentPrimary,
): Promise<RejoinOldPrimaryResult> {
  const t0 = performance.now();
  const primaryIp = getNodeIp(primary);
  const rejoinSlot = rejoin === 'pg-1' ? 'pg1_slot' : 'pg2_slot';
  const rejoinVol = getVolumeName(rejoin);
  const dataNet = getDataNetwork(primary);
  const dbImg = getDbImage(primary);

  console.log('================================================================================');
  console.log(` BIDIRECTIONAL ROLE SWAP (pg_rewind): Rejoining '${rejoin}' -> Primary '${primary}' (${primaryIp})`);
  console.log('================================================================================');

  // 1. Ensure rejoin node is stopped
  console.log(`[1/4] Stopping '${rejoin}' and ensuring slot '${rejoinSlot}' exists on '${primary}'...`);
  docker(['stop', '-t', '3', rejoin], true);

  docker([
    'exec',
    '-u',
    'postgres',
    primary,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    `SELECT pg_create_physical_replication_slot('${rejoinSlot}') WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = '${rejoinSlot}');`,
  ]);

  // 2. Run isolated local crash-recovery (listen_addresses='' => zero TCP exposure) + pg_rewind
  console.log(`[2/4] Running isolated crash-recovery + pg_rewind on volume '${rejoinVol}'...`);
  const rewindScript = [
    'set -euo pipefail',
    'export PGDATA="/var/lib/postgresql/data"',
    'mkdir -p /var/run/postgresql && chown -R postgres:postgres /var/run/postgresql "$PGDATA"',
    // Cleanly recover local WAL if node died via SIGKILL so pg_rewind accepts target PGDATA
    'su-exec postgres pg_ctl -D "$PGDATA" -o "-c listen_addresses=\'\' -c config_file=/etc/postgresql/postgresql.conf" -w start >/dev/null 2>&1 || true',
    'su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true',
    `PGPASSWORD="${PG_SUPER_PASS}" su-exec postgres pg_rewind --target-pgdata="$PGDATA" --source-server="host=${primaryIp} port=5432 user=postgres dbname=${DB_NAME}"`,
    'touch "$PGDATA/standby.signal"',
    `grep -v '^primary_conninfo' "$PGDATA/postgresql.auto.conf" 2>/dev/null | grep -v '^primary_slot_name' > "$PGDATA/postgresql.auto.conf.tmp" || true`,
    'mv "$PGDATA/postgresql.auto.conf.tmp" "$PGDATA/postgresql.auto.conf"',
    `echo "primary_conninfo = 'host=${primaryIp} port=5432 user=${REP_USER} password=${REP_PASS} application_name=${rejoin}'" >> "$PGDATA/postgresql.auto.conf"`,
    `echo "primary_slot_name = '${rejoinSlot}'" >> "$PGDATA/postgresql.auto.conf"`,
    'rm -f "$PGDATA/.fenced"',
    'chown -R postgres:postgres "$PGDATA" && chmod 0700 "$PGDATA"',
  ].join(' && ');

  const rewindOut = docker([
    'run',
    '--rm',
    '--network',
    dataNet,
    '--entrypoint',
    '/bin/bash',
    '-v',
    `${rejoinVol}:/var/lib/postgresql/data`,
    dbImg,
    '-c',
    rewindScript,
  ]);
  if (rewindOut) console.log(`      ${rewindOut.replace(/\n/g, '\n      ')}`);

  // 3. Start rejoined container as Hot Standby
  console.log(`[3/4] Starting '${rejoin}' as Hot Standby...`);
  docker(['start', rejoin]);

  // 4. Verify streaming WAL state in pg_stat_replication on current primary
  console.log(`[4/4] Verifying WAL streaming state in pg_stat_replication on '${primary}'...`);
  const deadline = Date.now() + 15000;
  let streaming = false;
  let repRow = '';
  while (Date.now() < deadline) {
    repRow = docker(
      [
        'exec',
        '-u',
        'postgres',
        primary,
        'psql',
        '-d',
        DB_NAME,
        '-Atc',
        `SELECT application_name || '|' || client_addr::text || '|' || state || '|' || sync_state || '|' || COALESCE(replay_lsn::text,'') FROM pg_stat_replication WHERE state = 'streaming';`,
      ],
      true,
    );
    if (repRow.includes('streaming')) {
      streaming = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  if (!streaming) {
    throw new Error(`'${rejoin}' did not reach 'streaming' state on '${primary}' within 15s.`);
  }

  const elapsedMs = Math.round(performance.now() - t0);
  console.log('--------------------------------------------------------------------------------');
  console.log(` REJOIN COMPLETE in ${elapsedMs} ms | pg_stat_replication: ${repRow}`);
  console.log('================================================================================');
  return { rejoin, primary, replication: repRow, durationMs: elapsedMs };
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return (
    path.resolve(entry).toLowerCase() ===
    fileURLToPath(import.meta.url).toLowerCase()
  );
}

if (isMain()) {
  if (rejoinNode === '--help' || rejoinNode === '-h') {
    console.log(
      'Usage: node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts [rejoin_node=pg-1] [current_primary=pg-2]',
    );
    process.exit(0);
  }
  rejoinOldPrimary().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[rejoin-old-primary] FATAL: ${message}`);
    process.exit(1);
  });
}
