# PostgreSQL 16 Implementation & Complete Teacher Testing Guide

> **Module:** M1-RSE — Systems & Network Administration (University of Algiers 1)  
> **Scope:** Complete reference on how PostgreSQL 16 (Primary + Hot Standby WAL Replication + SHA-256 Ledger) is implemented and how to test **every single requirement and scenario** from the teacher's assignment PDF.

---

## Part 1 — How the Database Is Implemented in PostgreSQL 16 (`backend/database/`)

### 1.1 Database Topology & Security Architecture

The Tier-3 data layer consists of two PostgreSQL 16 (`postgres:16-alpine`) nodes deployed on a completely isolated internal Docker bridge network (`data_net`, `10.10.30.0/24`, `internal: true`):

| Node | Static IP (`data_net`) | Host Ports | Restart Policy | Initial Role | Sidecar Health Port |
|---|---|---|---|---|---|
| `pg-1` | `10.10.30.21:5432` | None (isolated) | `"no"` | Primary (`pg_is_in_recovery() = f`) | `:8008` (`pg-healthd.py`) |
| `pg-2` | `10.10.30.22:5432` | None (isolated) | `"no"` | Hot Standby (`pg_is_in_recovery() = t`) | `:8008` (`pg-healthd.py`) |

Key security and reliability mechanisms:

1. **Strict Zone Isolation (`docker-compose.yml` & `backend/database/pg_hba.conf`):**
   - Neither `pg-1` nor `pg-2` publishes any port to the Windows host, and neither connects to `edge_net` or `app_net`. Only `app-1` (`10.10.30.11`) and `app-2` (`10.10.30.12`) can reach `data_net`.
   - `pg_hba.conf` restricts TCP access exclusively to `10.10.30.0/24` using `scram-sha-256` for `shop_app`, `postgres`, and `replicator`, ending with an explicit catch-all deny rule (`host all all 0.0.0.0/0 reject`). Local Unix-socket connections inside the container use `trust` for `pg-healthd.py` and administrative `psql` checks.
2. **Anti-Split-Brain Restart Policy (`restart: "no"` + `.fenced`):**
   - Both `pg-1` and `pg-2` have `restart: "no"` in `docker-compose.yml` so a crashed Primary never restarts automatically without operator fencing/reconciliation.
   - `pg-healthd.py` listens on `:8008` (`/status`, `/primary`, `/standby`). If `/var/lib/postgresql/data/.fenced` exists, `pg-healthd.py` returns HTTP `503` (`"fenced": true`) on all routes, and `entrypoint-primary.sh` / `entrypoint-standby.sh` refuse to start PostgreSQL.
3. **Replication & `pg_rewind` Configuration (`backend/database/postgresql.conf`):**
   - Identical `postgresql.conf` on both nodes so roles can swap bidirectionally:
     - `fsync = on`, `synchronous_commit = on`, `full_page_writes = on`
     - `wal_level = replica`, `wal_log_hints = on` (mandatory for `pg_rewind` without wiping disk), `max_wal_senders = 10`, `max_replication_slots = 10`, `max_slot_wal_keep_size = 1GB`, `wal_keep_size = 256MB`
     - `hot_standby = on`, `hot_standby_feedback = on`, `max_standby_streaming_delay = 15s`
     - Kernel blackhole protection: `tcp_keepalives_idle = 5`, `tcp_keepalives_interval = 2`, `tcp_keepalives_count = 3`

---

### 1.2 Automatic Initialization, Schema, Seeding & Replication

When you run `docker compose up -d --build` on empty volumes (`pg1_data`, `pg2_data`), the containers automatically execute the full database setup:

1. **`pg-1` (`backend/database/entrypoint-primary.sh`):**
   - Starts `pg-healthd.py` on `:8008`.
   - Checks for `$PGDATA/.fenced` (aborts if fenced).
   - Runs `initdb` with `--encoding=UTF8`, `--locale=C`, `--data-checksums` (required alongside `wal_log_hints = on` for `pg_rewind`), and `--auth-host=scram-sha-256`.
   - Boots a temporary local-only PostgreSQL server (`-c listen_addresses=''`), creates database `shop`, applies `backend/database/init/01-schema.sql`, and executes `backend/database/init/02-seed.py`.
   - Cleanly stops the temporary server (`pg_ctl -m fast -w stop`) and starts PostgreSQL normally on `*:5432`.

