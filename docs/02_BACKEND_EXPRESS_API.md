# 02 — Backend Application Tier Documentation (`backend/api/`)

> **Tier:** Tier 2 — Stateless Distributed Application Layer (`app-1` at `10.10.20.11` / `10.10.30.11`, `app-2` at `10.10.20.12` / `10.10.30.12`)  
> **Technologies:** Node.js 22 LTS · Express.js 4.21 · TypeScript 5.7 · `pg` (`node-postgres` Pool) · `bcryptjs` (cost 12) · `jsonwebtoken` (HS256)

---

## 1. Architectural Responsibilities (PDF §3 & §4)

Tier 2 processes all business logic while holding **zero local session or disk state**:
- Customer & administrator authentication (`bcrypt` cost 12 + stateless HS256 JWTs).
- Server-backed shopping cart management with idempotent absolute quantities.
- Deadlock-free, claim-first order validation against live stock and exact integer centime computation.
- Automatic Primary/Standby PostgreSQL connection pool management, dead-socket eviction, and WAL LSN causal read routing.
- RFC 9457 structured error responses (`application/problem+json`), OpenAPI 3.1 contract (`/api/openapi.json`), and Prometheus metrics (`/metrics`).

---

## 2. Folder Structure (`backend/api/`)

```text
backend/api/
├── Dockerfile                  # Multi-stage TS build -> node:22-alpine + iproute2-tc + iptables
├── package.json                # Express, pg, bcryptjs, jsonwebtoken, TypeScript
├── tsconfig.json               # NodeNext ES2022 strict TypeScript build
└── src/
    ├── index.ts                # Express bootstrap, X-Request-ID & timing headers, graceful SIGTERM drain
    ├── config.ts               # Environment-driven typed configuration (APP_ID, DB_NODES, LB_NODES, JWT_SECRET)
    ├── db.ts                   # TopologyManager: 1.0s health watcher, pool eviction, WAL LSN causal read/write routing
    ├── auth.ts                 # HS256 JWT middleware (requireAuth, requireAdmin) + /api/auth/* routes
    ├── problem.ts              # RFC 9457 ProblemError class & application/problem+json middleware
    ├── metrics.ts              # OpenMetrics / Prometheus counters & gauges
    └── routes/
        ├── catalog.ts          # GET /api/products, GET /api/products/:idOrSku
        ├── cart.ts             # GET /api/cart, PUT /api/cart/:productId, DELETE /api/cart/:productId
        ├── orders.ts           # GET /api/orders, POST /api/orders (8-step deadlock-free claim-first tx)
        ├── admin.ts            # Admin product CRUD, atomic stock adjust, customer/order lists, SHA-256 ledger audit
        └── system.ts           # /health/live, /health/ready, /metrics, /api/system/telemetry, /api/openapi.json
```

---

## 3. Deep Dive: Core Engineering Mechanisms

### A. 1-Second Async Topology Watcher & Dead TCP Socket Eviction (`src/db.ts`)
Standard connection pools wait for user traffic to hit broken TCP sockets after a database crash—causing 30–120 second hangs when a node freezes or blackholes packets.
- Every `1000ms`, `TopologyManager` probes `http://10.10.30.21:8008/status` (`pg-1`) and `http://10.10.30.22:8008/status` (`pg-2`) with a strict `600ms` timeout, plus HAProxy CSV stats on `10.10.20.2:8404` and `10.10.20.3:8404`.
- Whenever a DB node drops offline, becomes `.fenced`, or changes role (`standby → primary` during promotion), `evictPool()` **immediately destroys and replaces that node's `pg.Pool`** and sets TCP keepalives (`keepAliveInitialDelayMillis: 2000`, `connectionTimeoutMillis: 1800`, `statement_timeout: 5000`).
- **Result:** When `pg-2` is promoted to Primary, both `app-1` and `app-2` automatically discover the new Primary and resume writes in **< 1.5 seconds with zero container restarts**.

### B. Partition-Aware Readiness Probe (`GET /health/ready` in `src/routes/system.ts`)
- Returns **`200 OK`** if this app server can reach **at least one** database node (`pg-1` OR `pg-2`).
- Returns **`503 Service Unavailable`** ONLY when this app server cannot reach **any** database node.
- **Why this design is critical:**
  1. If `app-1` suffers a network partition from `data_net` (`iptables -I OUTPUT -d 10.10.30.0/24 -j DROP`), `app-1`'s `/health/ready` turns `503` within 1.5s and HAProxy isolates `app-1` while `app-2` serves 100% of traffic!
  2. Conversely, if Primary DB `pg-1` crashes, **both** `app-1` and `app-2` can still reach Hot Standby `pg-2`, so `/health/ready` stays `200 OK` and the entire storefront remains online in **Degraded Read-Only Mode**!

### C. Causal "Read-Your-Writes" Routing via PostgreSQL WAL LSN (`withReadClient`)
```text
Client GET + Header "X-Min-LSN: 0/16B9200"
         │
         ▼
Is Hot Standby healthy?
   ├── No  ──► Query Primary (`X-DB-Route: primary-only`)
   └── Yes ──► Has `X-Min-LSN` header?
                 ├── No  ──► Query Standby (`X-DB-Route: standby`)
                 └── Yes ──► Check `pg_last_wal_replay_lsn() >= '0/16B9200'::pg_lsn` on Standby
                               ├── True  ──► Query Standby (`X-DB-Route: standby-lsn-ok`)
                               └── False ──► Primary up?
                                               ├── Yes ──► Fallback to Primary (`X-DB-Route: primary-lsn-guard`)
                                               └── No  ──► Serve Standby degraded (`X-DB-Route: standby-degraded`)
```

