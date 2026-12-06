# Applying the Pixel Jinx database updates

The files in this directory are additive updates for databases created before
the storefront changes. New databases receive the same schema from
`init/01-schema.sql`.

Apply migrations **once on the current writable PostgreSQL primary**. Do not
run them directly on a standby; PostgreSQL replication carries the changes to
the replica. Check which node is primary before starting:

```sql
SELECT pg_is_in_recovery();
```

The result must be `false`. After rebuilding the database image, the migration
files are available inside each database container under
`/usr/local/share/pixel-jinx/`. From `psql` on the writable primary, apply them
in numerical order:

```text
\i /usr/local/share/pixel-jinx/001_fulfillment_order_lifecycle.sql
\i /usr/local/share/pixel-jinx/002_verified_reviews.sql
\i /usr/local/share/pixel-jinx/003_customer_support.sql
```

Each file uses a transaction and can be re-run safely. Migration 001 adds
checkout fulfillment, order history, product galleries and product facts;
002 adds verified-purchase reviews; 003 adds customer support requests.
These migrations do not delete orders, users, products or stock-ledger entries.