2. **Schema & Integrity Constraints (`backend/database/init/01-schema.sql`):**
   - Enables `pgcrypto` (`CREATE EXTENSION IF NOT EXISTS pgcrypto;`).
   - **`users`**: `id`, `username` (`UNIQUE`), `email` (`UNIQUE`), `display_name`, `password_hash`, `role` (`CHECK (role IN ('customer', 'admin'))`).
   - **`products`**: `id`, `sku` (`UNIQUE`), `slug` (`UNIQUE`), `name`, `category`, `price_cents` (`CHECK >= 0`), `previous_price_cents`, `stock` (`INT NOT NULL CHECK (stock >= 0)`), `rating`, `tag`, `is_archived`, plus gallery/details JSONB columns.
   - **`cart_items`**: composite primary key `(user_id, product_id)`, `quantity` (`CHECK (quantity BETWEEN 1 AND 99)`).
   - **`orders`**: `id`, `order_number` (`UNIQUE`), `user_id`, `idempotency_key` (`UUID`), `request_hash`, `status`, `total_cents`, `fulfillment_json`, `status_history_json`, `served_by`, `accepted_by_db` (`INET DEFAULT COALESCE(inet_server_addr(), '127.0.0.1'::inet)`), `commit_lsn`, and **`UNIQUE (user_id, idempotency_key)`** for atomic idempotency claims.
   - **`order_items`**: composite primary key `(order_id, product_id)`, snapshotted `product_sku`, `product_name`, `quantity`, `unit_price_cents`.
   - **`product_reviews`** & **`support_tickets`**: verified-purchase reviews and customer support requests.
   - **`stock_ledger`** & **`record_stock_movement(...)`**: append-only double-entry inventory log (`seq`, `product_id`, `delta`, `balance_after`, `reason`, `order_id`, `prev_hash`, `entry_hash`). `record_stock_movement()` acquires `pg_advisory_xact_lock(9001)`, reads the latest `entry_hash` (or `'GENESIS'` for `seq = 1`), and stores `encode(digest(v_payload, 'sha256'), 'hex')`.

3. **Seeding (`backend/database/init/02-seed.py` & `backend/database/seed_catalog.json`):**
   - Creates/updates PostgreSQL roles `replicator` (`WITH REPLICATION LOGIN`) and least-privilege `shop_app` (grants `SELECT, INSERT, UPDATE, DELETE` on tables, `USAGE, SELECT` on sequences, and `EXECUTE` on `record_stock_movement`).
   - Seeds 52 `bcrypt` (`gen_salt('bf', 12)`) accounts: `admin@pixeljinx.com` (`admin`), `player@pixeljinx.com` (`customer`), and `user01@pixeljinx.com`..`user50@pixeljinx.com` (`customer`).
   - Seeds 21 storefront products plus 4 lab test fixtures (`RACE-10`, `LAST-1`, `ZERO-0`, `BULK-500`) and appends each seeded product's `'seed'` entry into `stock_ledger` so `products.stock = SUM(stock_ledger.delta)` holds from `t = 0`.
   - Creates the physical replication slot `pg2_slot`.

4. **`pg-2` (`backend/database/entrypoint-standby.sh`):**
   - Polls `http://10.10.30.21:8008/primary` until `pg-1` is ready (`200 OK`).
   - Runs `pg_basebackup -h 10.10.30.21 -p 5432 -U replicator -D "$PGDATA" -Fp -Xs -P -R -S pg2_slot` (creating PostgreSQL 16 `standby.signal` and `postgresql.auto.conf` with `application_name=pg-2` and `primary_slot_name='pg2_slot'`).
   - Starts `pg-2` in Hot Standby mode streaming WAL continuously from `pg-1`.

**Commands to perform a clean database initialization and watch the logs:**

```powershell
cd "c:\Users\abdou\OneDrive\Desktop\project tp012"

# Clean slate (deletes pg1_data and pg2_data volumes and rebuilds)
docker compose down -v --remove-orphans
docker compose up -d --build

# Inspect Primary & Standby bootstrap logs
docker logs pg-1
docker logs pg-2
```

---

### 1.3 Manual PostgreSQL Commands (`psql` Shell, Migrations & Inspection Queries)

#### Connect directly to PostgreSQL inside the containers

```powershell
# Connect to pg-1 (Initial Primary)
docker exec -it pg-1 psql -U postgres -d shop

# Connect to pg-2 (Initial Hot Standby)
docker exec -it pg-2 psql -U postgres -d shop
```

#### Verify role & replication status from PowerShell or `psql`

