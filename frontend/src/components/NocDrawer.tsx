import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Lock,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api } from '../services/api-client';
import type { AuditReport } from '../types';
import { formatTime } from '../utils/format';

export function HopPipelineCard() {
  const { latestHop } = useStore();

  if (!latestHop) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#14131a] p-3.5 text-[11px] text-[#9b95a3]">
        Interact with any product, bag item, or probe button to inspect its
        real-time 4-hop distributed packet trace.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-pink-500/25 bg-gradient-to-br from-[#1b1623] via-[#141319] to-[#13151f] p-3.5 shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-pink-500/20 border border-pink-400/30 font-mono text-[9.5px] text-pink-200 font-semibold">
            {latestHop.method} {latestHop.path}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] font-semibold ${
              latestHop.status < 300
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                : latestHop.status === 503
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-400/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-400/30'
            }`}
          >
            HTTP {latestHop.status}
          </span>
          {latestHop.replayed && (
            <span className="px-1.5 py-0.5 rounded bg-purple-500/20 border border-purple-400/40 font-mono text-[9px] text-purple-200">
              IDEMPOTENT REPLAY
            </span>
          )}
        </div>
        <span className="font-mono text-[9.5px] text-[#9791a1]">
          {latestHop.durationMs} ms ·{' '}
          {latestHop.requestId ? latestHop.requestId.slice(0, 8) : 'local'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center text-[10.5px]">
        <div className="rounded-lg border border-white/10 bg-black/30 p-2.5">
          <div className="text-[8.5px] uppercase tracking-wider text-[#8e8897] mb-0.5">
            1. Edge VIP (10.10.10.100)
          </div>
          <div className="font-mono font-semibold text-pink-300 flex items-center justify-between">
            <span>LB: {latestHop.lbNode ?? 'direct'}</span>
            <ArrowRight className="w-3 h-3 text-white/35 hidden sm:inline" />
          </div>
          <div className="text-[9px] text-[#857f8e] font-mono truncate">
            {latestHop.edgeRouter ? 'via edge-router .254' : 'Unicast VRRP'}
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-black/30 p-2.5">
          <div className="text-[8.5px] uppercase tracking-wider text-[#8e8897] mb-0.5">
            2. App Fabric (10.10.20.0/24)
          </div>
          <div className="font-mono font-semibold text-purple-300 flex items-center justify-between">
            <span>App: {latestHop.appNode ?? 'n/a'}</span>
            <ArrowRight className="w-3 h-3 text-white/35 hidden sm:inline" />
          </div>
          <div className="text-[9px] text-[#857f8e] font-mono">
            Stateless Express · {latestHop.durationMs}ms
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-black/30 p-2.5">
          <div className="text-[8.5px] uppercase tracking-wider text-[#8e8897] mb-0.5">
            3. Data Zone (10.10.30.0/24)
          </div>
          <div className="font-mono font-semibold text-cyan-300 truncate">
            {latestHop.dbNode ?? 'no-db-hop'}{' '}
            {latestHop.dbRole ? `(${latestHop.dbRole})` : ''}
          </div>
          <div className="text-[9px] text-[#857f8e] font-mono truncate">
            {latestHop.dbRoute ?? 'cached'} · LSN {latestHop.dbLsn ?? '—'}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TopologyMatrixView() {
  const { telemetry, fireBurstProbe, backendConnected } = useStore();
  const [probing, setProbing] = useState(false);

  const handleBurst = async () => {
    setProbing(true);
    try {
      await fireBurstProbe();
    } finally {
      setProbing(false);
    }
  };

  if (!telemetry || !backendConnected) {
    return (
      <div className="rounded-xl border border-dashed border-white/15 bg-[#131218] p-6 text-center text-[11px] text-[#9b95a3]">
        Waiting for live cluster telemetry from{' '}
        <code className="font-mono text-pink-300">/api/system/telemetry</code>…
      </div>
    );
  }

  // Merge HAProxy backend observations from active LB
  const activeLb =
    telemetry.lb_nodes.find((l) => l.vip_active_guess && l.reachable) ??
    telemetry.lb_nodes.find((l) => l.reachable);
  const webPool =
    activeLb?.backends.filter((b) => b.pool === 'web_pool') ?? [];
  const appPool =
    activeLb?.backends.filter((b) => b.pool === 'app_pool') ?? [];

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[10.5px]">
          <span
            className={`px-2 py-0.5 rounded-full font-mono text-[9.5px] font-semibold border ${
              telemetry.mode === 'read_write'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                : 'bg-amber-500/15 text-amber-200 border-amber-400/40'
            }`}
          >
            MODE: {telemetry.mode.toUpperCase()}
          </span>
          {telemetry.replication_lag_bytes !== null && (
            <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 font-mono text-[9.5px] text-[#c8c2d0]">
              WAL Lag: {telemetry.replication_lag_bytes} B (
              {telemetry.replication_lag_ms ?? 0} ms)
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={probing}
          onClick={handleBurst}
          className="px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-pink-500/25 to-purple-500/25 hover:from-pink-500/40 hover:to-purple-500/40 border border-pink-400/35 text-pink-100 text-[10px] font-semibold cursor-pointer transition-all flex items-center gap-1.5"
        >
          <Zap className={`w-3.5 h-3.5 ${probing ? 'animate-pulse' : ''}`} />
          {probing ? 'Probing Cluster…' : 'Fire 8× Load-Balancer Burst'}
        </button>
      </div>

      {/* ZONE 1: edge_net 10.10.10.0/24 */}
      <div className="rounded-xl border border-white/10 bg-[#141319] p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[9px] font-mono uppercase tracking-wider text-pink-300 font-semibold flex items-center gap-1.5">
            <Network className="w-3.5 h-3.5" />
            Zone 1 · edge_net (10.10.10.0/24) · VRRP VIP 10.10.10.100
          </span>
          <span className="text-[8.5px] font-mono text-[#868090]">
            DMZ / Ingress &amp; Stateless Web
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
          {telemetry.lb_nodes.map((lb) => (
            <div
              key={lb.id}
              className={`rounded-lg p-2.5 border ${
                !lb.reachable
                  ? 'border-rose-500/35 bg-rose-950/20'
                  : lb.vip_active_guess
                    ? 'border-emerald-400/35 bg-emerald-950/15'
                    : 'border-white/10 bg-black/25'
              }`}
            >
              <div className="flex items-center justify-between font-mono font-semibold">
                <span className="text-white">{lb.id}</span>
                <span
                  className={`text-[8.5px] px-1.5 py-0.2 rounded ${
                    !lb.reachable
                      ? 'bg-rose-500/25 text-rose-200'
                      : lb.vip_active_guess
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/10 text-[#b9b3c2]'
                  }`}
                >
                  {!lb.reachable
                    ? 'DOWN'
                    : lb.vip_active_guess
                      ? 'VRRP MASTER'
                      : 'VRRP BACKUP'}
                </span>
              </div>
              <div className="text-[9px] font-mono text-[#8f8998] mt-1">
                10.10.10.{lb.id === 'lb-1' ? '2' : '3'} · reqs:{' '}
                {lb.frontend_stot}
              </div>
            </div>
          ))}

          {(['web-1', 'web-2'] as const).map((wid, idx) => {
            const stat = webPool.find((b) => b.server === wid);
            const up = !stat || stat.status.startsWith('UP');
            return (
              <div
                key={wid}
                className={`rounded-lg p-2.5 border ${
                  up
                    ? 'border-white/10 bg-black/25'
                    : 'border-rose-500/35 bg-rose-950/20'
                }`}
              >
                <div className="flex items-center justify-between font-mono font-semibold">
                  <span className="text-white">{wid}</span>
                  <span
                    className={`text-[8.5px] px-1.5 rounded ${
                      up
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/25 text-rose-200'
                    }`}
                  >
                    {stat?.status ?? 'UP'}
                  </span>
                </div>
                <div className="text-[9px] font-mono text-[#8f8998] mt-1">
                  10.10.10.{11 + idx} · nginx · {stat?.stot ?? 0} hits
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ZONE 2: app_net 10.10.20.0/24 */}
      <div className="rounded-xl border border-white/10 bg-[#141319] p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[9px] font-mono uppercase tracking-wider text-purple-300 font-semibold flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5" />
            Zone 2 · app_net (10.10.20.0/24 · internal) · HAProxy leastconn
          </span>
          <span className="text-[8.5px] font-mono text-[#868090]">
            Stateless Express.js Tier
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
          {(['app-1', 'app-2'] as const).map((aid, idx) => {
            const stat = appPool.find((b) => b.server === aid);
            const up = !stat || stat.status.startsWith('UP');
            return (
              <div
                key={aid}
                className={`rounded-lg p-2.5 border ${
                  up
                    ? 'border-purple-400/25 bg-black/25'
                    : 'border-rose-500/35 bg-rose-950/20'
                }`}
              >
                <div className="flex items-center justify-between font-mono font-semibold">
                  <span className="text-white">
                    {aid}{' '}
                    {telemetry.app_node === aid && (
                      <span className="text-[8px] text-purple-300 font-normal">
                        (answering)
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[8.5px] px-1.5 rounded ${
                      up
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/25 text-rose-200'
                    }`}
                  >
                    {stat?.status ?? 'UP'}
                  </span>
                </div>
                <div className="text-[9px] font-mono text-[#8f8998] mt-1 flex items-center justify-between">
                  <span>10.10.20.{11 + idx} / 10.10.30.{11 + idx}</span>
                  <span>
                    active: {stat?.scur ?? 0} · total: {stat?.stot ?? 0}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ZONE 3: data_net 10.10.30.0/24 */}
      <div className="rounded-xl border border-white/10 bg-[#141319] p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[9px] font-mono uppercase tracking-wider text-cyan-300 font-semibold flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" />
            Zone 3 · data_net (10.10.30.0/24 · isolated) · Physical WAL Streaming
          </span>
          <span className="text-[8.5px] font-mono text-[#868090]">
            PostgreSQL 16 + pg-healthd
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
          {telemetry.db_nodes.map((db) => {
            const isPrimary = db.role === 'primary';
            const isStandby = db.role === 'standby';
            const isFenced = db.fenced || db.role === 'fenced';
            return (
              <div
                key={db.node_id}
                className={`rounded-lg p-2.5 border ${
                  isFenced
                    ? 'border-rose-500/45 bg-rose-950/25'
                    : !db.reachable
                      ? 'border-amber-500/35 bg-amber-950/15'
                      : isPrimary
                        ? 'border-emerald-400/35 bg-emerald-950/15'
                        : 'border-cyan-400/30 bg-cyan-950/15'
                }`}
              >
                <div className="flex items-center justify-between font-mono font-semibold">
                  <span className="text-white">
                    {db.node_id} ({db.ip})
                  </span>
                  <span
                    className={`text-[8.5px] px-1.5 py-0.5 rounded uppercase ${
                      isFenced
                        ? 'bg-rose-500/30 text-rose-200'
                        : !db.reachable
                          ? 'bg-amber-500/25 text-amber-200'
                          : isPrimary
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-cyan-500/20 text-cyan-200'
                    }`}
                  >
                    {isFenced
                      ? 'FENCED (.fenced)'
                      : !db.reachable
                        ? 'OFFLINE'
                        : isPrimary
                          ? `PRIMARY (${db.sync_mode ?? 'async'})`
                          : 'HOT STANDBY'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1 mt-2 pt-1.5 border-t border-white/10 font-mono text-[9px] text-[#b4aec0]">
                  <div>
                    <span className="text-[#7e7888] block text-[8px]">
                      TIMELINE
                    </span>
                    TL {db.timeline_id ?? '—'}
                  </div>
                  <div>
                    <span className="text-[#7e7888] block text-[8px]">
                      WAL LSN
                    </span>
                    {db.wal_lsn ?? '—'}
                  </div>
                  <div>
                    <span className="text-[#7e7888] block text-[8px]">
                      {isStandby ? 'REPLAY LAG' : 'PROBE RTT'}
                    </span>
                    {isStandby
                      ? `${db.replay_lag_bytes ?? 0} B`
                      : `${db.latency_ms} ms`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function AuditReconciliationView() {
  const { user, auditReport, refreshAdminData, cents, navigate, pushToast } =
    useStore();
  const [localAudit, setLocalAudit] = useState<AuditReport | null>(auditReport);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (auditReport) setLocalAudit(auditReport);
  }, [auditReport]);

  const loadAudit = async () => {
    if (user?.role !== 'admin') return;
    setLoading(true);
    try {
      const rep = await api.getAuditReport();
      setLocalAudit(rep);
      void refreshAdminData();
    } catch {
      pushToast('Failed to load reconciliation audit', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user?.role === 'admin' && !localAudit) {
      void loadAudit();
    }
  }, [user]);

  if (user?.role !== 'admin') {
    return (
      <div className="rounded-xl border border-white/10 bg-[#14131a] p-6 text-center space-y-3">
        <Lock className="w-7 h-7 text-pink-400 mx-auto" />
        <div className="text-[13px] font-semibold text-white">
          Administrator Privilege Required for Ledger Reconciliation
        </div>
        <p className="text-[11px] text-[#9b95a4] max-w-md mx-auto">
          Sign in with the store administrator account (
          <code className="font-mono text-pink-300">admin@pixeljinx.com</code>)
          to inspect the SHA-256 hash-chained{' '}
          <code className="font-mono">stock_ledger</code>, verify conservation
          invariants, and export CSV/JSON reconciliation reports.
        </p>
        <button
          type="button"
          onClick={() => navigate('account')}
          className="primary-button !min-h-[38px] !text-[11px]"
        >
          Open Sign In <span>→</span>
        </button>
      </div>
    );
  }

  const rep = localAudit;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-mono text-[10px] font-bold border ${
              rep?.status === 'PASS'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                : 'bg-rose-500/20 text-rose-200 border-rose-400/40'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            INVARIANTS: {rep?.status ?? 'LOADING'}
          </span>
          {rep && (
            <span className="text-[9.5px] font-mono text-[#958fa0] truncate max-w-[260px]">
              SHA-256 Tip: {rep.ledger.tip_hash.slice(0, 16)}… (
              {rep.ledger.total_entries} entries)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAudit}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[10px] text-white cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
            />
            Verify Now
          </button>
          <button
            type="button"
            onClick={() =>
              api
                .downloadAuditExport('csv')
                .then(() => pushToast('Exported CSV reconciliation report'))
                .catch(() => pushToast('CSV export failed', 'error'))
            }
            className="px-2.5 py-1.5 rounded-lg border border-pink-400/35 bg-pink-500/15 hover:bg-pink-500/25 text-[10px] text-pink-100 font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() =>
              api
                .downloadAuditExport('json')
                .then(() => pushToast('Exported JSON reconciliation report'))
                .catch(() => pushToast('JSON export failed', 'error'))
            }
            className="px-2.5 py-1.5 rounded-lg border border-purple-400/35 bg-purple-500/15 hover:bg-purple-500/25 text-[10px] text-purple-100 font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      {rep && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
            {[
              ['I1: Stock ≥ 0', rep.invariants.I1_no_negative_stock],
              ['I2: Stock == Σ Ledger', rep.invariants.I2_stock_equals_ledger_sum],
              ['I3: Order Totals Exact', rep.invariants.I3_order_totals_match_items],
              ['I4: SHA-256 Hash Chain', rep.invariants.I4_sha256_hash_chain_intact],
            ].map(([label, ok]) => (
              <div
                key={String(label)}
                className="rounded-lg border border-white/10 bg-[#14131a] p-2.5 flex items-center justify-between"
              >
                <span className="font-mono text-[#c8c2d1] text-[9.5px]">
                  {String(label)}
                </span>
                <CheckCircle2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    ok ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                />
              </div>
            ))}
          </div>

          {/* Remaining Stock vs Ledger Balance Table */}
          <div className="rounded-xl border border-white/10 bg-[#141319] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between">
              <span className="text-[9.5px] font-mono uppercase tracking-wider text-[#b7b0c2] font-semibold">
                Remaining Stock vs SHA-256 Ledger Balance ({rep.inventory.length}{' '}
                SKUs)
              </span>
              <span className="text-[9px] font-mono text-[#8d8797]">
                Total Remaining: {rep.summary.total_remaining_stock} · Sold:{' '}
                {rep.summary.total_units_sold}
              </span>
            </div>
            <div className="max-h-[240px] overflow-auto">
              <table className="w-full text-left border-collapse text-[10px]">
                <thead>
                  <tr className="border-b border-white/10 bg-[#191820] text-[8.5px] font-mono text-[#8e8897]">
                    <th className="py-2 px-3">SKU</th>
                    <th className="py-2 px-3">PRODUCT</th>
                    <th className="py-2 px-3">STOCK</th>
                    <th className="py-2 px-3">SOLD</th>
                    <th className="py-2 px-3">Σ LEDGER</th>
                    <th className="py-2 px-3">INVARIANT</th>
                  </tr>
                </thead>
                <tbody>
                  {rep.inventory.map((row) => (
                    <tr
                      key={row.product_id}
                      className="border-b border-white/5 hover:bg-white/[0.03]"
                    >
                      <td className="py-1.5 px-3 font-mono text-purple-300">
                        {row.sku}
                      </td>
                      <td className="py-1.5 px-3 text-white truncate max-w-[180px]">
                        {row.name}
                      </td>
                      <td className="py-1.5 px-3 font-mono">
                        {row.remaining_stock}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-[#a6a0b0]">
                        {row.units_sold}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-cyan-300">
                        {row.ledger_delta_sum}
                      </td>
                      <td className="py-1.5 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[8.5px] font-semibold ${
                            row.invariant_ok
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {row.invariant_ok ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Placed Orders + Distributed Provenance */}
          <div className="rounded-xl border border-white/10 bg-[#141319] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between">
              <span className="text-[9.5px] font-mono uppercase tracking-wider text-[#b7b0c2] font-semibold">
                Confirmed Orders &amp; WAL Provenance ({rep.orders.length})
              </span>
              <span className="text-[9px] font-mono text-pink-300">
                Total: {cents(rep.summary.total_revenue_cents)}
              </span>
            </div>
            <div className="max-h-[210px] overflow-auto">
              {rep.orders.length === 0 ? (
                <div className="p-5 text-center text-[10.5px] text-[#8d8797]">
                  No confirmed orders placed yet.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-[10px]">
                  <thead>
                    <tr className="border-b border-white/10 bg-[#191820] text-[8.5px] font-mono text-[#8e8897]">
                      <th className="py-2 px-3">ORDER</th>
                      <th className="py-2 px-3">CUSTOMER</th>
                      <th className="py-2 px-3">TOTAL</th>
                      <th className="py-2 px-3">APP NODE</th>
                      <th className="py-2 px-3">PRIMARY DB</th>
                      <th className="py-2 px-3">COMMIT LSN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rep.orders.map((ord) => (
                      <tr
                        key={ord.order_id}
                        className="border-b border-white/5 hover:bg-white/[0.03]"
                      >
                        <td className="py-1.5 px-3 font-mono text-pink-300">
                          {ord.order_number}
                        </td>
                        <td className="py-1.5 px-3 text-[#d7d1df]">
                          {ord.customer_email}
                        </td>
                        <td className="py-1.5 px-3 font-semibold text-white">
                          {cents(ord.total_cents)}
                        </td>
                        <td className="py-1.5 px-3 font-mono text-purple-300">
                          {ord.served_by}
                        </td>
                        <td className="py-1.5 px-3 font-mono text-cyan-300">
                          {ord.accepted_by_db}
                        </td>
                        <td className="py-1.5 px-3 font-mono text-[#9d97a8]">
                          {ord.commit_lsn ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function NocDrawer() {
  const { nocOpen, setNocOpen, hopHistory } = useStore();
  const [tab, setTab] = useState<'topology' | 'traces' | 'audit'>('topology');

  return (
    <AnimatePresence>
      {nocOpen && (
        <>
          <motion.div
            key="noc-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setNocOpen(false)}
            className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs"
          />
          <motion.aside
            key="noc-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            className="fixed top-0 right-0 bottom-0 z-[70] w-full max-w-[660px] bg-[#0e0d13] border-l border-white/15 shadow-[0_0_80px_rgba(0,0,0,0.85)] flex flex-col"
            dir="ltr"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-[#13121a]">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-pink-500/25 to-purple-600/25 border border-pink-400/35 grid place-items-center text-pink-300">
                  <Activity className="w-4 h-4" />
                </span>
                <div>
                  <div className="text-[9px] font-mono uppercase tracking-widest text-pink-300 font-semibold">
                    LIVE ARCHITECTURE X-RAY &amp; NOC
                  </div>
                  <h2 className="text-[15px] font-semibold text-white m-0">
                    3-Zone Topology · WAL LSN · Reconciliation
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setNocOpen(false)}
                className="w-8 h-8 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-white/80 grid place-items-center cursor-pointer"
                aria-label="Close NOC drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3.5 pb-2 border-b border-white/10 bg-[#111017] space-y-3">
              <HopPipelineCard />

              <div className="flex items-center gap-1.5">
                {(
                  [
                    ['topology', '3-Zone Topology Matrix'],
                    ['traces', `Request Hop Stream (${hopHistory.length})`],
                    ['audit', 'Ledger Reconciliation & Export'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`px-3 py-1.5 rounded-lg text-[10.5px] font-medium cursor-pointer transition-colors border ${
                      tab === id
                        ? 'bg-pink-500/20 text-pink-200 border-pink-400/40'
                        : 'bg-transparent text-[#9c96a6] border-transparent hover:bg-white/5'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {tab === 'topology' && <TopologyMatrixView />}

              {tab === 'traces' && (
                <div className="rounded-xl border border-white/10 bg-[#141319] overflow-hidden">
                  {hopHistory.length === 0 ? (
                    <div className="p-8 text-center text-[11px] text-[#8e8898]">
                      No HTTP requests captured in this session yet.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-[10px] font-mono">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#191820] text-[8.5px] text-[#8e8897]">
                          <th className="py-2 px-2.5">TIME</th>
                          <th className="py-2 px-2.5">REQUEST</th>
                          <th className="py-2 px-2.5">LB → APP</th>
                          <th className="py-2 px-2.5">DB ROUTE</th>
                          <th className="py-2 px-2.5">LSN</th>
                          <th className="py-2 px-2.5">RTT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hopHistory.map((h) => (
                          <tr
                            key={h.id}
                            className="border-b border-white/5 hover:bg-white/[0.03]"
                          >
                            <td className="py-1.5 px-2.5 text-[#888292]">
                              {formatTime(h.timestamp)}
                            </td>
                            <td className="py-1.5 px-2.5 text-white truncate max-w-[155px]">
                              <span
                                className={
                                  h.status < 300
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                                }
                              >
                                {h.status}
                              </span>{' '}
                              {h.method} {h.path}
                            </td>
                            <td className="py-1.5 px-2.5 text-purple-300">
                              {h.lbNode ?? '—'}→{h.appNode ?? '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-cyan-300">
                              {h.dbRoute ?? '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-[#a49eb0]">
                              {h.dbLsn ?? '—'}
                            </td>
                            <td className="py-1.5 px-2.5 text-[#c8c2d2]">
                              {h.durationMs}ms
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {tab === 'audit' && <AuditReconciliationView />}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
