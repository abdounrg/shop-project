# 01 — Frontend Storefront & Administrator UI Documentation (`frontend/`)

> **Tier:** Tier 1 — Stateless Web Interface (`web-1` at `10.10.10.11`, `web-2` at `10.10.10.12`)  
> **Technologies:** React 19 · TypeScript 5.7 · Tailwind CSS v4 · Framer Motion 11 · Lucide Icons · Vite 6 · Nginx 1.27 (`nginx:alpine`)

---

## 1. Architectural Role in the Distributed System (PDF §3)

According to **PDF §3 (Required System Architecture)**, Tier 1 must deliver the shopping interface while remaining **strictly stateless** so multiple instances can sit behind a load balancer interchangeably:

- **Zero Server-Side Session / Zero Direct DB Access:** `web-1` and `web-2` are pure `nginx:alpine` containers serving compiled static assets (`/usr/share/nginx/html`).
- **Strict Network Isolation:** Attached **only** to `edge_net` (`10.10.10.0/24`). Neither `web-1` nor `web-2` has a network interface on `app_net` (`10.10.20.0/24`) or `data_net` (`10.10.30.0/24`). Even if a static web server were compromised, it cannot open a raw TCP connection to PostgreSQL.
- **Health Checking & Traceability:** Exposes `GET /healthz` (`200 ok`) probed every `2s` by HAProxy (`web_pool`, `balance roundrobin`) and stamps `X-Web-Instance: web-1` / `web-2` (and `X-Web-Node` at HAProxy) on HTTP responses.

---

## 2. Folder Structure (`frontend/`)

```text
frontend/
├── Dockerfile                         # Multi-stage Node 22 build -> stateless nginx:1.27-alpine (:80)
├── nginx.conf                         # Gzip, SPA fallback, /healthz probe, X-Web-Instance header
├── index.html                         # Fonts (DM Sans, Space Grotesk, Silkscreen, Permanent Marker, JetBrains Mono)
├── package.json                       # React 19, Tailwind CSS v4, Framer Motion, Lucide Icons
├── tsconfig.json                      # Strict TypeScript compiler settings
├── vite.config.ts                     # React + Tailwind v4 plugins, vendor code-splitting, dev /api proxy
└── src/
    ├── main.tsx                       # React 19 StrictMode root mount
    ├── App.tsx                        # Hash router, admin role guard, layout shell
    ├── types.ts                       # End-to-end TypeScript contracts (Product, Order, HopTrace, ClusterTelemetry, AuditReport)
    ├── context/
    │   └── StoreContext.tsx           # Reactive global state, 1.5s NOC telemetry poller, guest-to-server bag sync
    ├── services/
    │   ├── api-client.ts              # Distributed HTTP client (JWT, X-Min-LSN watermark, UUID Idempotency-Key, HopTrace stream)
    │   └── preferences.ts             # Language (EN/FR/AR) & Currency (DZD/USD/EUR + Bank of Algeria reference rates)
    ├── components/
    │   ├── Brand.tsx                  # Pixel Jinx wordmark + mascot with spring hover animation
    │   ├── Header.tsx                 # Sticky blur topbar, sliding active underline, ⌘K search, Live NOC pulse pill, animated bag counter
    │   ├── DegradedBanner.tsx         # Automatic amber failover banner during Primary DB outage (Read-Only Hot Standby mode)
    │   ├── ProductCard.tsx            # Game poster / gift-card / hardware cards, live stock states, "Bag × N" badge, tactile + button
    │   ├── NocDrawer.tsx              # Collapsible Live Architecture X-Ray & NOC slide-over drawer (Ctrl+J)
    │   ├── PreferenceControls.tsx     # EN/FR/AR (with RTL) and DZD/USD/EUR selectors
    │   ├── ToastStack.tsx             # Non-blocking Framer Motion toast notifications with HTTP status badges
    │   └── Footer.tsx                 # Footer with live primary/WAL LSN shortcut button
    ├── pages/
    │   ├── ShopPage.tsx               # Animated hero, sliding category filter pill, Lab Fixtures toggle, skeleton grid
    │   ├── ProductDetailPage.tsx      # Full product view, discount badge, live stock dot, manufacturer link
    │   ├── CartPage.tsx               # Server-backed cart, session-locked Idempotency-Key display, 2× simultaneous submit lab proof
    │   ├── ConfirmationPage.tsx       # Spring checkmark + distributed provenance (App node, Primary DB IP, Commit WAL LSN)
    │   ├── OrdersPage.tsx             # Customer order history with per-order distributed provenance pills
    │   ├── AccountPage.tsx            # Unified Customer/Admin sign-in (with 1-click Demo Quick-Fill) + Profile & Password editor
    │   ├── RegisterPage.tsx           # Customer account registration
    │   └── AdminPage.tsx              # Dedicated 8-tab Administrator Workspace (Overview, Cluster & NOC, Ledger & Audit, Orders, Inventory, Customers, Reports, Settings)
    ├── data/
    │   ├── catalog.ts                 # Offline standalone preview catalogue fallback
    │   ├── test-accounts.ts           # Quick-fill demo credentials
    │   └── translations.ts            # Full English -> French & Arabic (RTL) dictionary
    ├── utils/
    │   ├── format.ts                  # Integer centime -> DZD/USD/EUR formatter & localized dates
    │   └── image.ts                   # Client-side WebP canvas photo compressor for Admin catalog uploads
    └── styles/
        └── main.css                   # Tailwind CSS v4 utilities + preserved Pixel Jinx design system & tactile button sheen
```