```powershell
# Check recovery state (f = Primary, t = Standby) on both nodes
docker exec -u postgres pg-1 psql -d shop -c "SELECT inet_server_addr() AS ip, pg_is_in_recovery() AS in_recovery, (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline;"
docker exec -u postgres pg-2 psql -d shop -c "SELECT inet_server_addr() AS ip, pg_is_in_recovery() AS in_recovery, (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline;"

# Inspect active streaming replication on Primary (pg-1)
docker exec -u postgres pg-1 psql -d shop -c "SELECT application_name, client_addr, state, sync_state, sent_lsn, write_lsn, flush_lsn, replay_lsn, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS lag_bytes FROM pg_stat_replication;"

# Inspect WAL receiver on Standby (pg-2)
docker exec -u postgres pg-2 psql -d shop -c "SELECT status, sender_host, slot_name, received_lsn, latest_end_lsn FROM pg_stat_wal_receiver;"
```

#### Inspect schema, constraints, orders, stock, and SHA-256 ledger manually

Inside `docker exec -it pg-1 psql -U postgres -d shop`:

```sql
-- List all tables and inspect key constraints
\dt
\d products
\d orders
\d stock_ledger

-- Inspect seeded users & roles
SELECT id, username, email, role FROM users ORDER BY id LIMIT 10;

-- Inspect remaining stock vs. sum of ledger deltas (must match 100%)
SELECT p.id, p.sku, p.stock AS current_stock,
       COALESCE(SUM(l.delta), 0) AS ledger_sum,
       (p.stock = COALESCE(SUM(l.delta), 0)) AS balanced
FROM products p
LEFT JOIN stock_ledger l ON l.product_id = p.id
GROUP BY p.id, p.sku, p.stock
ORDER BY p.id;

-- Inspect SHA-256 hash chain linkage from GENESIS
SELECT seq, product_id, delta, balance_after, reason, order_id,
       left(prev_hash, 12) AS prev_12,
       left(entry_hash, 12) AS hash_12
FROM stock_ledger
ORDER BY seq
LIMIT 15;

-- Inspect placed orders with distributed provenance (app node, DB node, WAL LSN)
SELECT id, order_number, status, total_cents, served_by, accepted_by_db, commit_lsn, created_at
FROM orders
ORDER BY id DESC
LIMIT 10;
```

#### Prove PostgreSQL-level protections manually

```sql
-- 1) On Primary (pg-1): verify CHECK (stock >= 0) rejects negative stock
BEGIN;
UPDATE products SET stock = -1 WHERE sku = 'ELDEN-RING';
-- Expected: ERROR: new row for relation "products" violates check constraint "products_stock_check"
ROLLBACK;

-- 2) On Standby (pg-2): verify read-only standby rejects direct writes
UPDATE products SET stock = 999 WHERE sku = 'ELDEN-RING';
-- Expected: ERROR: cannot execute UPDATE in a read-only transaction
```

#### Manual schema & migration application (if ever needed on an existing DB volume)

Migrations in `backend/database/migrations/` are additive and idempotent. Always run them **only on the current writable Primary** (where `SELECT pg_is_in_recovery();` returns `f`) — streaming replication automatically propagates DDL/DML to the Standby:

```powershell
# Verify pg-1 is Primary (returns f), then apply migrations in order
docker exec -u postgres pg-1 psql -d shop -Atc "SELECT pg_is_in_recovery();"
docker exec -u postgres pg-1 psql -d shop -v ON_ERROR_STOP=1 -f /usr/local/share/pixel-jinx/001_fulfillment_order_lifecycle.sql
docker exec -u postgres pg-1 psql -d shop -v ON_ERROR_STOP=1 -f /usr/local/share/pixel-jinx/002_verified_reviews.sql
docker exec -u postgres pg-1 psql -d shop -v ON_ERROR_STOP=1 -f /usr/local/share/pixel-jinx/003_customer_support.sql
```

If you ever need to manually apply `01-schema.sql` and `02-seed.py` inside a running container on an empty `shop` database:

```powershell
docker exec -u postgres pg-1 psql -v ON_ERROR_STOP=1 -d shop -f /docker-entrypoint-initdb.d/01-schema.sql
docker exec -u postgres pg-1 python3 /docker-entrypoint-initdb.d/02-seed.py
```

---

## Part 2 — Complete Step-by-Step Guide to Test Everything the Teacher Said

All TypeScript CLI and test commands run natively on **Node.js 22** with zero build step using:
`node --experimental-strip-types --no-warnings=ExperimentalWarning ...`

### Step 0 — Start the 9-Container Cluster & Verify Health

```powershell
cd "c:\Users\abdou\OneDrive\Desktop\project tp012"
docker compose up -d --build
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
```

