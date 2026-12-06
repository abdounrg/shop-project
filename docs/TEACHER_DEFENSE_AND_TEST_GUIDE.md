# What To Do Next — Teacher Defense & Live Test Playbook

Follow this exact step-by-step guide to start the platform on your machine, verify all 6 resilience scenarios before your presentation, and ace every live test your teacher asks for during the **M1-RSE Systems & Network Administration** defense.

---

## Step 1 — Before Your Defense (Setup on Your Laptop)

1. **Install & Open Docker Desktop** (make sure the Docker engine icon is green / running).
   - *Note:* When we built the project, `Node.js v22` was already installed on your Windows PC, and we compiled & verified `backend/api/`, `frontend/`, and `scripts/` with **zero TypeScript or build errors**. You only need **Docker Desktop** running to launch the 9-container cluster!
2. Open **PowerShell** (or Terminal / WSL2) in your project folder:
   ```powershell
   cd "c:\Users\abdou\OneDrive\Desktop\project tp012"
   ```
3. Build and launch all 9 containers across the 3 isolated networks:
   ```powershell
   docker compose up -d --build
   ```
4. Wait ~15 seconds for `pg-1` to seed and `pg-2` to complete `pg_basebackup`, then check cluster health:
   ```powershell
   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
   ```
   You should see:
   - `Cluster Mode : READ_WRITE`
   - `lb-1` as `VRRP MASTER (VIP 10.10.10.100)` and `lb-2` as `VRRP BACKUP`
   - `web-1`, `web-2`, `app-1`, `app-2` all `UP`
   - `pg-1` (`10.10.30.21`) as `PRIMARY` (Timeline `1`) and `pg-2` (`10.10.30.22`) as `STANDBY` (Timeline `1`, `0` bytes lag)

5. Open these 3 browser tabs ready for your teacher:
   - **Tab 1 (Storefront + Live NOC X-Ray):** `http://localhost:8080`
   - **Tab 2 (HAProxy `lb-1` Live Stats):** `http://localhost:8404`
   - **Tab 3 (HAProxy `lb-2` Live Stats):** `http://localhost:8405`

---

## Step 2 — Run the Automated Chaos & Evidence Suite Once Before Defense

Run this single command to automatically execute all 6 resilience, failover, concurrency, and durability experiments and generate real CSV logs, SVG timeline scatter charts, and Markdown tables inside `docs/evidence/<UTC_TIMESTAMP>/` (which you can paste directly into your PDF written report!):

```powershell
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/run-all.ts
```

It runs and verifies:
- **`t3_load_distribution_and_gray_failure.ts`** — Normal `roundrobin`/`leastconn` distribution + `650ms` `tc netem` gray-failure adaptive routing proof.
- **`t5_stock_race.ts`** — **50 concurrent buyers** racing on a barrier for `RACE-10` (stock = `10`) → proves exact **`10 × 201 Created`**, **`40 × 409 Conflict`**, final stock = `0`, `0` deadlocks.
- **`t6_idempotency_storm.ts`** — **25 simultaneous duplicate checkouts** with the same `Idempotency-Key` → proves **`1 × 201 Created`**, **`24 × 200 Idempotent-Replayed`**, stock deducted once, plus `422` on mutated payload.
- **`t1_app_resilience.ts`** — `docker kill app-1`, `docker pause app-1` (silent freeze), `iptables` `data_net` partition on `app-1`, and **`docker kill lb-1` Unicast VRRP VIP takeover**.
- **`t2_db_failover_and_rpo.ts`** — Primary DB crash → 100% read continuity on Hot Standby → epoch-fenced standby promotion (`TL 1 → TL 2`) → measured Write RTO → `pg_rewind` rejoin + Async vs Sync WAL latency comparison.
- **`t4_invariants_and_durability.ts`** — Verifies all 5 invariants (`I1..I5`) across both DB nodes + full `docker compose down && docker compose up -d` volume durability.

*(Tip: To reset the entire database back to clean initial stock right before presenting to the teacher, run `docker compose down -v` followed by `docker compose up -d --build`.)*

---

## Step 3 — Exact Commands When the Teacher Asks for Live Tests

You can either run our **interactive narrated demo script** (`node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/demo.ts`, pressing `Enter` at each stage) OR run whichever specific test the teacher asks for below:

### Test A — "Show me your network segmentation & normal load distribution" (PDF §3 & §5)
1. Show the 3 isolated subnets:
   ```powershell
   docker network ls
   docker network inspect pixel-jinx_edge_net pixel-jinx_app_net pixel-jinx_data_net
   ```
2. Sign in at `http://localhost:8080/#account` as Admin (`admin@pixeljinx.com` / `JinxAdmin123!`), then click the pulsing **`lb-1→app-1`** pill in the top header (or press `Ctrl+J`) to open the **Live Architecture X-Ray & NOC Drawer**.
3. Click **"Fire 8× Load-Balancer Burst"** inside the drawer — watch requests split across `app-1` and `app-2` while reads route to `pg-2 (standby)`!

### Test B — "Kill or freeze an Application Server (or Load Balancer!) and place an order" (PDF §5 Scenario 1)
1. **Hard crash or silent freeze `app-1`:**
   ```powershell
   docker pause app-1
   ```
   - Refresh `http://localhost:8404` (HAProxy stats): within ~3 seconds `app-1` turns **RED (`DOWN`)** via active `GET /health/ready` probing, and `on-marked-down shutdown-sessions` cuts hung sockets!
   - Browse products and place an order on `http://localhost:8080` (sign in at `#account` with `player@pixeljinx.com` / `Player123!`) — everything works seamlessly via `app-2`!
   - Unpause `app-1`:
     ```powershell
     docker unpause app-1
     ```