---

## 3. Bugs Fixed From the Original Frontend Prototype

| # | Bug in Old Vanilla Prototype | How We Fixed It in v3 |
|---|---|---|
| **1** | **Broken Admin Auth (`account-service.ts`):** Typing `admin@pixeljinx.com` with *any* password logged in as Admin without checking the password! | Removed fake browser auth; wired `POST /api/auth/login` to PostgreSQL `bcrypt(12)` verification + signed HS256 JWTs. |
| **2** | **Hardcoded `"· In stock"` on Sold-Out Items (`product-card.ts`):** Items with `stock === 0` still showed `In stock` and allowed clicking `+`. | `ProductCard.tsx` and `ProductDetailPage.tsx` now render `Out of stock` (desaturated + disabled button), `Low stock (N)` (`1..5`), or `In stock (N)` (`>5`). |
| **3** | **Full-DOM `root.innerHTML` Wipe (`main.ts`):** Every keypress or 2.5s toast destroyed the entire DOM, killing animations and resetting input focus. | Proper React 19 virtual DOM reconciliation + Framer Motion `AnimatePresence` + isolated `ToastStack.tsx` portal. |
| **4** | **Browser-Only `localStorage` State (`browser-store.ts`):** Cart, stock, products, and orders were trapped in one browser tab. | All state is persisted in replicated PostgreSQL 16 via stateless Express APIs; opening two browsers shows identical live stock and orders. |
| **5** | **Relative Cart Increments & Unprotected Checkout:** Double-clicking checkout or network retries could duplicate orders. | Cart sends idempotent absolute quantities (`PUT { quantity: N }`); checkout locks a deterministic UUIDv4 `Idempotency-Key` in `sessionStorage` per cart snapshot. |

---

## 4. How the Frontend Connects Distributed Systems Concepts to the UI

### A. Causal "Read-Your-Writes" Watermark Propagation (`api-client.ts`)
1. Every write response (`POST /api/orders`, `PUT /api/cart/:id`, `PATCH /api/admin/products/:id/stock`, etc.) returns HTTP header `X-Write-LSN` (e.g. `0/16B9200`).
2. `DistributedApiClient` compares LSNs as 64-bit integers and stores the highest `X-Write-LSN` seen in `sessionStorage`.
3. Every subsequent `GET` request sends `X-Min-LSN: <last_write_lsn>`, allowing `app-1`/`app-2` to safely offload reads to Hot Standby `pg-2` while guaranteeing you **never see stale data** after your own write.

### B. Deterministic Session-Locked `Idempotency-Key` (`CartPage.tsx` + `api-client.ts`)
- When items are in the bag, `getOrCreateCheckoutIdempotencyKey(cart)` hashes `{ sorted_items, total_cents }` and pairs it with **one** UUIDv4 in `sessionStorage`.
- Displayed transparently in the Order Summary card so you can show the examiner the exact UUID before clicking checkout.
- Includes **"Lab Proof: Fire 2× Simultaneous Submit"**, which fires `Promise.all([placeOrder(key), placeOrder(key)])` to demonstrate live that PostgreSQL creates **1 order** (`201 Created`) and replays the second (`200 OK`, `Idempotent-Replayed: true`).

### C. Built-In "Live Architecture X-Ray & NOC Drawer" (`NocDrawer.tsx`)
Accessible from the top header pulse pill or `Ctrl+J`:
- **Tab 1 — 3-Zone Topology Matrix:** Live cards for `lb-1`/`lb-2` (`VRRP MASTER` vs `BACKUP`), `web-1`/`web-2`, `app-1`/`app-2` (active & total HAProxy sessions), and `pg-1`/`pg-2` (`PRIMARY` vs `HOT STANDBY` vs `FENCED`, Timeline ID, WAL LSN, Replication Lag in bytes & ms).
- **Tab 2 — Request Hop Stream:** Scrolling history of the last 30 HTTP calls showing status, `LB → App`, `DB Route` (`standby`, `standby-lsn-ok`, `primary-lsn-guard`, `primary-write`), LSN, and latency.
- **Tab 3 — Ledger Reconciliation & Export:** Verifies `I1..I4` invariants on the SHA-256 hash-chained `stock_ledger` and provides one-click **Export CSV** and **Export JSON**.

---

## 5. Local Development Commands (Frontend Only)

```powershell
cd frontend
npm install
npm run dev      # Starts Vite on http://127.0.0.1:5173 (proxies /api to localhost:8080)
npm run build    # Runs strict `tsc -b` typecheck + production Vite bundle into frontend/dist/
```
