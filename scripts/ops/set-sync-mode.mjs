#!/usr/bin/env node
/**
 * set-sync-mode.mjs — Live Zero-Restart Toggle Between Async & Sync WAL Replication
 *
 * Usage:
 *   node scripts/ops/set-sync-mode.mjs async|sync
 */

import { execFileSync } from 'node:child_process';

const mode = (process.argv[2] ?? '').toLowerCase();
const DB_NAME = process.env.POSTGRES_DB ?? 'shop';

function docker(args, allowFail = false) {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    if (allowFail) return '';
    throw err;
  }
}

export function setSyncMode(targetMode) {
  if (targetMode !== 'async' && targetMode !== 'sync') {
    throw new Error("Usage: set-sync-mode <async|sync>");
  }

  let primaryNode = null;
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

  console.log(`[set-sync-mode] Primary '${primaryNode}' reloaded -> mode=${targetMode.toUpperCase()} (${verify})`);
  return { primaryNode, mode: targetMode, verify };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('set-sync-mode.mjs')) {
  try {
    setSyncMode(mode);
  } catch (err) {
    console.error(`[set-sync-mode] ERROR: ${err.message}`);
    process.exit(1);
  }
}
