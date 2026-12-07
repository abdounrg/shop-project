-- Categorize customer support requests; existing tickets are labeled "other".
BEGIN;

ALTER TABLE support_tickets
    ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'support_tickets_category_check'
          AND conrelid = 'support_tickets'::regclass
    ) THEN
        ALTER TABLE support_tickets
            ADD CONSTRAINT support_tickets_category_check
            CHECK (category IN ('order_delivery', 'product_question', 'payment', 'account_help', 'other'));
    END IF;
END;
$$;

COMMIT;