**Expected result:**
- `Cluster Mode : READ_WRITE`
- `lb-1` is `VRRP MASTER (VIP 10.10.10.100)` and `lb-2` is `VRRP BACKUP`
- `web-1`, `web-2`, `app-1`, `app-2` are all `UP`
- `pg-1` (`10.10.30.21`) is `PRIMARY` (TL `1`) and `pg-2` (`10.10.30.22`) is `STANDBY` (TL `1`, `0` lag)
- Browser URLs:
  - Storefront: `http://localhost:8080`
  - HAProxy `lb-1` Stats: `http://localhost:8404`
  - HAProxy `lb-2` Stats: `http://localhost:8405`

---

### Test 1 — Multi-Tier Architecture & 3-Zone Network Segmentation (PDF §3)

Show that the 3 tiers are strictly isolated across `edge_net` (`10.10.10.0/24`), `app_net` (`10.10.20.0/24`, `internal: true`), and `data_net` (`10.10.30.0/24`, `internal: true`):

```powershell
docker network ls
docker network inspect pixel-jinx_edge_net pixel-jinx_app_net pixel-jinx_data_net
```

Prove `web-1` (Tier 1) has **no network path** to `pg-1` (`10.10.30.21`) or `app-1` (`10.10.20.11`):

```powershell
docker exec web-1 ip -4 addr show
docker exec web-1 curl -sS --max-time 2 http://10.10.30.21:8008/status
# Expected: exit code 28 / connection timed out (web-1 is strictly confined to edge_net)
```

---

### Test 2 — Authentication (Auto Role Check), Cart, Orders, Idempotency & Stock >= 0 (PDF §4)

1. **Browser UI — Unified Login with Automatic Role Detection (`http://localhost:8080/#account`):**
   - Sign in with **Customer**: `player@pixeljinx.com` / `Player123!` -> system automatically recognizes `role: "customer"`, merges any guest bag items, and routes to the storefront. Add items, complete checkout, and inspect `#orders` (shows `Served by`, `DB Primary`, `WAL LSN`).
   - Sign out, then sign in on the same form with **Admin**: `admin@pixeljinx.com` / `JinxAdmin123!` -> system automatically recognizes `role: "admin"` and opens the Admin Workspace (`#admin`).

2. **CLI Interoperability & Duplicate Order Prevention (`Idempotency-Key`):**

```powershell
# Run twice with the exact same UUID Idempotency-Key:
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts order --user user01 --sku BULK-500 --qty 1 --key 11111111-2222-4333-8444-555555555555
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts order --user user01 --sku BULK-500 --qty 1 --key 11111111-2222-4333-8444-555555555555
```

- **Expected result:** 1st call returns `HTTP 201 Created` (`idempotent_replayed=false`); 2nd call returns `HTTP 200 OK` (`idempotent_replayed=true`) with the exact same order and **zero extra stock deduction**.
- **In the UI:** Open `#cart` with an item in the bag and click **"Lab Proof: Fire 2× Simultaneous Submit"** to demonstrate the same behavior live from the browser.

3. **25-Request Concurrent Idempotency Storm (`t6`):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t6_idempotency_storm.ts
```

- **Expected result:** `1 × 201 Created`, `24 × 200 Idempotent-Replayed`, 1 order created, stock deducted once, plus `HTTP 422` when the same key is reused with altered items.

4. **50-Client Stock Race / Negative-Stock Prevention (`t5`):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t5_stock_race.ts
```

- **Expected result:** 50 buyers race simultaneously on `RACE-10` (stock = `10`) -> exact `10 × 201 Created`, `40 × 409 Conflict`, final stock = `0` (never negative), `0` Postgres deadlocks.

---

### Test 3 — Extracting & Displaying Placed Orders + Remaining Stock (PDF §4)

- **In the Browser UI:** Sign in as `admin@pixeljinx.com` / `JinxAdmin123!` -> open **Ledger & Audit** in the Admin sidebar -> verify `INVARIANTS: PASS`, remaining stock vs. ledger balance per SKU, all placed orders with DB provenance, and click **Export CSV** or **Export JSON**.
- **From the CLI:**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export csv --out audit.csv
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export json --out audit.json
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export md --out audit.md
```

---

### Test 4 — Normal Load Distribution & Gray-Failure `leastconn` Proof (PDF §5 Scenario 3)

1. **Automated Test (`t3` — Normal Distribution + `650ms tc netem` Gray Failure):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t3_load_distribution_and_gray_failure.ts
```

