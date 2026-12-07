# Pixel Jinx — High-Availability Distributed Online Shopping Platform (v3)

> **Module:** M1-RSE — Systems & Network Administration (University of Algiers 1)  
> **Stack:** HAProxy 3.0 + Keepalived (Unicast VRRP) · Stateless Nginx + React 19 / TypeScript / Tailwind CSS v4 / Framer Motion · Stateless Node.js 22 / Express.js (TypeScript) · Replicated PostgreSQL 16 (Physical Streaming WAL + Epoch Fencing + `pg_rewind` + SHA-256 Hash-Chained Ledger)

---

## 1. System Architecture & Strict 3-Zone CIDR Network Segmentation

The platform enforces a canonical multi-tier topology across **3 isolated Docker bridge networks** with fixed IPAM subnets and static IPv4 assignments:

```text
                        Host Browser / shopctl CLI (http://localhost:8080)
                                               │
                                               ▼
┌─────────────────────────────────── Zone 1: edge_net (10.10.10.0/24) ───────────────────────────────────┐
│                                                                                                        │
│   ┌─────────────────────────┐          Floating Unicast VRRP VIP                                       │
│   │      edge-router        │ ──────►       10.10.10.100:80                                            │
│   │      10.10.10.254       │              /               \                                           │
│   └─────────────────────────┘             ▼                 ▼                                          │
│                                ┌─────────────────┐   ┌─────────────────┐                               │
│                                │  lb-1 (MASTER)  │◄─►│  lb-2 (BACKUP)  │  Keepalived VRID 51           │
│                                │   10.10.10.2    │   │   10.10.10.3    │  Stats :8404 / :8405          │
│                                └────────┬────────┘   └────────┬────────┘                               │
│                  Static UI (`/*`)       │                     │                                        │
│            ┌────────────────────────────┴──────────┐          │                                        │
│            ▼                                       ▼          │                                        │
│   ┌─────────────────┐                     ┌─────────────────┐ │                                        │
│   │ web-1 (nginx)   │                     │ web-2 (nginx)   │ │  Stateless React 19 + Tailwind Bundle  │
│   │   10.10.10.11   │                     │   10.10.10.12   │ │  (ZERO app_net or data_net interface!) │
│   └─────────────────┘                     └─────────────────┘ │                                        │
└───────────────────────────────────────────────────────────────┼────────────────────────────────────────┘
                                                                │ API (`/api/*`, `/health/*`, `/metrics`)
┌─────────────────────── Zone 2: app_net (10.10.20.0/24 · internal: true) ───────────────────────────────┐
│   lb-1 (10.10.20.2) & lb-2 (10.10.20.3) ── HAProxy `balance leastconn` + L7 `GET /health/ready` ──┐    │
│                                                                                                   │    │
│                        ┌─────────────────────────┐           ┌─────────────────────────┐          │    │
│                        │  app-1 (Node/Express)   │           │  app-2 (Node/Express)   │◄─────────┘    │
│                        │    10.10.20.11:8000     │           │    10.10.20.12:8000     │               │
│                        └────────────┬────────────┘           └────────────┬────────────┘               │
└─────────────────────────────────────┼─────────────────────────────────────┼────────────────────────────┘
                                      │                                     │
┌─────────────────────── Zone 3: data_net (10.10.30.0/24 · internal: true) ─┼────────────────────────────┐
│                        app-1 (10.10.30.11)                   app-2 (10.10.30.12)                       │
│                                      \                           /                                     │
│                                       ▼                         ▼                                      │
│                        ┌─────────────────────────┐   WAL     ┌─────────────────────────┐               │
│                        │   pg-1 (PostgreSQL 16)  │══════════►│   pg-2 (PostgreSQL 16)  │               │
│                        │  10.10.30.21 (:5432)    │ Streaming │  10.10.30.22 (:5432)    │               │
│                        │  pg-healthd  (:8008)    │           │  pg-healthd  (:8008)    │               │
│                        │  Initial PRIMARY        │           │  Initial HOT STANDBY    │               │
│                        └─────────────────────────┘           └─────────────────────────┘               │
└────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Complete IP & Security Flow Matrix

| Container | `edge_net` (`10.10.10.0/24`) | `app_net` (`10.10.20.0/24`) | `data_net` (`10.10.30.0/24`) | Host Ports | Restart Policy | Role |
|---|---|---|---|---|---|---|
| `edge-router` | `10.10.10.254` | — | — | `8080:80` | `unless-stopped` | L2 upstream gateway forwarding to VRRP VIP `10.10.10.100` |
| `VRRP VIP` | `10.10.10.100` | — | — | — | Floating | Gratuitous ARP virtual IP shared by `lb-1` & `lb-2` |
| `lb-1` | `10.10.10.2` | `10.10.20.2` | — | `8404:8404` | `unless-stopped` | HAProxy 3.0 + Keepalived `MASTER` (priority `150`) |
| `lb-2` | `10.10.10.3` | `10.10.20.3` | — | `8405:8404` | `unless-stopped` | HAProxy 3.0 + Keepalived `BACKUP` (priority `100`) |
| `web-1` | `10.10.10.11` | — | — | — | `unless-stopped` | Stateless `nginx:alpine` static React 19 UI |
| `web-2` | `10.10.10.12` | — | — | — | `unless-stopped` | Stateless `nginx:alpine` static React 19 UI |
| `app-1` | — | `10.10.20.11` | `10.10.30.11` | — | `unless-stopped` | Stateless Node.js 22 + Express API (`:8000`) |
| `app-2` | — | `10.10.20.12` | `10.10.30.12` | — | `unless-stopped` | Stateless Node.js 22 + Express API (`:8000`) |
| `pg-1` | — | — | `10.10.30.21` | — | **`"no"`** | PostgreSQL 16 + `pg-healthd` (`:8008`), initial Primary |
| `pg-2` | — | — | `10.10.30.22` | — | **`"no"`** | PostgreSQL 16 + `pg-healthd` (`:8008`), initial Hot Standby |

---

## 2. Project Directory Architecture

```text
project tp012/
├── frontend/                      # Tier 1 — React 19 + TypeScript + Tailwind CSS v4 + Nginx (web-1, web-2)
├── backend/
│   ├── api/                       # Tier 2 — Stateless Node.js 22 + Express.js API (app-1, app-2)
│   ├── database/                  # Tier 3 — Replicated PostgreSQL 16 + WAL + SHA-256 Ledger (pg-1, pg-2)
│   └── gateway/
│       ├── edge-router/           # Upstream L2 Gateway Router (10.10.10.254 -> VIP 10.10.10.100)
│       └── lb/                    # Tier 0 — HAProxy 3.0 + Keepalived Unicast VRRP Pair (lb-1, lb-2)
├── scripts/                       # shopctl CLI, Failover Ops (promote / pg_rewind), 6 Chaos Tests
├── docs/                          # Modular Architecture Manuals, Defense Guide & Test Evidence
├── docker-compose.yml             # 9-container, 3-zone segmented deployment
├── Makefile                       # Operational shortcuts
└── README.md
```

---

## 3. Local Development Quick Start

```bash
docker compose up -d --build
```

The default Compose bindings are restricted to `127.0.0.1`. The bundled accounts and fallback secrets are for local development only.

- **Storefront + Built-in Live Architecture X-Ray & NOC Drawer:** `http://localhost:8080`
- **HAProxy Live Stats (`lb-1` MASTER):** `http://localhost:8404`
- **HAProxy Live Stats (`lb-2` BACKUP):** `http://localhost:8405`
- **OpenAPI 3.1 Specification:** `http://localhost:8080/api/openapi.json`
- **OpenMetrics / Prometheus Telemetry:** `http://localhost:8080/metrics`

### Local Development Demo Accounts

| Role | Email / Username | Password |
|---|---|---|
| **Customer** | `player@pixeljinx.com` (or `player`, `user01`..`user50`) | `Player123!` |
| **Administrator** | `admin@pixeljinx.com` (or `admin`) | `JinxAdmin123!` |

Do not expose a development stack or reuse these accounts on a public deployment.

### Production Deployment

Copy [.env.example](./.env.example) to `.env` (ignored by Git), then set unique values for `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, and `REPLICATOR_PASSWORD` (at least 24 characters each), `JWT_SECRET` (at least 32 characters), and `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (at least 12 characters). The API and database containers refuse production startup with known fallback secrets. `APP_ENV=production` also prevents demo accounts from being seeded on a new database and disables the load-test login bypass. Keep the bypass token empty in production.

Set `HOST_BIND_ADDRESS=0.0.0.0` only when intentionally exposing the storefront; the HAProxy stats ports remain bound to localhost. A database volume previously initialized in development still contains its development accounts: rotate or disable those accounts before exposing that existing volume.

Checkout reads provisional distance-based delivery estimates from the PostgreSQL `delivery_rates` table. The starting values in migration 006 are estimates, not carrier tariffs; update the database table with your courier's actual rates before relying on them for sales.

---

## 4. CLI Operations (`shopctl`) & Failover Runbooks

All operational tools are authored in **strict TypeScript** and run natively via **Node.js 22** (`--experimental-strip-types`) on **Windows PowerShell**, **macOS**, and **Linux** (with `.sh` wrappers and `npm --prefix scripts run ...` shortcuts also included):

```bash
# 1. Inspect live 3-zone cluster topology, VRRP owner, WAL LSNs & replication lag
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts status

# 2. Place an idempotent CLI order printing all 4-hop distributed headers
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts order --user user01 --sku BULK-500 --qty 1

# 3. Extract orders + remaining stock + SHA-256 ledger conservation audit
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export csv --out audit.csv
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/shopctl.ts audit --export json --out audit.json

# 4. Epoch-fenced promotion of Hot Standby pg-2 -> New Primary (Timeline 1 -> 2)
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/promote-standby.ts pg-2 pg-1

# 5. Re-integrate old primary pg-1 as Hot Standby via pg_rewind (zero disk wipe!)
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/rejoin-old-primary.ts pg-1 pg-2

# 6. Toggle asynchronous vs synchronous WAL replication live (zero DB restart)
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts sync
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ops/set-sync-mode.ts async

# 7. Run safe unit checks (no live services or data are modified)
npm --prefix scripts run test:unit

# 8. Run the complete 6-scenario automated chaos, race & evidence suite.
#    This can kill/pause containers, promote databases, and create test orders.
#    Use only against an isolated local development stack.
#    These assignments are for PowerShell; use `export NAME=value` in bash/zsh.
$env:SHOP_ALLOW_DESTRUCTIVE_TESTS = "1"
$env:LOAD_TEST_BYPASS_TOKEN = "<same random token configured for the local Compose stack>"
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/tests/run-all.ts --confirm-destructive

# 9. Interactive narrated defense-day walkthrough
node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/demo.ts
```

The destructive-test opt-in and `--confirm-destructive` flag are required for the full suite and each individual chaos scenario. The suite also rejects non-local targets unless `SHOP_ALLOW_REMOTE_TEST_TARGET=1` is explicitly set. The `test:unit` command is safe to run routinely.

---

## 5. Documentation (`docs/`)

| Document | Scope |
|---|---|
| **[docs/POSTGRESQL_IMPLEMENTATION_AND_TEACHER_TESTS.md](./docs/POSTGRESQL_IMPLEMENTATION_AND_TEACHER_TESTS.md)** | Complete PostgreSQL 16 setup, replication, `psql` inspection & step-by-step teacher assignment test commands |
| **[docs/TEACHER_DEFENSE_AND_TEST_GUIDE.md](./docs/TEACHER_DEFENSE_AND_TEST_GUIDE.md)** | Step-by-step live teacher exam playbook & 60-second Q&A cheat sheet |
| **[docs/WHAT_WE_BUILT.md](./docs/WHAT_WE_BUILT.md)** | Full breakdown of UI bugs fixed, React/Tailwind upgrades & distributed innovations |

---

## 6. Product Catalog Storage

The live product catalog is stored in PostgreSQL. Creating or editing products
through the admin dashboard changes the database; there is no separate JSON
catalog file. On a first-time database setup, the starter catalog is inserted
into PostgreSQL from `backend/database/init/03-seed-products.sql`; normal
product changes continue to be saved only in the database. Existing database
volumes keep their current products unchanged. Do not remove database volumes
to update catalog content.
