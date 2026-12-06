# 05 — CLI (`shopctl`), Chaos Test Suite & Live Defense Runbook (`scripts/`)

> **Scope:** Operational CLI, Failover Automation, 6-Scenario Automated Chaos & Evidence Suite, and Step-by-Step University Defense Script  
> **Runtime:** Zero-dependency Node.js 22 ES Modules (`.mjs`) + Bash wrappers (`.sh`) — runs natively on **Windows PowerShell**, **WSL2**, **macOS**, and **Linux**

---

## 1. Scripts Directory Map (`scripts/`)

```text
scripts/
├── shopctl.mjs                                       # Admin & Interoperability CLI (status, audit, order)
├── demo.mjs / demo.sh                                # Interactive 8-stage defense presentation walkthrough
├── promote-standby.sh                                # Bash wrapper -> ops/promote-standby.mjs
├── rejoin-old-primary.sh                             # Bash wrapper -> ops/rejoin-old-primary.mjs
├── set-sync-mode.sh                                  # Bash wrapper -> ops/set-sync-mode.mjs
├── ops/
│   ├── promote-standby.mjs                           # Epoch-fenced promotion (STONITH .fenced + pg_promote + VIP smoke check)
│   ├── rejoin-old-primary.mjs                        # Isolated crash-recovery + pg_rewind + standby.signal rejoin
│   └── set-sync-mode.mjs                             # Live zero-restart toggle between async & sync WAL replication
└── tests/
    ├── run-all.mjs                                   # Runs all 6 scenarios & writes evidence/<UTC_TIMESTAMP>/SUMMARY.md
    ├── t1_app_resilience.mjs                         # 4 fault modes: kill app-1, pause app-1, iptables DROP, kill lb-1 (VRRP)
    ├── t2_db_failover_and_rpo.mjs                    # Primary DB kill -> Read-Only Standby -> Promotion RTO -> pg_rewind -> Async/Sync RPO
    ├── t3_load_distribution_and_gray_failure.mjs     # Normal distribution + 650ms tc netem gray-failure leastconn proof
    ├── t4_invariants_and_durability.mjs              # 5 invariants (I1..I5) across pg-1 & pg-2 + compose down/up durability
    ├── t5_stock_race.mjs                             # 50-buyer barrier contention race on SKU RACE-10 (stock=10)
    ├── t6_idempotency_storm.mjs                      # 25 concurrent identical POST /api/orders + 422 payload mismatch check
    └── lib/
        ├── probe.mjs                                 # Continuous multi-worker traffic generator, CSV logger & percentile engine
        └── chart-svg.mjs                             # Publication-grade SVG Timeline Scatter Plot renderer
```

---

## 2. `shopctl` Interoperability CLI Reference

`shopctl` consumes the exact same HTTP/OpenAPI contract as the React web storefront—demonstrating **client/server system interoperability (PDF §1 & §4)**:

```powershell
# 1. Print live 3-zone topology, VRRP VIP master, HAProxy session counters, DB timelines & WAL lag
node scripts/shopctl.mjs status

# 2. Place an idempotent order from CLI and print every hop header (LB -> App -> DB + WAL LSN)
node scripts/shopctl.mjs order --user user01 --sku BULK-500 --qty 1

# 3. Replay the EXACT same UUID Idempotency-Key to prove HTTP 200 Idempotent-Replayed: true
node scripts/shopctl.mjs order --user user01 --sku BULK-500 --qty 1 --key 11111111-2222-4333-8444-555555555555
node scripts/shopctl.mjs order --user user01 --sku BULK-500 --qty 1 --key 11111111-2222-4333-8444-555555555555

# 4. Display or export all confirmed orders + remaining stock + SHA-256 ledger audit (PDF §4)
node scripts/shopctl.mjs audit
node scripts/shopctl.mjs audit --export csv --out audit.csv
node scripts/shopctl.mjs audit --export json --out audit.json
node scripts/shopctl.mjs audit --export md --out audit.md
```

---

## 3. Detailed Breakdown of the 6 Automated Verification Scenarios

Running `node scripts/tests/run-all.mjs` executes every required PDF §5 scenario (plus advanced sysadmin chaos proofs) and saves real CSV datasets, SVG scatter timeline charts, and Markdown reports in `docs/evidence/<UTC_TIMESTAMP>/`:

| Test Script | PDF Requirement Covered | Exact Experiment & Pass Assertions |
|---|---|---|
| **`t1_app_resilience.mjs`** | §5 Scenario 1 (App & LB failure) | Runs continuous probes across **4 real fault modes**: `docker kill app-1` (TCP RST crash), `docker pause app-1` (frozen cgroup, zero packets), `iptables -I OUTPUT -d 10.10.30.0/24 -j DROP` (database zone partition), and `docker kill lb-1` (VRRP VIP failover to `lb-2`). Asserts high availability + confirmed traffic shift + saves `t1_app_resilience.svg`. |
| **`t2_db_failover_and_rpo.mjs`** | §5 Scenario 2 (Primary DB outage & failover) | Benchmarks `async` vs `sync` write p50/p95 latency; kills active Primary DB under read+write load; verifies **reads stay 100% online via Hot Standby** while writes return clean `503`; promotes Standby (`Timeline 1 → 2`) measuring exact **Write RTO (ms)**; verifies **0 lost acknowledged orders (`RPO = 0`)**; rejoins old primary via `pg_rewind`; saves `t2_db_failover.svg`. |
| **`t3_load_distribution_and_gray_failure.mjs`** | §5 Scenario 3 (Load distribution) | Verifies balanced `roundrobin` across `web-1`/`web-2` and `leastconn` across `app-1`/`app-2`; then injects `650ms` `tc netem` latency on `app-1` under 24 concurrent workers and proves `leastconn` shifts **>= 75% (typically ~85%+)** of traffic to healthy `app-2`; saves `t3_load_and_gray_failure.svg`. |
| **`t4_invariants_and_durability.mjs`** | §5 Consistency & Durability | Verifies `I1` (no stock < 0), `I2` (`stock == SUM(ledger)`), `I3` (`order.total == SUM(items)`), `I4` (SHA-256 hash chain `GENESIS..tip`), `I5` (`pg-1` MD5 == `pg-2` MD5), then runs **`docker compose down && docker compose up -d`** and proves 100% data durability. |
| **`t5_stock_race.mjs`** | §4 Negative-stock prevention | Stages 1 unit of `RACE-10` (stock = `10`) for `user01`..`user50` and releases all **50 buyers simultaneously on a barrier**. Asserts **exact `10 × 201 Created`, `40 × 409 Conflict`, final stock = `0`, `0` Postgres deadlocks**. |
| **`t6_idempotency_storm.mjs`** | §4 Duplicate submission prevention | Fires **25 simultaneous identical `POST /api/orders`** with one shared `Idempotency-Key`. Asserts **`1 × 201 Created`, `24 × 200 Idempotent-Replayed`, 1 order created, stock deducted once**, plus **`422`** when reusing the key with altered items. |

---

## 4. Defense-Day Live Presentation Flow (5–7 Minutes)

1. **Launch clean cluster:**
   ```powershell
   docker compose up -d --build
   node scripts/shopctl.mjs status
   ```
2. **Open `http://localhost:8080`** and click the top-right **`lb-1→app-1`** NOC pill (`Ctrl+J`) so the jury sees the live 3-zone topology alongside the Pixel Jinx storefront.
3. **Run the interactive narrated script** (pauses at each stage until you press `Enter`):
   ```powershell
   node scripts/demo.mjs
   ```
   - **Stage 1:** Healthy 3-Zone Cluster Status
   - **Stage 2:** Idempotent CLI Order + Causal `X-Min-LSN` Standby Read
   - **Stage 3:** `docker pause app-1` Freeze → HAProxy L7 Isolation to `app-2`
   - **Stage 4:** `docker kill lb-1` → Keepalived Unicast VRRP VIP Takeover by `lb-2`
   - **Stage 5:** `docker kill pg-1` → Automatic Degraded Read-Only Banner + 100% Hot Standby Read Continuity
   - **Stage 6:** Epoch-Fenced Promotion of `pg-2` (`Timeline 2`) → Automatic Write Recovery (Zero App Restarts)
   - **Stage 7:** Zero-Wipe `pg_rewind` Re-Integration of `pg-1` as Hot Standby
   - **Stage 8:** Cryptographic SHA-256 Ledger & Stock Reconciliation Audit (`PASS`)
