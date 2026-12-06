import pg from 'pg';
import type { Response } from 'express';
import { config, type DbNodeConfig } from './config.js';
import { ProblemError } from './problem.js';
import { metrics } from './metrics.js';

const { Pool } = pg;

export interface PgHealthStatus {
  node_id: string;
  ip: string;
  reachable: boolean;
  in_recovery: boolean | null;
  role: 'primary' | 'standby' | 'fenced' | 'offline';
  timeline_id: number | null;
  wal_lsn: string | null;
  receive_lsn?: string | null;
  replay_lag_bytes: number | null;
  replay_lag_ms: number | null;
  sync_mode: string | null;
  replicas?: Array<Record<string, unknown>>;
  fenced: boolean;
  last_checked_utc: string;
  latency_ms: number;
}

export interface LbNodeTelemetry {
  id: string;
  host: string;
  reachable: boolean;
  vip_active_guess: boolean;
  frontend_stot: number;
  backends: Array<{
    pool: string;
    server: string;
    status: string;
    scur: number;
    stot: number;
    check_status: string;
  }>;
}

export type ClusterMode = 'read_write' | 'degraded_read_only' | 'offline';

export interface DbRouteMeta {
  nodeIp: string;
  nodeId: string;
  role: 'primary' | 'standby';
  route:
    | 'primary-write'
    | 'standby'
    | 'standby-lsn-ok'
    | 'primary-lsn-guard'
    | 'primary-only'
    | 'standby-degraded';
  lsn?: string | null;
  mode: ClusterMode;
}

const LSN_REGEX = /^[0-9A-Fa-f]{1,8}\/[0-9A-Fa-f]{1,8}$/;

class TopologyManager {
  private readonly pools = new Map<string, pg.Pool>();
  private readonly statuses = new Map<string, PgHealthStatus>();
  private lbTelemetry: LbNodeTelemetry[] = [];
  private timer: NodeJS.Timeout | null = null;
  private refreshing = false;

  constructor() {
    for (const node of config.dbNodes) {
      this.pools.set(node.host, this.createPool(node));
      this.statuses.set(node.host, {
        node_id: node.id,
        ip: node.host,
        reachable: false,
        in_recovery: null,
        role: 'offline',
        timeline_id: null,
        wal_lsn: null,
        replay_lag_bytes: null,
        replay_lag_ms: null,
        sync_mode: null,
        fenced: false,
        last_checked_utc: new Date().toISOString(),
        latency_ms: 0,
      });
    }
  }

  private createPool(node: DbNodeConfig): pg.Pool {
    const pool = new Pool({
      host: node.host,
      port: node.port,
      database: config.dbName,
      user: config.dbUser,
      password: config.dbPassword,
      max: 24,
      idleTimeoutMillis: 12000,
      connectionTimeoutMillis: 1800,
      query_timeout: 5000,
      statement_timeout: 5000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 2000,
      application_name: config.appId,
    });
    pool.on('connect', (client) => {
      // Enforce low TCP socket timeout on blackholed/paused peers
      const stream = (client as unknown as { connection?: { stream?: { setKeepAlive?: (e: boolean, d: number) => void } } }).connection?.stream;
      if (stream?.setKeepAlive) {
        stream.setKeepAlive(true, 2000);
      }
    });
    pool.on('error', () => {
      // Prevent unhandled pool background errors when a DB container is killed/paused
    });
    return pool;
  }

  private evictPool(node: DbNodeConfig): void {
    const old = this.pools.get(node.host);
    this.pools.set(node.host, this.createPool(node));
    if (old) {
      old.end().catch(() => undefined);
    }
  }

  start(): void {
    void this.refreshTopology();
    this.timer = setInterval(() => {
      void this.refreshTopology();
    }, config.watcherIntervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.all(
      Array.from(this.pools.values()).map((p) => p.end().catch(() => undefined)),
    );
  }

  async refreshTopology(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      await Promise.all([
        ...config.dbNodes.map((node) => this.probeDbNode(node)),
        this.probeLoadBalancers(),
      ]);
    } finally {
      this.refreshing = false;
    }
  }