- **Expected result:** Verifies balanced distribution across `web-1`/`web-2` (`roundrobin`) and `app-1`/`app-2` (`leastconn`), then injects `650ms` network delay on `app-1` under concurrent load and proves `leastconn` shifts traffic to healthy `app-2`.

2. **Interactive UI & Header Check:**
   - Sign in as Admin -> open the **Live Architecture X-Ray & NOC Drawer** (`Ctrl+J` or top-right status pill) -> click **"Fire 8× Load-Balancer Burst"** to watch requests distribute across `app-1` and `app-2` while reads hit `pg-2 (standby)`.

---

### Test 5 — Application Server & Load Balancer Failure Resilience (PDF §5 Scenario 1)

1. **Automated 4-Fault Suite (`t1`):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t1_app_resilience.ts
```

2. **Manual Live Demonstrations (run one fault at a time while browsing `http://localhost:8080` and watching `http://localhost:8404`):**

```powershell
# 5A) Silent freeze of app-1 (cgroup freeze — zero TCP RST packets)
docker pause app-1
# Observe http://localhost:8404 mark app-1 DOWN within ~3s; store keeps working on app-2!
docker unpause app-1

# 5B) Hard crash of app-1
docker kill app-1
# HAProxy retries & routes transparently to app-2
docker start app-1

# 5C) Zone partition (app-1 cut off from data_net)
docker exec app-1 iptables -I OUTPUT -d 10.10.30.0/24 -j DROP
# /health/ready on app-1 returns 503; HAProxy isolates app-1 while app-2 serves traffic
docker exec app-1 iptables -D OUTPUT -d 10.10.30.0/24 -j DROP

# 5D) Primary Load Balancer crash (Unicast VRRP VIP takeover)
docker kill lb-1
# lb-2 claims VIP 10.10.10.100 via Gratuitous ARP; http://localhost:8080 stays online!
docker start lb-1
```

---

### Test 6 — Primary Database Outage, Failover Strategy & `pg_rewind` Rejoin (PDF §5 Scenario 2)

1. **Manual Step-by-Step Live Failover & Rejoin:**

```powershell
# Step A: Kill the Primary database (pg-1)
docker kill pg-1
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
```

- **Observe on `http://localhost:8080`:** The amber **Degraded Read-Only Mode Banner** appears automatically. Login, Catalogue, and My Orders remain **100% operational (`HTTP 200`)** served from Hot Standby `pg-2` (`X-DB-Route: standby-degraded`), while checkout returns clean RFC 9457 `HTTP 503` (`Retry-After: 3`).

```powershell
# Step B: Execute epoch-fenced promotion of pg-2 -> New Primary (Timeline 1 -> 2)
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts pg-2 pg-1
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
```

- **Observe:** `pg-1` is fenced (`.fenced` lock written), `pg-2` is promoted to `PRIMARY (TL 2)`, `app-1` and `app-2` switch writes automatically in `< 2s` **without restarting**, and checkout works immediately.

```powershell
# Step C: Re-attach old primary pg-1 as Hot Standby via pg_rewind (zero disk wipe!)
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts pg-1 pg-2
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
```

- **Observe:** `pg-2` is `PRIMARY (TL 2)` and `pg-1` is `STANDBY (TL 2)` streaming WAL.
- *(Optional: to switch `pg-1` back to `PRIMARY` and `pg-2` to `STANDBY`, simply run the reverse swap:)*

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts pg-1 pg-2
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts pg-2 pg-1
```

2. **Live Async vs Sync Replication Mode Toggle & Automated Failover/RPO Test (`t2`):**

```powershell
# Toggle synchronous vs asynchronous replication live without restarting PostgreSQL
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts sync
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts async

# Run automated DB failover + Async vs Sync RPO/latency benchmark
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t2_db_failover_and_rpo.ts
```

---

### Test 7 — Cross-Node Consistency, Ledger Invariants & Durability (PDF §5)

```powershell
# Verify invariants I1..I5 on both pg-1 and pg-2 + docker compose down/up volume durability
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t4_invariants_and_durability.ts
```

**Run ALL 6 automated experiments together and generate report evidence (`docs/evidence/<UTC_TIMESTAMP>/`):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/run-all.ts
```

This generates CSV request traces, SVG scatter timeline charts (`t1_app_resilience.svg`, `t2_db_failover.svg`, `t3_load_and_gray_failure.svg`), and `SUMMARY.md` with real measured RTO, RPO, p50/p95 latencies, and pass/fail tables.

**Or run the interactive 8-stage live defense walkthrough (pauses on `Enter` between stages):**

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/demo.ts
```