### D. The 8-Step Deadlock-Free, Claim-First Checkout Transaction (`src/routes/orders.ts`)
`POST /api/orders` requires `Idempotency-Key: <uuid>` and `{ expected_items, expected_total_cents }`:
1. **Bounded Timeouts & Trace Correlation:** `BEGIN; SET LOCAL lock_timeout = '3s'; SET LOCAL statement_timeout = '5s'; SELECT set_config('application_name', $app_req_id, true);`
2. **Payload Hash:** `requestHash = SHA-256(canonical_json(expected_items, expected_total_cents))`.
3. **Atomic Idempotency Claim:**
   `INSERT INTO orders (..., status) VALUES (..., 'processing') ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id;`
   - In PostgreSQL, concurrent duplicate requests with the same `(user_id, idempotency_key)` automatically block on the winner's transaction XID until commit, then wake up with `0` rows returned:
     - Mismatched `request_hash` → **`422 Unprocessable Content`** (`urn:shop:idempotency-payload-mismatch`).
     - `status === 'confirmed'` → **`200 OK`** + header `Idempotent-Replayed: true` + original confirmed order JSON!
4. **Lock Cart Rows:** `SELECT product_id, quantity FROM cart_items WHERE user_id = $1 ORDER BY product_id ASC FOR UPDATE` (verifies bag is non-empty and matches `expected_items`, else `409 Conflict`).
5. **Global-Order Product Lock (Zero Deadlocks Possible):**
   `SELECT id, sku, name, icon, price_cents, stock FROM products WHERE id = ANY($1::bigint[]) ORDER BY id ASC FOR UPDATE;`
   Because every transaction locks products strictly in ascending `id` order, circular lock waits cannot occur (`0` deadlocks under 50-buyer contention).
6. **Validate Stock & Integer Total:** Checks `stock >= qty` for every SKU (else `ROLLBACK` + `409 urn:shop:out-of-stock`) and `SUM(qty * price_cents) === expected_total_cents` (else `ROLLBACK` + `409 urn:shop:price-changed`).
7. **Mutate & Hash-Chain Ledger:** Decrements `products.stock`, snapshots `order_items`, calls `record_stock_movement(pid, -qty, nextStock, 'order', orderId)`, deletes ordered items from `cart_items`, records `pg_current_wal_lsn()::text` into `orders.commit_lsn`, marks `status = 'confirmed'`, and `COMMIT`s.
8. **Respond:** Returns `201 Created` + `X-Write-LSN: <commit_lsn>`.

---

## 4. Complete HTTP API Reference

| Method & Path | Auth | DB Pool | Description |
|---|---|---|---|
| `GET /health/live` | Public | None | Process liveness probe (`200 OK`) |
| `GET /health/ready` | Public | Live probe | HAProxy L7 readiness probe (`200` if >=1 DB reachable, else `503`) |
| `GET /metrics` | Public | Memory | OpenMetrics / Prometheus telemetry |
| `GET /api/system/telemetry` | Public | Watcher | Full 3-zone topology, HAProxy stats, WAL LSNs & lag |
| `GET /api/openapi.json` | Public | None | OpenAPI 3.1 specification |
| `POST /api/auth/register` | Public | Write | Create customer (`bcrypt(12)` + HS256 JWT) |
| `POST /api/auth/login` | Public | **Read** | Sign in via email or username (works during Primary DB outage!) |
| `GET /api/auth/me` | Bearer | Read | Current user profile + confirmed order count |
| `PUT /api/auth/profile` | Bearer | Write | Update display name, email, or password |
| `GET /api/products` | Public | Read (LSN) | List active catalogue with live stock |
| `GET /api/products/:idOrSku` | Public | Read (LSN) | Fetch product by numeric ID, SKU, or slug |
| `GET /api/cart` | Bearer | Read (LSN) | Fetch server-backed shopping bag |
| `PUT /api/cart/:productId` | Bearer | Write | Idempotently set absolute item quantity (`0..99`) |
| `DELETE /api/cart/:productId` | Bearer | Write | Idempotently remove item from bag |
| `GET /api/orders` | Bearer | Read (LSN) | Authenticated user's confirmed orders + provenance |
| `POST /api/orders` | Bearer | Write | Confirm order (requires `Idempotency-Key` UUID header) |
| `GET /api/admin/orders` | Admin | Read (LSN) | All confirmed orders across customers |
| `GET /api/admin/customers` | Admin | Read (LSN) | Customer directory & spend totals |
| `POST /api/admin/products` | Admin | Write | Create product + `'seed'` ledger entry |
| `PUT /api/admin/products/:id` | Admin | Write | Update product + reconcile stock delta in ledger |
| `PATCH /api/admin/products/:id/stock` | Admin | Write | Atomic `+/-` stock delta recorded in `stock_ledger` |
| `DELETE /api/admin/products/:id` | Admin | Write | Archive product & reconcile ledger balance to `0` |
| `GET /api/admin/audit` | Admin | Read (LSN) | Full mathematical & SHA-256 ledger reconciliation (`?format=json\|csv`) |