  private async probeDbNode(node: DbNodeConfig): Promise<void> {
    const prev = this.statuses.get(node.host);
    const t0 = performance.now();
    try {
      const resp = await fetch(`http://${node.host}:${node.healthPort}/status`, {
        signal: AbortSignal.timeout(600),
      });
      const latency = Math.round((performance.now() - t0) * 10) / 10;
      const body = (await resp.json()) as Partial<PgHealthStatus>;
      const next: PgHealthStatus = {
        node_id: body.node_id ?? node.id,
        ip: node.host,
        reachable: Boolean(body.reachable) && !body.fenced,
        in_recovery: body.in_recovery ?? null,
        role: body.fenced
          ? 'fenced'
          : body.reachable
            ? body.in_recovery
              ? 'standby'
              : 'primary'
            : 'offline',
        timeline_id: body.timeline_id ?? null,
        wal_lsn: body.wal_lsn ?? null,
        receive_lsn: body.receive_lsn ?? null,
        replay_lag_bytes: body.replay_lag_bytes ?? null,
        replay_lag_ms: body.replay_lag_ms ?? null,
        sync_mode: body.sync_mode ?? null,
        replicas: body.replicas ?? [],
        fenced: Boolean(body.fenced),
        last_checked_utc: new Date().toISOString(),
        latency_ms: latency,
      };
      this.statuses.set(node.host, next);

      // Immediately evict stale TCP sockets if node dropped, fenced, or swapped role!
      if (
        prev &&
        ((prev.reachable && !next.reachable) ||
          prev.role !== next.role ||
          (!prev.fenced && next.fenced))
      ) {
        this.evictPool(node);
      }
    } catch {
      const latency = Math.round((performance.now() - t0) * 10) / 10;
      this.statuses.set(node.host, {
        node_id: node.id,
        ip: node.host,
        reachable: false,
        in_recovery: null,
        role: 'offline',
        timeline_id: null,
        wal_lsn: null,
        replay_lag_bytes: null,
        replay_lag_ms: null,
        sync_mode: null,
        fenced: false,
        last_checked_utc: new Date().toISOString(),
        latency_ms: latency,
      });
      if (prev?.reachable) {
        this.evictPool(node);
      }
    }
  }

