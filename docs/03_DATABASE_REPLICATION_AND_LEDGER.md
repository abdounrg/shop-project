# 03 — Database Tier, WAL Replication, Failover & Cryptographic Ledger (`backend/database/`)

> **Tier:** Tier 3 — Replicated Relational Data Layer (`pg-1` at `10.10.30.21`, `pg-2` at `10.10.30.22`)  
> **Technologies:** PostgreSQL 16 (`postgres:16-alpine`) · Physical Streaming WAL · Replication Slots · `pg_promote()` · `pg_rewind` · `pgcrypto` (SHA-256 + Blowfish `bcrypt`) · `pg-healthd.py` (`:8008`)

---

## 1. Architectural Role & Isolation Rules (PDF §3, §4, §5)

- **Complete Zone Isolation:** `pg-1` and `pg-2` attach **exclusively** to `data_net` (`10.10.30.0/24`, `internal: true`). They publish **zero host ports** and have **no route** to `edge_net`, `app_net`, or the public internet.
- **Host-Based Authentication (`pg_hba.conf`):** Enforces `scram-sha-256` restricted strictly to `10.10.30.0/24`, with an explicit `host all all 0.0.0.0/0 reject` catch-all rule.
- **Anti-Split-Brain Restart Policy:** Both `pg-1` and `pg-2` set **`restart: "no"`** in `docker-compose.yml`. A crashed database server must **never** reboot unsupervised as a rogue Primary after its standby has been promoted.

---

## 2. Folder Structure (`backend/database/`)

```text
backend/database/
├── Dockerfile                  # postgres:16-alpine + python3/psycopg2 + curl + bash + CRLF sanitizer
├── postgresql.conf             # Identical config on pg-1 & pg-2 (wal_level=replica, wal_log_hints=on, hot_standby=on)
├── pg_hba.conf                 # Strict SCRAM-SHA-256 confined to 10.10.30.0/24
├── pg-healthd.py               # Epoch-fence-aware HTTP health sidecar on :8008 (/status, /primary, /standby)
├── entrypoint-primary.sh       # Anti-split-brain .fenced guard + checksummed initdb + schema/seed bootstrap
├── entrypoint-standby.sh       # Anti-split-brain .fenced guard + streaming pg_basebackup + standby.signal
├── seed_catalog.json           # Domain-neutral pluggable product & test-fixture catalogue (integer price_cents)
└── init/
    ├── 01-schema.sql           # Relational tables, CHECK constraints, and PL/pgSQL record_stock_movement()
    └── 02-seed.py              # Fast (<0.5s) role setup, 52 bcrypt(12) users, products & genesis ledger entries
```

---

## 3. Relational Schema & Integrity Constraints (`init/01-schema.sql`)

1. **`users`**: `id`, `username` (`UNIQUE`), `email` (`UNIQUE`), `display_name`, `password_hash` (`$2a$12$...`), `role` (`CHECK IN ('customer','admin')`).
2. **`products`**: `id`, `sku` (`UNIQUE`), `slug` (`UNIQUE`), `name`, `category`, `price_cents` (`INT CHECK >= 0`), **`stock` (`INT CHECK >= 0`)**, `is_archived`, metadata.
   - *Kernel-level non-negative guarantee:* Even if application code had a bug, PostgreSQL's `CHECK (stock >= 0)` constraint makes negative stock physically impossible to commit.
3. **`cart_items`**: Composite `PRIMARY KEY (user_id, product_id)`, `quantity` (`CHECK BETWEEN 1 AND 99`).
4. **`orders`**: `id`, `order_number` (`UNIQUE`), `user_id`, `idempotency_key` (`UUID`), `request_hash`, `status` (`'processing'|'confirmed'|'cancelled'`), `total_cents`, `served_by`, `accepted_by_db` (`INET DEFAULT inet_server_addr()`), `commit_lsn`, **`UNIQUE (user_id, idempotency_key)`**.
5. **`order_items`**: Composite `PRIMARY KEY (order_id, product_id)`, snapshotted `product_sku`, `product_name`, `unit_price_cents`, `quantity`.
6. **`stock_ledger`** *(Cryptographic Double-Entry Inventory Ledger)*:
   - Columns: `seq BIGSERIAL PK`, `product_id`, `delta INT CHECK (<> 0)`, `balance_after INT CHECK (>= 0)`, `reason`, `order_id`, `prev_hash`, `entry_hash`, `created_at`.

---

## 4. Cryptographic SHA-256 Hash-Chained `stock_ledger`

