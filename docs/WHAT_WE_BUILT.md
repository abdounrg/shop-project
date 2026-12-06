# What We Built & Improved — Full Architectural & UI Engineering Breakdown

This document explains every bug we fixed, every frontend UI/UX upgrade we engineered, and every distributed systems & network administration mechanism we built for the **M1-RSE Distributed Online Shopping Platform** assignment. You can also use this directly when writing your **project report (PDF §6)**.

---

## Part 1 — Analysis of the Original Project & Critical Bugs Fixed

Before writing new code, we audited every file in the original browser-only prototype and fixed **5 critical bugs and architectural gaps**:

1. **Critical Admin Authentication Vulnerability (Fixed):**
   - **Problem in old `src/services/account-service.ts`:** Checking `if (email === TEST_ACCOUNTS.admin.email)` immediately returned `{ role: 'admin' }` **without verifying the password at all**—anyone typing `admin@pixeljinx.com` with any password gained full admin access, and passwords were hashed client-side with unsalted SHA-256 in `localStorage`.
   - **Fix:** Authentication is now 100% server-side in **Node.js + Express.js + PostgreSQL 16** using **`bcrypt` (cost factor 12)** password hashing (`pgcrypto` Blowfish `$2a$12$` compatible) and stateless **HS256 signed JWTs (`1h` expiry)**. Furthermore, `POST /api/auth/login` is routed via the read pool so customers and admins can **still sign in and inspect orders even during a Primary DB outage**!

2. **Incorrect "In Stock" Badge & Active Add Button on Sold-Out Items (Fixed):**
   - **Problem in old `src/components/product-card.ts` & `product-detail-page.ts`:** Every product card hardcoded `· In stock` and kept the `+` button active even when `product.stock === 0`, and the detail screen showed a green dot with `In stock · 0 units available`.
   - **Fix:** Product cards and detail pages now dynamically compute three accurate states from live PostgreSQL stock:
     - **In stock (`stock > 5`)**: Live count badge (`In stock (14)`).
     - **Low stock (`1 <= stock <= 5`)**: Amber warning indicator (`Low stock (4)`).
     - **Out of stock (`stock === 0`)**: Desaturated card treatment, `SOLD OUT` badge, rose `Out of stock` indicator, and disabled add button.
     - Plus an **`In bag × N`** pill right on the card artwork whenever an item is in your shopping bag.

3. **Full-DOM `innerHTML` Re-Render Jank & Lost Input State (Fixed):**
   - **Problem in old `src/main.ts`:** Calling `root.innerHTML = ...` on every click, search keystroke, or 2.5s toast destroyed the entire DOM tree, cancelled CSS transitions, reset scroll/focus positions, and broke form inputs whenever a toast expired.
   - **Fix:** Migrated the entire frontend to **React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Lucide Icons** while **preserving 100% of the Pixel Jinx visual design** (dark `#0b0b0e` palette, `#f348a1` pink / `#aa77ff` purple accents, mascot wordmark, game poster & rotated gift-card artwork, EN/FR/AR with RTL layout, and DZD/USD/EUR currency conversion).

4. **Single-Browser `localStorage` State & Floating-Point Money Risk (Fixed):**
   - **Problem:** Cart, stock, products, and orders lived in browser `localStorage` (`BrowserStore`), violating the PDF's stateless Tier-1 requirement and sharing zero state across clients or servers.
   - **Fix:** Tier-1 (`web-1`, `web-2`) is now **100% stateless `nginx:alpine`** serving only static assets on `edge_net`. All monetary values are stored and validated in PostgreSQL as **exact integer centimes (`price_cents INT CHECK >= 0`)**, eliminating floating-point rounding errors.

5. **Non-Idempotent Cart Increments & Duplicate Checkout Vulnerability (Fixed):**
   - **Problem:** Relative `+1`/`-1` increments and unprotected order buttons can double-increment quantities or double-charge customers when HAProxy retries a packet across a crashing app server or when a user double-clicks checkout.
   - **Fix:**
     - Cart mutations use **idempotent absolute quantities** (`PUT /api/cart/:productId { quantity: N }`).
     - Checkout generates **one deterministic UUIDv4 `Idempotency-Key`** per cart snapshot stored in `sessionStorage` and executes a **claim-first PostgreSQL transaction** (`UNIQUE (user_id, idempotency_key)`). Retries and double-clicks replay the original confirmed order with `200 OK` + `Idempotent-Replayed: true` and deduct stock **strictly once**.

---

## Part 2 — Frontend & Administrator UI Upgrades (React 19 + TypeScript + Tailwind CSS v4)

Keeping the signature Pixel Jinx aesthetic, we elevated the UI for both shoppers and systems administrators:

- **Tactile Buttons & Framer Motion Micro-Interactions:**
  - Specular light-sweep hover sheen on primary gradient buttons, spring press feedback (`whileHover` / `whileTap`), loading spinners, and checkmark confirmation transitions on `+` add-to-bag buttons.
  - Shared-layout Framer Motion sliding underline (`layoutId="nav-active-bar"`) in the header navigation and sliding gradient pill (`layoutId="category-active-bg"`) across category filter chips.
  - Animated floating rings and 3D gem in the hero banner, skeleton loading placeholders, and a non-blocking stacked `ToastStack` with HTTP outcome badges (`201 CREATED`, `IDEMPOTENT 200`, `LOAD BALANCED`).
