-- Additive order fulfillment and lifecycle migration.
-- Safe to re-run; preserves all existing orders and stock ledger rows.
BEGIN;

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS fulfillment_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS status_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS images_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS details_json JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE products
SET images_json = jsonb_build_array(image_url)
WHERE image_url IS NOT NULL
  AND images_json = '[]'::jsonb;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders
    ADD CONSTRAINT orders_status_check
    CHECK (status IN (
        'processing', 'pending', 'confirmed', 'preparing',
        'shipped', 'delivered', 'cancelled', 'refunded'
    ));

UPDATE orders
SET status_history_json = jsonb_build_array(
    jsonb_build_object(
        'status', status,
        'message', 'Order status recorded',
        'created_at', created_at
    )
)
WHERE status <> 'processing'
  AND status_history_json = '[]'::jsonb;

COMMIT;