Instead of naive `UPDATE products SET stock = stock - qty`, every inventory movement (`seed`, `order`, `restock`, `adjust`, `cancel`) invokes the PL/pgSQL function `record_stock_movement()`:

1. Acquires transaction-scoped advisory lock `pg_advisory_xact_lock(9001)` to serialize chain-tip hash reads cleanly at commit time.
2. Reads `prev_hash` from the latest `seq` row (or `'GENESIS'` for `seq = 1`).
3. Computes:
   $$\text{entry\_hash} = \text{SHA-256}(\text{prev\_hash} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{product\_id} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{delta} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{balance\_after} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{reason} \mathbin{\Vert} \text{":"} \mathbin{\Vert} \text{order\_id})$$
4. **Mathematical Conservation Invariants Verified by `/api/admin/audit` & `t4_invariants_and_durability.mjs`:**
   - **I1:** $\forall p \in \text{products},\; p.\text{stock} \ge 0$
   - **I2:** $\forall p \in \text{products},\; p.\text{stock} = \sum \text{stock\_ledger}.\text{delta} = \text{latest}(\text{balance\_after})$
   - **I3:** $\forall o \in \text{confirmed orders},\; o.\text{total\_cents} = \sum (\text{quantity} \times \text{unit\_price\_cents})$
   - **I4:** Every row `seq = 1..N` in `stock_ledger` satisfies exact SHA-256 linkage from `'GENESIS'` to tip.
   - **I5:** Primary and Hot Standby produce identical MD5 state fingerprints and identical ledger tip hashes.

---

## 5. Streaming Replication, Epoch Fencing & `pg_rewind` Lifecycle

### A. Initial Bootstrap (`pg-1` Primary → `pg-2` Hot Standby)
- `pg-1` initializes with `--data-checksums` and `wal_log_hints = on` (both mandatory prerequisites for `pg_rewind`), creates physical replication slot `pg2_slot`, and seeds `seed_catalog.json`.
- `pg-2` waits for `http://10.10.30.21:8008/primary` (`200 OK`), runs `pg_basebackup -h 10.10.30.21 -U replicator -D "$PGDATA" -Fp -Xs -P -R -S pg2_slot` (creating modern PostgreSQL 16 `standby.signal` — never deprecated `recovery.conf`), and begins streaming WAL continuously.

### B. Epoch-Fenced Failover (`scripts/ops/promote-standby.mjs`)
When `pg-1` fails:
1. **Degraded Read-Only Survival:** `app-1` and `app-2` immediately serve 100% of reads (catalogue, login, cart view, order history) from Hot Standby `pg-2` while returning clean RFC 9457 `503` (`Retry-After: 3`) on writes.
2. **STONITH / Epoch Fence:** `promote-standby.mjs` stops `pg-1` and writes `/var/lib/postgresql/data/.fenced` onto `pg-1`'s persistent volume.
   - If `.fenced` exists, `pg-healthd.py` returns `503 {"fenced": true}` on all endpoints AND `entrypoint-primary.sh` **refuses to boot PostgreSQL** even if someone runs `docker start pg-1`!
3. **Promotion (`Timeline 1 → 2`):** Executes `SELECT pg_promote(wait => true, wait_seconds => 15)` on `pg-2`, verifies `pg_is_in_recovery() == false` and `timeline_id == 2`, creates `pg1_slot`, and confirms write traffic automatically resumes through the Edge VIP in < 2 seconds.

### C. Zero-Wipe Bidirectional Rejoin (`scripts/ops/rejoin-old-primary.mjs`)
Instead of deleting `pg-1`'s disk and re-copying gigabytes of data:
1. Runs an isolated one-shot container on `pg1_data` with `listen_addresses=''` (zero TCP ports open) to cleanly finish local crash recovery if `pg-1` died via `SIGKILL`.
2. Executes `pg_rewind --target-pgdata="$PGDATA" --source-server="host=10.10.30.22 ..."` to rewind any diverged WAL blocks back to the Timeline 1→2 fork point.
3. Writes `standby.signal` + `primary_conninfo` pointing to `10.10.30.22` (`pg1_slot`), removes `.fenced`, boots `pg-1`, and verifies `pg_stat_replication` on `pg-2` shows `state = 'streaming'`.

### D. Live Async vs Sync Replication Toggle (`scripts/ops/set-sync-mode.mjs`)
Toggles `ALTER SYSTEM SET synchronous_standby_names = '*'` (`sync`, strict `RPO = 0` with standby flush wait) vs `''` (`async`, lowest write latency) and runs `SELECT pg_reload_conf()` live without restarting PostgreSQL.