- **Collapsible "Live Architecture X-Ray & NOC Drawer" (`Ctrl+J` or Header Pulse Pill):**
  - **4-Hop Packet Visualizer:** Displays real HTTP response headers from your latest click (`[Edge VIP 10.10.10.100 · lb-1] → [App: app-2 · 8ms] → [DB: pg-2 (standby) · standby-lsn-ok · LSN 0/16B9200]`).
  - **Live 3-Zone Topology Matrix:** Polls `/api/system/telemetry` every 1.5s to display live health, roles, HAProxy request counters (`stot`), PostgreSQL Timeline IDs, WAL LSNs, replication lag, and `.fenced` status across all 9 containers.
  - **Interactive Browser Lab Controls:** Includes a **"Fire 8× Load-Balancer Burst"** button in the NOC drawer and a **"Lab Proof: Fire 2× Simultaneous Submit"** button in the Shopping Bag so you can prove load distribution and idempotency live in the browser during your defense.
- **Upgraded Pixel Jinx Admin Workspace (`#admin`):**
  - Preserves `Overview`, `Orders`, `Products & stock`, `Customers`, `Reports`, and `Settings`—now 100% wired to Express + PostgreSQL—and adds two dedicated sysadmin views:
    1. **`Cluster & NOC`:** Full-width network & replication operations center.
    2. **`Ledger & Audit`:** Real-time verification of all 4 mathematical/cryptographic invariants (`I1..I4`), Remaining Stock vs SHA-256 Ledger Balance per SKU, Placed Orders with node/WAL provenance, and one-click **Export CSV** & **Export JSON** reconciliation reports (fulfilling PDF §4).
- **Global Degraded Read-Only Failover Banner:**
  - Automatically appears whenever the Primary DB is offline, informing users that Catalogue, Sign-In, and Order History remain online via Hot Standby until standby promotion completes.

---

## Part 3 — Distributed Backend & Network Architecture Innovations

1. **Zero Single Point of Failure at the Edge (`edge-router` + `lb-1` / `lb-2` Unicast VRRP):**
   - Two `haproxy:3.0-alpine` + `keepalived` containers (`lb-1` MASTER priority 150, `lb-2` BACKUP priority 100) negotiate floating Virtual IP `10.10.10.100/24` over **Unicast VRRP** (avoiding Docker bridge multicast filtering) with a 1-second local HAProxy health script (`chk_haproxy`).
   - An upstream L2 `edge-router` (`10.10.10.254`, publishing `localhost:8080`) forwards TCP/HTTP traffic to `10.10.10.100:80` with connection retry across Gratuitous ARP updates, so killing `lb-1` (`docker kill lb-1`) fails over to `lb-2` in ~1.5 seconds without dropping browser traffic.

2. **Strict 3-Zone Network Isolation (`edge_net`, `app_net`, `data_net`):**
   - `web-1`/`web-2` attach **only** to `edge_net` (`10.10.10.0/24`).
   - `lb-1`/`lb-2` bridge `edge_net` and `app_net` (`10.10.20.0/24`, `internal: true`) and have **no route** to `data_net`.
   - `pg-1`/`pg-2` live **exclusively** on `data_net` (`10.10.30.0/24`, `internal: true`) with `pg_hba.conf` enforcing `scram-sha-256` restricted to `10.10.30.0/24`.

3. **Causal "Read-Your-Writes" Consistency via PostgreSQL WAL LSN Watermarks:**
   - Every write returns `X-Write-LSN` (`pg_current_wal_lsn()`).
   - The React `ApiClient` tracks the highest `X-Write-LSN` seen in the session and sends `X-Min-LSN` on subsequent `GET` requests.
   - Express (`backend/api/src/db.ts`) offloads reads to the Hot Standby **if** `pg_last_wal_replay_lsn() >= X-Min-LSN` (`X-DB-Route: standby-lsn-ok`), and transparently falls back to Primary (`X-DB-Route: primary-lsn-guard`) whenever async replication lags behind the user's own write.

4. **Deadlock-Free Checkout + Cryptographic SHA-256 Hash-Chained `stock_ledger`:**
   - Checkout (`POST /api/orders`) acquires product row locks in strict global `ORDER BY id ASC FOR UPDATE` order (making circular deadlocks mathematically impossible even when 50 buyers race simultaneously).
   - Every stock seed, order deduction, restock, or admin adjustment calls PL/pgSQL `record_stock_movement()`, which serializes the ledger tip via `pg_advisory_xact_lock(9001)` and chains each entry with `SHA-256(prev_hash : product_id : delta : balance_after : reason : order_id)`.

5. **Epoch-Fenced Failover + Zero-Wipe `pg_rewind` Bidirectional Role Swap:**
   - Both DB containers use `restart: "no"` and run `pg-healthd.py` (`:8008`), plus an entrypoint anti-split-brain guard that refuses to start PostgreSQL if `/var/lib/postgresql/data/.fenced` exists.
   - `promote-standby.mjs` writes `.fenced` onto the old primary's volume, promotes `pg-2` via `pg_promote(wait => true)` (`Timeline 1 → 2`), and Express auto-switches write traffic in < 2 seconds with zero app restarts.
   - `rejoin-old-primary.mjs` runs isolated local crash recovery (`listen_addresses=''`) + `pg_rewind` (enabled by `wal_log_hints = on` and `--data-checksums`) to re-attach `pg-1` as a live Hot Standby streaming from `pg-2`.
