-- Verified customer reviews. A review is only published while its owner has
-- an admin-confirmed, non-cancelled order containing the product.
BEGIN;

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

GRANT SELECT, INSERT, UPDATE, DELETE ON product_reviews TO shop_app;
GRANT USAGE, SELECT ON SEQUENCE product_reviews_id_seq TO shop_app;

COMMIT;