2. **Bonus Shock-Value Demo — Kill the Primary Load Balancer `lb-1`:**
   ```powershell
   docker kill lb-1
   ```
   - Refresh `http://localhost:8080` and look at the NOC Drawer: **`LB: lb-2`** immediately took over Virtual IP `10.10.10.100` via Keepalived Unicast VRRP Gratuitous ARP!
   - Bring `lb-1` back:
     ```powershell
     docker start lb-1
     ```

### Test C — "Kill the Primary Database and execute your Failover Strategy" (PDF §5 Scenario 2)
1. **Crash the Primary DB (`pg-1`):**
   ```powershell
   docker kill pg-1
   ```
2. Look at `http://localhost:8080`:
   - The amber **Degraded Read-Only Mode Banner** slides down automatically!
   - Click around the **Catalogue** and **My Orders**: **100% online** (`HTTP 200`, `X-DB-Route: standby-degraded` served by Hot Standby `pg-2`)!
   - Try confirming a checkout: cleanly rejected with RFC 9457 `HTTP 503` (`Retry-After: 3`) instead of crashing or corrupting state.
3. **Execute Epoch-Fenced Promotion of `pg-2` to Primary:**
   ```powershell
   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts pg-2 pg-1
   ```
   - Watch the NOC Drawer: `pg-2` flips to **`PRIMARY (TL 2)`**, the Degraded Banner disappears automatically **without restarting `app-1` or `app-2`**, and checkout immediately succeeds!
4. **Re-attach `pg-1` as Hot Standby via `pg_rewind` (without wiping its disk!):**
   ```powershell
   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts pg-1 pg-2
   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status
   ```
   - `pg-1` is now `STANDBY` on `Timeline 2` streaming WAL from `pg-2`!

### Test D — "Prove stock cannot go negative & duplicates are prevented" (PDF §4)
1. **In the Browser UI:** Add an item to the Shopping Bag (`#cart`) and click **"Lab Proof: Fire 2× Simultaneous Submit"** — two concurrent `POST /api/orders` fire with the same `Idempotency-Key`; one returns `201 Created` and the second returns `200 Idempotent-Replayed: true`, deducting stock only once!
2. **50-Client Barrier Race from Terminal:**
   ```powershell
   node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/t5_stock_race.ts
   ```
   50 buyers hit `RACE-10` (stock = `10`) at the exact same millisecond → `10 × 201 Created`, `40 × 409 Conflict`, final stock = `0`, `0` deadlocks.

### Test E — "Extract / Display all placed orders together with remaining stock" (PDF §4)
- **In the UI:** Sign in at `http://localhost:8080/#account` with `admin@pixeljinx.com` / `JinxAdmin123!` (your admin role is detected automatically and opens the Admin Workspace), open **`Ledger & Audit`** in the left sidebar, inspect the `PASS` badges on all SKUs and orders, and click **Export CSV** or **Export JSON**.
- **From the CLI:**
  ```powershell
  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit
  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export csv --out teacher-audit.csv
  ```

---

## Step 4 — 60-Second Answers to Tough Examiner Questions

- **Q: *"Why use `leastconn` on `app_pool` instead of `roundrobin`?"***  
  **A:** *"Under a gray failure—like GC pause, CPU contention, or our `650ms tc netem` network delay test—`roundrobin` blindly sends 50% of requests to the slow server, saturating workers. `leastconn` sees active in-flight connections queuing on the slow node and automatically shifts ~85%+ of traffic to the healthy fast node."*

- **Q: *"If you read from an asynchronous Hot Standby, how do you prevent a user from placing an order and then seeing an old empty order list?"***  
  **A:** *"We implement Causal Read-Your-Writes using PostgreSQL WAL Log Sequence Numbers. Every write returns `X-Write-LSN` (`pg_current_wal_lsn()`), and the client sends `X-Min-LSN` on GETs. Express checks `pg_last_wal_replay_lsn() >= min_lsn` on the Standby—if caught up, it offloads to Standby; if lagging by even a few milliseconds, it transparently falls back to Primary (`primary-lsn-guard`)."*

- **Q: *"What prevents split-brain if `pg-1` crashes and restarts after `pg-2` is promoted?"***  
  **A:** *"Three layers: first, `restart: 'no'` in Docker Compose prevents automatic unsupervised restarts; second, `promote-standby` writes a persistent `.fenced` lock onto `pg-1`'s volume before promoting `pg-2` to Timeline 2; third, `pg-1`'s entrypoint and `pg-healthd` check `.fenced` and refuse to start Postgres or advertise health until `rejoin-old-primary` reconciles `pg-1`'s WAL via `pg_rewind`."*

- **Q: *"Why can't two concurrent multi-item orders deadlock your database?"***  
  **A:** *"If Buyer A locks Product 1 then Product 2 while Buyer B locks Product 2 then Product 1, PostgreSQL deadlocks. In our transaction (`SELECT ... FROM products WHERE id = ANY($1) ORDER BY id ASC FOR UPDATE`), every transaction acquires row locks in strictly ascending primary-key order, eliminating circular wait (Coffman's 4th deadlock condition)."*
