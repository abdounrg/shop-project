-- Customer support requests and order issue reporting.
BEGIN;

CREATE TABLE IF NOT EXISTS support_tickets (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id    BIGINT NULL REFERENCES orders(id) ON DELETE SET NULL,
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

GRANT SELECT, INSERT, UPDATE, DELETE ON support_tickets TO shop_app;
GRANT USAGE, SELECT ON SEQUENCE support_tickets_id_seq TO shop_app;

COMMIT;
