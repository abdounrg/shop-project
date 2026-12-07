import { Router } from 'express';
import { config } from '../config.js';
import { dbTopology } from '../db.js';
import { metrics } from '../metrics.js';

export const systemRouter = Router();

systemRouter.get('/health/live', (_req, res) => {
  res.json({ status: 'ok', app_node: config.appId, ts: new Date().toISOString() });
});

// Readiness check used by HAProxy active Layer-7 probe (`GET /health/ready`):
// Returns 200 if AT LEAST ONE database node (Primary or Hot Standby) is reachable;
// Returns 503 ONLY when this app server is isolated from ALL database nodes (e.g. iptables partition on data_net),
// allowing HAProxy to isolate a partitioned app server while keeping both app servers UP in Read-Only mode during a Primary DB outage!
systemRouter.get('/health/ready', async (_req, res) => {
  const { ready, mode } = await dbTopology.checkReadinessLive();
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'isolated_from_data_net',
    app_node: config.appId,
    mode,
    ts: new Date().toISOString(),
  });
});

systemRouter.get('/metrics', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(metrics.renderAll(dbTopology.getPrometheusGauges()));
});

systemRouter.get('/api/system/telemetry', (_req, res) => {
  const snap = dbTopology.getTelemetrySnapshot();
  res.setHeader('X-App-Instance', config.appId);
  res.setHeader(
    'X-System-Mode',
    snap.mode === 'degraded_read_only' ? 'degraded-read-only' : 'read-write',
  );
  res.json(snap);
});

systemRouter.get('/api/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'Pixel Jinx Distributed Online Shopping Platform API',
      version: '3.0.0',
      description:
        'Stateless Tier-2 Express API featuring WAL LSN Causal Read-Your-Writes, Idempotency-Key deduplication, SHA-256 hash-chained stock_ledger, and RFC 9457 Problem Details.',
    },
    servers: [{ url: 'http://localhost:8080', description: 'Edge Router -> Unicast VRRP VIP (10.10.10.100)' }],
    paths: {
      '/health/live': { get: { summary: 'Process liveness check' } },
      '/health/ready': { get: { summary: 'Database fabric reachability check for HAProxy L7 healthchk' } },
      '/metrics': { get: { summary: 'OpenMetrics / Prometheus exposition' } },
      '/api/system/telemetry': { get: { summary: 'Live 3-tier topology, WAL LSN, replication lag & HAProxy stats' } },
      '/api/auth/register': { post: { summary: 'Register customer account (bcrypt cost 12 + HS256 JWT)' } },
      '/api/auth/login': { post: { summary: 'Authenticate customer or administrator (works in degraded read-only mode)' } },
      '/api/auth/me': { get: { summary: 'Current user profile and confirmed order count' } },
      '/api/auth/profile': { put: { summary: 'Update display name, email, and password' } },
      '/api/products': { get: { summary: 'List active catalogue with live remaining stock (causal LSN routed)' } },
      '/api/products/{idOrSku}': { get: { summary: 'Fetch product by numeric ID, SKU, or slug' } },
      '/api/cart': { get: { summary: 'Fetch server-backed shopping bag' } },
      '/api/cart/{productId}': {
        put: { summary: 'Idempotently set absolute item quantity (0..99)' },
        delete: { summary: 'Idempotently remove item from shopping bag' },
      },
      '/api/orders': {
        get: { summary: 'List authenticated customer confirmed orders with node & WAL provenance' },
        post: { summary: 'Deadlock-free, claim-first, SHA-256 hash-chained order confirmation (requires Idempotency-Key UUID header)' },
      },
      '/api/orders/delivery-fee': { get: { summary: 'Estimate delivery fee by Algerian wilaya code from Algiers' } },
      '/api/admin/orders': { get: { summary: 'List all confirmed orders across customers' } },
      '/api/admin/customers': { get: { summary: 'Customer directory with order totals' } },
      '/api/admin/products': { post: { summary: 'Create product and seed ledger balance' } },
      '/api/admin/products/{id}': {
        put: { summary: 'Update product and reconcile stock delta in ledger' },
        delete: { summary: 'Archive product while preserving historical orders and ledger conservation' },
      },
      '/api/admin/products/{id}/stock': { patch: { summary: 'Atomic stock adjustment recorded in hash-chained ledger' } },
      '/api/admin/audit': { get: { summary: 'Mathematical & SHA-256 cryptographic reconciliation audit (?format=json|csv)' } },
    },
  });
});
