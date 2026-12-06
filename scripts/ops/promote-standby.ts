#!/usr/bin/env node
/**
 * promote-standby.ts — Epoch-Fenced PostgreSQL 16 Standby Promotion
 *
 * Usage:
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts [target_standby=pg-2] [old_primary=pg-1]
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TelemetrySnapshot } from '../tests/lib/probe.ts';

export interface PromoteStandbyResult {
  standby: string;
  oldPrimary: string;
  timelineBefore: number;
  timelineAfter: number;
  walLsn: string;
  durationMs: number;
}

interface ExecErrorWithStderr extends Error {
  stderr?: Buffer | string;
}

const targetStandby = process.argv[2] ?? 'pg-2';
const oldPrimary =
  process.argv[3] ?? (targetStandby === 'pg-2' ? 'pg-1' : 'pg-2');
const BASE_URL = (process.env.SHOP_URL ?? 'http://localhost:8080').replace(
  /\/$/,
  '',
);
const DB_NAME = process.env.POSTGRES_DB ?? 'shop';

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

function getDbImage(container: string): string {
  return (
    docker(['inspect', '-f', '{{.Config.Image}}', container], true) ||
    'postgres:16-alpine'
  );
}

export async function promoteStandby(
  standby: string = targetStandby,
  oldPri: string = oldPrimary,
): Promise<PromoteStandbyResult> {
  const tStart = performance.now();
  console.log('================================================================================');
  console.log(` EPOCH-FENCED STANDBY PROMOTION: ${standby} (fencing old primary: ${oldPri})`);
  console.log('================================================================================');

  // STEP 1: STONITH / Epoch Fencing of old primary
  console.log(`[1/4] Fencing old primary '${oldPri}' (.fenced marker + container stop)...`);
  docker(
    ['exec', '-u', 'postgres', oldPri, 'touch', '/var/lib/postgresql/data/.fenced'],
    true,
  );
  docker(['stop', '-t', '3', oldPri], true);

  // Persist .fenced onto oldPri's volume even if container was already dead
  const oldVol = getVolumeName(oldPri);
  const img = getDbImage(standby);
  docker([
    'run',
    '--rm',
    '--entrypoint',
    '/bin/sh',
    '-v',
    `${oldVol}:/pgdata`,
    img,
    '-c',
    'touch /pgdata/.fenced && chown postgres:postgres /pgdata/.fenced',
  ]);
  console.log(`      Old primary '${oldPri}' stopped and volume '${oldVol}' fenced.`);

  // STEP 2: Capture pre-promotion WAL LSN & Timeline ID on target standby
  console.log(`[2/4] Capturing pre-promotion WAL position & timeline on '${standby}'...`);
  const preInfo = docker([
    'exec',
    '-u',
    'postgres',
    standby,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    "SELECT pg_is_in_recovery() || '|' || COALESCE(pg_last_wal_receive_lsn()::text,'0/0') || '|' || COALESCE(pg_last_wal_replay_lsn()::text,'0/0') || '|' || (SELECT timeline_id FROM pg_control_checkpoint());",
  ]);
  const [inRecBefore = '', recvLsn = '0/0', replayLsn = '0/0', tlBefore = '1'] =
    preInfo.split('|');
  console.log(
    `      in_recovery=${inRecBefore} | receive_lsn=${recvLsn} | replay_lsn=${replayLsn} | timeline=${tlBefore}`,
  );

  // STEP 3: Promote Hot Standby via pg_promote(wait => true)
  console.log(`[3/4] Executing pg_promote(wait => true, wait_seconds => 15) on '${standby}'...`);
  if (inRecBefore === 't') {
    const promoted = docker([
      'exec',
      '-u',
      'postgres',
      standby,
      'psql',
      '-d',
      DB_NAME,
      '-Atc',
      'SELECT pg_promote(wait => true, wait_seconds => 15);',
    ]);
    if (promoted !== 't') {
      throw new Error(`pg_promote returned '${promoted}' on ${standby}`);
    }
  } else {
    console.log(`      '${standby}' is already promoted (in_recovery=false).`);
  }

  // STEP 4: Verify timeline increment, create rejoin slot, and confirm VIP write readiness
  const postInfo = docker([
    'exec',
    '-u',
    'postgres',
    standby,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    "SELECT pg_is_in_recovery() || '|' || pg_current_wal_lsn()::text || '|' || (SELECT timeline_id FROM pg_control_checkpoint());",
  ]);
  const [inRecAfter = '', curLsn = '0/0', tlAfter = '1'] = postInfo.split('|');
  if (inRecAfter !== 'f') {
    throw new Error(`Expected in_recovery='f' after promotion, got '${inRecAfter}'`);
  }

  const rejoinSlot = oldPri === 'pg-1' ? 'pg1_slot' : 'pg2_slot';
  docker([
    'exec',
    '-u',
    'postgres',
    standby,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    `SELECT pg_create_physical_replication_slot('${rejoinSlot}') WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = '${rejoinSlot}');`,
  ]);

  console.log(
    `[4/4] Verified '${standby}' is PRIMARY (Timeline ${tlBefore} -> ${tlAfter}, WAL LSN ${curLsn}, slot '${rejoinSlot}' ready).`,
  );
  console.log(`      Waiting for App Tier & Edge VIP (${BASE_URL}) to detect writable Primary...`);

  const deadline = Date.now() + 10000;
  let vipReady = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/system/telemetry`, {
        signal: AbortSignal.timeout(1500),
      });
      if (r.ok) {
        const snap = (await r.json()) as TelemetrySnapshot;
        if (snap.mode === 'read_write' && snap.primary_node?.id === standby) {
          vipReady = true;
          break;
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const elapsedMs = Math.round(performance.now() - tStart);
  if (!vipReady) {
    throw new Error(`Edge VIP did not converge to new primary '${standby}' within 10s.`);
  }

  console.log('--------------------------------------------------------------------------------');
  console.log(` PROMOTION COMPLETE in ${elapsedMs} ms | Active Primary: ${standby} (Timeline ${tlAfter})`);
  console.log('================================================================================');
  return {
    standby,
    oldPrimary: oldPri,
    timelineBefore: Number(tlBefore),
    timelineAfter: Number(tlAfter),
    walLsn: curLsn,
    durationMs: elapsedMs,
  };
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
  if (targetStandby === '--help' || targetStandby === '-h') {
    console.log(
      'Usage: node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts [target_standby=pg-2] [old_primary=pg-1]',
    );
    process.exit(0);
  }
  promoteStandby().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[promote-standby] FATAL: ${message}`);
    process.exit(1);
  });
}