  private async probeLoadBalancers(): Promise<void> {
    const results: LbNodeTelemetry[] = await Promise.all(
      config.lbNodes.map(async (lb) => {
        try {
          const resp = await fetch(`http://${lb.host}:${lb.port}/;csv;norefresh`, {
            signal: AbortSignal.timeout(500),
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const csv = await resp.text();
          const lines = csv.trim().split('\n');
          const headers = lines[0].replace(/^#\s*/, '').split(',');
          const idxPx = headers.indexOf('pxname');
          const idxSv = headers.indexOf('svname');
          const idxStatus = headers.indexOf('status');
          const idxScur = headers.indexOf('scur');
          const idxStot = headers.indexOf('stot');
          const idxChk = headers.indexOf('check_status');

          let frontendStot = 0;
          const backends: LbNodeTelemetry['backends'] = [];

          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',');
            if (cols.length < 10) continue;
            const px = cols[idxPx];
            const sv = cols[idxSv];
            if (px === 'http_in' && sv === 'FRONTEND') {
              frontendStot = Number(cols[idxStot] ?? 0);
            } else if (
              (px === 'app_pool' || px === 'web_pool') &&
              sv !== 'FRONTEND' &&
              sv !== 'BACKEND'
            ) {
              backends.push({
                pool: px,
                server: sv,
                status: cols[idxStatus] ?? 'UNKNOWN',
                scur: Number(cols[idxScur] ?? 0),
                stot: Number(cols[idxStot] ?? 0),
                check_status: cols[idxChk] ?? '',
              });
            }
          }

          return {
            id: lb.id,
            host: lb.host,
            reachable: true,
            vip_active_guess: false,
            frontend_stot: frontendStot,
            backends,
          };
        } catch {
          return {
            id: lb.id,
            host: lb.host,
            reachable: false,
            vip_active_guess: false,
            frontend_stot: 0,
            backends: [],
          };
        }
      }),
    );

    // Master VRRP priority: lb-1 holds VIP whenever lb-1 is reachable, else lb-2
    const lb1 = results.find((r) => r.id === 'lb-1');
    const lb2 = results.find((r) => r.id === 'lb-2');
    if (lb1?.reachable) lb1.vip_active_guess = true;
    else if (lb2?.reachable) lb2.vip_active_guess = true;

    this.lbTelemetry = results;
  }

  getPrimaryStatus(): PgHealthStatus | undefined {
    return Array.from(this.statuses.values()).find(
      (s) => s.reachable && !s.fenced && s.role === 'primary',
    );
  }

  getStandbyStatus(): PgHealthStatus | undefined {
    return Array.from(this.statuses.values()).find(
      (s) => s.reachable && !s.fenced && s.role === 'standby',
    );
  }

  getClusterMode(): ClusterMode {
    if (this.getPrimaryStatus()) return 'read_write';
    if (this.getStandbyStatus()) return 'degraded_read_only';
    return 'offline';
  }

  async checkReadinessLive(): Promise<{ ready: boolean; mode: ClusterMode }> {
    // Live probe with tight timeout so iptables DROP on data_net trips /health/ready immediately
    await Promise.all(config.dbNodes.map((n) => this.probeDbNode(n)));
    const mode = this.getClusterMode();
    return { ready: mode !== 'offline', mode };
  }

  getTelemetrySnapshot() {
    const dbList = config.dbNodes.map((n) => this.statuses.get(n.host)!);
    const primary = this.getPrimaryStatus();
    const standby = this.getStandbyStatus();
    const mode = this.getClusterMode();

    let lagBytes = standby?.replay_lag_bytes ?? 0;
    if (primary?.replicas?.length) {
      const repLag = Number(primary.replicas[0].lag_bytes ?? 0);
      if (repLag > lagBytes) lagBytes = repLag;
    }

    return {
      app_node: config.appId,
      mode,
      primary_node: primary ? { id: primary.node_id, ip: primary.ip, timeline_id: primary.timeline_id, wal_lsn: primary.wal_lsn, sync_mode: primary.sync_mode } : null,
      standby_node: standby ? { id: standby.node_id, ip: standby.ip, timeline_id: standby.timeline_id, wal_lsn: standby.wal_lsn, replay_lag_bytes: lagBytes, replay_lag_ms: standby.replay_lag_ms ?? 0 } : null,
      replication_lag_bytes: standby ? lagBytes : null,
      replication_lag_ms: standby ? (standby.replay_lag_ms ?? 0) : null,
      db_nodes: dbList,
      lb_nodes: this.lbTelemetry,
      pools: Array.from(this.pools.entries()).map(([host, pool]) => ({
        host,
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
      })),
      server_time_utc: new Date().toISOString(),
    };
  }

  getPrometheusGauges(): string[] {
    const mode = this.getClusterMode();
    const writable = mode === 'read_write' ? 1 : 0;
    const standby = this.getStandbyStatus();
    const lag = standby?.replay_lag_bytes ?? -1;
    const poolLines = [
      '# HELP shop_db_pool_connections Active and idle PostgreSQL pool connections',
      '# TYPE shop_db_pool_connections gauge',
    ];
    for (const [host, pool] of this.pools.entries()) {
      poolLines.push(
        `shop_db_pool_connections{app="${config.appId}",db="${host}",state="total"} ${pool.totalCount}`,
      );
      poolLines.push(
        `shop_db_pool_connections{app="${config.appId}",db="${host}",state="idle"} ${pool.idleCount}`,
      );
    }
    return [
      `# HELP shop_cluster_writable 1 if an unfenced primary DB is writable, 0 if degraded read-only or offline\n# TYPE shop_cluster_writable gauge\nshop_cluster_writable{app="${config.appId}"} ${writable}`,
      `# HELP shop_replication_lag_bytes PostgreSQL WAL replay lag in bytes (-1 if no standby)\n# TYPE shop_replication_lag_bytes gauge\nshop_replication_lag_bytes{app="${config.appId}"} ${lag}`,
      poolLines.join('\n'),
    ];
  }

  applyTelemetryHeaders(res: Response, meta: DbRouteMeta, writeLsn?: string | null): void {
    res.setHeader('X-App-Instance', config.appId);
    res.setHeader('X-DB-Node', `${meta.nodeId} (${meta.nodeIp})`);
    res.setHeader('X-DB-IP', meta.nodeIp);
    res.setHeader('X-DB-Role', meta.role);
    res.setHeader('X-DB-Route', meta.route);
    res.setHeader(
      'X-System-Mode',
      meta.mode === 'degraded_read_only' ? 'degraded-read-only' : 'read-write',
    );
    if (meta.lsn) res.setHeader('X-DB-LSN', meta.lsn);
    if (writeLsn) res.setHeader('X-Write-LSN', writeLsn);
  }

  async withWriteClient<T>(
    res: Response,
    fn: (client: pg.PoolClient) => Promise<{ result: T; writeLsn?: string | null }>,
  ): Promise<T> {
    let primary = this.getPrimaryStatus();
    if (!primary) {
      // Force immediate probe in case pg_promote() finished < 1s ago
      await Promise.all(config.dbNodes.map((n) => this.probeDbNode(n)));
      primary = this.getPrimaryStatus();
    }
    if (!primary) {
      metrics.checkoutOutcomes.inc({ outcome: 'read_only' });
      res.setHeader('X-System-Mode', 'degraded-read-only');
      throw new ProblemError(
        503,
        'urn:shop:read-only-mode',
        'Primary Database Offline — Read-Only Degraded Mode',
        'Primary database is currently offline. Catalogue browsing and order history remain available via Hot Standby; checkout and mutations resume automatically upon standby promotion.',
        {
          headers: { 'Retry-After': '3' },
          extra: { mode: 'degraded_read_only' },
        },
      );
    }

    const pool = this.pools.get(primary.ip)!;
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch {
      await this.refreshTopology();
      res.setHeader('X-System-Mode', 'degraded-read-only');
      throw new ProblemError(
        503,
        'urn:shop:read-only-mode',
        'Primary Database Unreachable — Read-Only Degraded Mode',
        'Primary database connection failed during failover transition. Retry in a few seconds.',
        {
          headers: { 'Retry-After': '2' },
          extra: { mode: 'degraded_read_only' },
        },
      );
    }

    try {
      // Double-guard against stale primary role before issuing writes
      const roleCheck = await client.query<{ in_recovery: boolean }>(
        'SELECT pg_is_in_recovery() AS in_recovery',
      );
      if (roleCheck.rows[0]?.in_recovery) {
        await this.refreshTopology();
        throw new ProblemError(
          503,
          'urn:shop:read-only-mode',
          'Database Node In Recovery',
          'Target database node is currently in hot-standby recovery mode.',
          { headers: { 'Retry-After': '2' }, extra: { mode: 'degraded_read_only' } },
        );
      }

      const { result, writeLsn } = await fn(client);
      let finalLsn = writeLsn;
      if (!finalLsn) {
        const lsnRes = await client.query<{ lsn: string }>(
          'SELECT pg_current_wal_lsn()::text AS lsn',
        );
        finalLsn = lsnRes.rows[0]?.lsn ?? null;
      }

      const meta: DbRouteMeta = {
        nodeIp: primary.ip,
        nodeId: primary.node_id,
        role: 'primary',
        route: 'primary-write',
        lsn: finalLsn,
        mode: 'read_write',
      };
      metrics.dbRoutes.inc({ route: meta.route, db: primary.node_id });
      this.applyTelemetryHeaders(res, meta, finalLsn);
      return result;
    } finally {
      client.release();
    }
  }

  async withReadClient<T>(
    res: Response,
    minLsnHeader: string | undefined,
    fn: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    let primary = this.getPrimaryStatus();
    let standby = this.getStandbyStatus();
    if (!primary && !standby) {
      await Promise.all(config.dbNodes.map((n) => this.probeDbNode(n)));
      primary = this.getPrimaryStatus();
      standby = this.getStandbyStatus();
    }

    const mode = this.getClusterMode();
    const minLsn =
      minLsnHeader && LSN_REGEX.test(minLsnHeader.trim())
        ? minLsnHeader.trim()
        : undefined;

    // 1. Prefer Hot Standby with WAL LSN Causal Read-Your-Writes Watermark
    if (standby) {
      const standbyPool = this.pools.get(standby.ip)!;
      let client: pg.PoolClient | null = null;
      try {
        client = await standbyPool.connect();
        if (!minLsn) {
          const lsnRes = await client.query<{ lsn: string | null }>(
            'SELECT COALESCE(pg_last_wal_replay_lsn(), pg_last_wal_receive_lsn())::text AS lsn',
          );
          const result = await fn(client);
          const route: DbRouteMeta['route'] =
            mode === 'degraded_read_only' ? 'standby-degraded' : 'standby';
          const meta: DbRouteMeta = {
            nodeIp: standby.ip,
            nodeId: standby.node_id,
            role: 'standby',
            route,
            lsn: lsnRes.rows[0]?.lsn ?? standby.wal_lsn,
            mode,
          };
          metrics.dbRoutes.inc({ route, db: standby.node_id });
          this.applyTelemetryHeaders(res, meta);
          return result;
        }

        // Causal LSN check: has Standby replayed up to client's last write LSN?
        const chk = await client.query<{ caught_up: boolean; lsn: string | null }>(
          `SELECT
             (COALESCE(pg_last_wal_replay_lsn(), '0/0'::pg_lsn) >= $1::pg_lsn) AS caught_up,
             COALESCE(pg_last_wal_replay_lsn(), pg_last_wal_receive_lsn())::text AS lsn`,
          [minLsn],
        );
        const caughtUp = Boolean(chk.rows[0]?.caught_up);
        const replayLsn = chk.rows[0]?.lsn ?? standby.wal_lsn;

        if (caughtUp || !primary) {
          const result = await fn(client);
          const route: DbRouteMeta['route'] =
            mode === 'degraded_read_only' ? 'standby-degraded' : 'standby-lsn-ok';
          const meta: DbRouteMeta = {
            nodeIp: standby.ip,
            nodeId: standby.node_id,
            role: 'standby',
            route,
            lsn: replayLsn,
            mode,
          };
          metrics.dbRoutes.inc({ route, db: standby.node_id });
          this.applyTelemetryHeaders(res, meta);
          return result;
        }
        // Standby lags behind client's X-Min-LSN AND Primary is up -> fall through to Primary!
      } catch (err) {
        if (err instanceof ProblemError) throw err;
        // Standby failed mid-read: refresh topology and fall back to Primary if available
        void this.refreshTopology();
      } finally {
        if (client) client.release();
      }

      // Causal or failover fallback to Primary
      if (primary) {
        const primaryPool = this.pools.get(primary.ip)!;
        const pClient = await primaryPool.connect();
        try {
          const lsnRes = await pClient.query<{ lsn: string }>(
            'SELECT pg_current_wal_lsn()::text AS lsn',
          );
          const result = await fn(pClient);
          const fallbackRoute: DbRouteMeta['route'] = minLsn
            ? 'primary-lsn-guard'
            : 'primary-only';
          const meta: DbRouteMeta = {
            nodeIp: primary.ip,
            nodeId: primary.node_id,
            role: 'primary',
            route: fallbackRoute,
            lsn: lsnRes.rows[0]?.lsn ?? primary.wal_lsn,
            mode: 'read_write',
          };
          metrics.dbRoutes.inc({ route: meta.route, db: primary.node_id });
          this.applyTelemetryHeaders(res, meta);
          return result;
        } finally {
          pClient.release();
        }
      }
    }

    // 2. No Standby online -> serve read from Primary
    if (primary) {
      const primaryPool = this.pools.get(primary.ip)!;
      const pClient = await primaryPool.connect();
      try {
        const lsnRes = await pClient.query<{ lsn: string }>(
          'SELECT pg_current_wal_lsn()::text AS lsn',
        );
        const result = await fn(pClient);
        const meta: DbRouteMeta = {
          nodeIp: primary.ip,
          nodeId: primary.node_id,
          role: 'primary',
          route: 'primary-only',
          lsn: lsnRes.rows[0]?.lsn ?? primary.wal_lsn,
          mode: 'read_write',
        };
        metrics.dbRoutes.inc({ route: meta.route, db: primary.node_id });
        this.applyTelemetryHeaders(res, meta);
        return result;
      } finally {
        pClient.release();
      }
    }

    throw new ProblemError(
      503,
      'urn:shop:database-unreachable',
      'Database Tier Unreachable',
      'This application server cannot reach either primary or standby database nodes.',
      { headers: { 'Retry-After': '2' }, extra: { mode: 'offline' } },
    );
  }
}

export const dbTopology = new TopologyManager();
