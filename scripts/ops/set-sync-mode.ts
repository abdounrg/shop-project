#!/usr/bin/env node
/**
 * set-sync-mode.ts — Live Zero-Restart Toggle Between Async & Sync WAL Replication
 *
 * Usage:
 *   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts async|sync
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type SyncMode = 'async' | 'sync';

export interface SetSyncModeResult {
  primaryNode: string;
  mode: SyncMode;
  verify: string;
}

const rawMode = (process.argv[2] ?? '').toLowerCase();
const DB_NAME = process.env.POSTGRES_DB ?? 'shop';

function docker(args: readonly string[], allowFail = false): string {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err: unknown) {
    if (allowFail) return '';
    throw err;
  }
}

export function setSyncMode(targetMode: string): SetSyncModeResult {
  if (targetMode !== 'async' && targetMode !== 'sync') {
    throw new Error('Usage: set-sync-mode <async|sync>');
  }

  let primaryNode: string | null = null;
  for (const candidate of ['pg-1', 'pg-2']) {
    const inRec = docker(
      [
        'exec',
        '-u',
        'postgres',
        candidate,
        'psql',
        '-d',
        DB_NAME,
        '-Atc',
        'SELECT pg_is_in_recovery();',
      ],
      true,
    );
    if (inRec === 'f') {
      primaryNode = candidate;
      break;
    }
  }

  if (!primaryNode) {
    throw new Error('No writable primary PostgreSQL node is currently online.');
  }

  const syncNames = targetMode === 'sync' ? '*' : '';
  docker([
    'exec',
    '-u',
    'postgres',
    primaryNode,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    `ALTER SYSTEM SET synchronous_standby_names = '${syncNames}'; SELECT pg_reload_conf();`,
  ]);

  const verify = docker([
    'exec',
    '-u',
    'postgres',
    primaryNode,
    'psql',
    '-d',
    DB_NAME,
    '-Atc',
    "SELECT current_setting('synchronous_standby_names') || ' | replicas=' || COALESCE((SELECT string_agg(application_name || ':' || sync_state, ',') FROM pg_stat_replication), 'none');",
  ]);

  console.log(
    `[set-sync-mode] Primary '${primaryNode}' reloaded -> mode=${targetMode.toUpperCase()} (${verify})`,
  );
  return { primaryNode, mode: targetMode, verify };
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
  if (rawMode === '--help' || rawMode === '-h') {
    console.log(
      'Usage: node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts <async|sync>',
    );
    process.exit(0);
  }
  try {
    setSyncMode(rawMode);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[set-sync-mode] ERROR: ${message}`);
    process.exit(1);
  }
}
