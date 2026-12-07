-- Persist admin-managed storefront stories for every shopper.
BEGIN;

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

GRANT SELECT, INSERT, UPDATE, DELETE ON storefront_news TO shop_app;
GRANT USAGE, SELECT ON SEQUENCE storefront_news_id_seq TO shop_app;

COMMIT;
