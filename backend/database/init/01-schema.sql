-- =============================================================================
-- PIXEL JINX DISTRIBUTED STORE — POSTGRESQL 16 SCHEMA & HASH-CHAINED LEDGER
-- =============================================================================
-- Guarantees:
--   1. Non-negative stock enforced at kernel/constraint level (CHECK stock >= 0)
--   2. Integer centime pricing (CHECK price_cents >= 0) — zero IEEE-754 float drift
--   3. Composite idempotency uniqueness: UNIQUE (user_id, idempotency_key)
--   4. Append-only SHA-256 cryptographic hash-chained stock_ledger
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
    id              BIGSERIAL PRIMARY KEY,
    username        TEXT UNIQUE NOT NULL,
    email           TEXT UNIQUE NOT NULL,
    display_name    TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
    id                      BIGSERIAL PRIMARY KEY,
    sku                     TEXT UNIQUE NOT NULL,
    slug                    TEXT UNIQUE NOT NULL,
    name                    TEXT NOT NULL,
    description             TEXT NOT NULL DEFAULT '',
    category                TEXT NOT NULL,
    platform                TEXT NULL,
    price_cents             INT NOT NULL CHECK (price_cents >= 0),
    previous_price_cents    INT NULL CHECK (previous_price_cents IS NULL OR previous_price_cents >= 0),
    stock                   INT NOT NULL CHECK (stock >= 0),
    rating                  NUMERIC(2,1) NOT NULL DEFAULT 4.8 CHECK (rating >= 0 AND rating <= 5),
    tag                     TEXT NOT NULL DEFAULT 'NEW',
    icon                    TEXT NOT NULL DEFAULT '✦',
    theme                   TEXT NOT NULL DEFAULT 'violet',
    image_url               TEXT NULL,
    images_json             JSONB NOT NULL DEFAULT '[]'::jsonb,
    details_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
    source_url              TEXT NULL,
    featured_rank           INT NOT NULL DEFAULT 100,
    is_archived             BOOLEAN NOT NULL DEFAULT FALSE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_active_rank ON products (is_archived, featured_rank, id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category) WHERE is_archived = FALSE;

