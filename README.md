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

## 3. Quick Start (One Command)

```bash
docker compose up -d --build
```

- **Storefront + Built-in Live Architecture X-Ray & NOC Drawer:** `http://localhost:8080`
- **HAProxy Live Stats (`lb-1` MASTER):** `http://localhost:8404`
- **HAProxy Live Stats (`lb-2` BACKUP):** `http://localhost:8405`
- **OpenAPI 3.1 Specification:** `http://localhost:8080/api/openapi.json`
- **OpenMetrics / Prometheus Telemetry:** `http://localhost:8080/metrics`

### Default Accounts

| Role | Email / Username | Password |
|---|---|---|
| **Customer** | `player@pixeljinx.com` (or `player`, `user01`..`user50`) | `Player123!` |
| **Administrator** | `admin@pixeljinx.com` (or `admin`) | `JinxAdmin123!` |

---

## 4. CLI Operations (`shopctl`) & Failover Runbooks

All operational tools run natively via **Node.js 22** on **Windows PowerShell**, **macOS**, and **Linux** (with `.sh` wrappers also included):

```bash
# 1. Inspect live 3-zone cluster topology, VRRP owner, WAL LSNs & replication lag
node scripts/shopctl.mjs status

# 2. Place an idempotent CLI order printing all 4-hop distributed headers
node scripts/shopctl.mjs order --user user01 --sku BULK-500 --qty 1

# 3. Extract orders + remaining stock + SHA-256 ledger conservation audit
node scripts/shopctl.mjs audit
node scripts/shopctl.mjs audit --export csv --out audit.csv
node scripts/shopctl.mjs audit --export json --out audit.json

# 4. Epoch-fenced promotion of Hot Standby pg-2 -> New Primary (Timeline 1 -> 2)
node scripts/ops/promote-standby.mjs pg-2 pg-1

# 5. Re-integrate old primary pg-1 as Hot Standby via pg_rewind (zero disk wipe!)
node scripts/ops/rejoin-old-primary.mjs pg-1 pg-2

# 6. Toggle asynchronous vs synchronous WAL replication live (zero DB restart)
node scripts/ops/set-sync-mode.mjs sync
node scripts/ops/set-sync-mode.mjs async

# 7. Run the complete 6-scenario automated chaos, race & evidence suite
node scripts/tests/run-all.mjs

# 8. Interactive narrated defense-day walkthrough
node scripts/demo.mjs
```

---

## 5. Modular Tier-by-Tier Documentation (`docs/`)

Each layer of the platform is documented in its own dedicated technical manual inside `docs/`:

| Document | Scope |
|---|---|
| **[docs/00_INDEX.md](./docs/00_INDEX.md)** | Master documentation index |
| **[docs/WHAT_WE_BUILT.md](./docs/WHAT_WE_BUILT.md)** | Full breakdown of UI bugs fixed, React/Tailwind upgrades & distributed innovations |
| **[docs/TEACHER_DEFENSE_AND_TEST_GUIDE.md](./docs/TEACHER_DEFENSE_AND_TEST_GUIDE.md)** | Step-by-step live teacher exam commands & 60-second Q&A cheat sheet |
| **[docs/01_FRONTEND_AND_ADMIN_UI.md](./docs/01_FRONTEND_AND_ADMIN_UI.md)** | `frontend/` — React 19, TypeScript, Tailwind CSS v4, Framer Motion, NOC Drawer & Admin Workspace |
| **[docs/02_BACKEND_EXPRESS_API.md](./docs/02_BACKEND_EXPRESS_API.md)** | `backend/api/` — Express API, 1s topology watcher, WAL LSN Causal Read-Your-Writes & 8-step checkout |
| **[docs/03_DATABASE_REPLICATION_AND_LEDGER.md](./docs/03_DATABASE_REPLICATION_AND_LEDGER.md)** | `backend/database/` — PostgreSQL 16 WAL streaming, `pg-healthd`, `.fenced`, `pg_promote`, `pg_rewind` & SHA-256 ledger |
| **[docs/04_NETWORKING_LOAD_BALANCER_AND_DOCKER.md](./docs/04_NETWORKING_LOAD_BALANCER_AND_DOCKER.md)** | `backend/gateway/` — 3-zone CIDR segmentation, HAProxy 3.0 `leastconn` & Keepalived Unicast VRRP VIP |
| **[docs/05_TESTING_CHAOS_AND_DEFENSE_GUIDE.md](./docs/05_TESTING_CHAOS_AND_DEFENSE_GUIDE.md)** | `scripts/` — `shopctl` CLI, 6 automated chaos/race/idempotency tests (`t1`..`t6`) & SVG timeline charts |

---

## 6. Swapping Store Catalogue Theme (`backend/database/seed_catalog.json`)

All infrastructure, replication, LSN routing, and ledger mathematics are 100% domain-neutral. To re-theme the catalogue (e.g., Technical Network Supply, Books, Medical Equipment), edit `backend/database/seed_catalog.json` (prices in integer centimes `price_cents`) and run:

```bash
docker compose down -v
docker compose up -d --build
```