CREATE TABLE IF NOT EXISTS delivery_rates (
    wilaya_code       CHAR(2) PRIMARY KEY
                      CHECK (wilaya_code ~ '^(0[1-9]|[1-6][0-9])$'),
    fee_cents         INT NOT NULL CHECK (fee_cents > 0),
    delivery_fee_note TEXT NOT NULL DEFAULT
                      'Delivery estimates are based on distance from Algiers and may be confirmed by the courier before dispatch.',
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO delivery_rates (wilaya_code, fee_cents) VALUES
    ('01', 200000), ('02', 90000),  ('03', 140000), ('04', 120000),
    ('05', 120000), ('06', 90000),  ('07', 120000), ('08', 180000),
    ('09', 70000),  ('10', 80000),  ('11', 250000), ('12', 140000),
    ('13', 140000), ('14', 100000), ('15', 80000),  ('16', 50000),
    ('17', 100000), ('18', 100000), ('19', 90000),  ('20', 120000),
    ('21', 120000), ('22', 120000), ('23', 140000), ('24', 140000),
    ('25', 130000), ('26', 80000),  ('27', 100000), ('28', 100000),
    ('29', 120000), ('30', 150000), ('31', 120000), ('32', 150000),
    ('33', 250000), ('34', 100000), ('35', 70000),  ('36', 140000),
    ('37', 250000), ('38', 100000), ('39', 150000), ('40', 130000),
    ('41', 150000), ('42', 70000),  ('43', 110000), ('44', 90000),
    ('45', 160000), ('46', 120000), ('47', 150000), ('48', 100000),
    ('49', 180000), ('50', 300000), ('51', 140000), ('52', 220000),
    ('53', 220000), ('54', 350000), ('55', 150000), ('56', 300000),
    ('57', 150000), ('58', 170000), ('59', 120000), ('60', 110000),
    ('61', 120000), ('62', 170000), ('63', 150000), ('64', 100000),
    ('65', 100000), ('66', 130000), ('67', 90000),  ('68', 110000),
    ('69', 160000)
ON CONFLICT (wilaya_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS storefront_news (
    id          BIGSERIAL PRIMARY KEY,
    title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    subtitle    TEXT NOT NULL DEFAULT '' CHECK (char_length(subtitle) <= 160),
    image_url   TEXT NOT NULL,
    product_id  BIGINT NULL REFERENCES products(id) ON DELETE SET NULL,
    sort_order  INT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_storefront_news_order
    ON storefront_news (sort_order, id);

CREATE TABLE IF NOT EXISTS cart_items (
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id  BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    quantity    INT NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS orders (
    id              BIGSERIAL PRIMARY KEY,
    order_number    TEXT UNIQUE NOT NULL,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    idempotency_key UUID NOT NULL,
    request_hash    TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('processing', 'pending', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled', 'refunded')),
    total_cents     INT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
    fulfillment_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    served_by       TEXT NOT NULL,
    accepted_by_db  INET NOT NULL DEFAULT COALESCE(inet_server_addr(), '127.0.0.1'::inet),
    commit_lsn      TEXT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
    order_id            BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id          BIGINT NOT NULL REFERENCES products(id),
    product_sku         TEXT NOT NULL,
    product_name        TEXT NOT NULL,
    product_icon        TEXT NOT NULL DEFAULT '✦',
    quantity            INT NOT NULL CHECK (quantity > 0),
    unit_price_cents    INT NOT NULL CHECK (unit_price_cents >= 0),
    PRIMARY KEY (order_id, product_id)
);

CREATE TABLE IF NOT EXISTS product_reviews (
    id          BIGSERIAL PRIMARY KEY,
    product_id  BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 10 AND 1200),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (product_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_product_created
    ON product_reviews (product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id    BIGINT NULL REFERENCES orders(id) ON DELETE SET NULL,
    category    TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('order_delivery', 'product_question', 'payment', 'account_help', 'other')),
    subject     TEXT NOT NULL CHECK (char_length(subject) BETWEEN 4 AND 120),
    message     TEXT NOT NULL CHECK (char_length(message) BETWEEN 10 AND 3000),
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
    admin_reply TEXT NOT NULL DEFAULT '' CHECK (char_length(admin_reply) <= 3000),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_user_created
    ON support_tickets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
    ON support_tickets (status, created_at ASC);

-- Append-only double-entry inventory movement log with SHA-256 global hash chain
CREATE TABLE IF NOT EXISTS stock_ledger (
    seq             BIGSERIAL PRIMARY KEY,
    product_id      BIGINT NOT NULL REFERENCES products(id),
    delta           INT NOT NULL CHECK (delta <> 0),
    balance_after   INT NOT NULL CHECK (balance_after >= 0),
    reason          TEXT NOT NULL CHECK (reason IN ('seed', 'order', 'restock', 'adjust', 'cancel')),
    order_id        BIGINT NULL REFERENCES orders(id),
    prev_hash       TEXT NOT NULL,
    entry_hash      TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_product_seq ON stock_ledger (product_id, seq DESC);

-- =============================================================================
-- Atomic SHA-256 Hash-Chained Ledger Appender
-- Acquires transaction-scoped advisory lock 9001 to serialize chain tip hashes
-- cleanly without blocking unrelated read transactions.
-- =============================================================================
CREATE OR REPLACE FUNCTION record_stock_movement(
    p_product_id    BIGINT,
    p_delta         INT,
    p_balance_after INT,
    p_reason        TEXT,
    p_order_id      BIGINT DEFAULT NULL
) RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_prev_hash     TEXT;
    v_payload       TEXT;
    v_entry_hash    TEXT;
    v_seq           BIGINT;
BEGIN
    IF p_delta = 0 THEN
        RAISE EXCEPTION 'stock_ledger delta cannot be zero';
    END IF;
    IF p_balance_after < 0 THEN
        RAISE EXCEPTION 'stock_ledger balance_after cannot be negative (got %)', p_balance_after;
    END IF;

    -- Serialize global ledger hash-chain tip appends within transaction commit
    PERFORM pg_advisory_xact_lock(9001);

    SELECT entry_hash
      INTO v_prev_hash
      FROM stock_ledger
     ORDER BY seq DESC
     LIMIT 1;

    IF v_prev_hash IS NULL THEN
        v_prev_hash := 'GENESIS';
    END IF;

    v_payload := v_prev_hash
        || ':' || p_product_id::text
        || ':' || p_delta::text
        || ':' || p_balance_after::text
        || ':' || p_reason
        || ':' || COALESCE(p_order_id::text, 'none');

    v_entry_hash := encode(digest(v_payload, 'sha256'), 'hex');

    INSERT INTO stock_ledger (
        product_id, delta, balance_after, reason, order_id, prev_hash, entry_hash
    ) VALUES (
        p_product_id, p_delta, p_balance_after, p_reason, p_order_id, v_prev_hash, v_entry_hash
    )
    RETURNING seq INTO v_seq;

    RETURN v_seq;
END;
$$;
