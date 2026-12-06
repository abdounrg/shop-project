#!/usr/bin/env python3
"""
02-seed.py — Fast, Idempotent Pluggable Catalogue & Hash-Chained Ledger Seeder
"""

import json
import os
import re
import psycopg2

DB_NAME = os.environ.get("POSTGRES_DB", "shop")
CATALOG_PATH = os.environ.get("SEED_CATALOG_PATH", "/etc/postgresql/seed_catalog.json")
APP_DB_USER = os.environ.get("APP_DB_USER", "shop_app")
APP_DB_PASSWORD = os.environ.get("APP_DB_PASSWORD", "shop_app_secret_2026")
REPLICATOR_USER = os.environ.get("REPLICATOR_USER", "replicator")
REPLICATOR_PASSWORD = os.environ.get("REPLICATOR_PASSWORD", "replicator_secret_2026")


def slugify(sku: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", sku.lower()).strip("-")


def main():
    with open(CATALOG_PATH, "r", encoding="utf-8") as f:
        catalog = json.load(f)

    conn = psycopg2.connect(host="/var/run/postgresql", user="postgres", dbname=DB_NAME)
    conn.autocommit = False
    try:
        with conn.cursor() as cur:
            # 1. Roles & Least-Privilege Grants
            cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (REPLICATOR_USER,))
            if not cur.fetchone():
                cur.execute(
                    f"CREATE ROLE {REPLICATOR_USER} WITH REPLICATION LOGIN PASSWORD %s",
                    (REPLICATOR_PASSWORD,),
                )
            else:
                cur.execute(
                    f"ALTER ROLE {REPLICATOR_USER} WITH REPLICATION LOGIN PASSWORD %s",
                    (REPLICATOR_PASSWORD,),
                )

            cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (APP_DB_USER,))
            if not cur.fetchone():
                cur.execute(
                    f"CREATE ROLE {APP_DB_USER} WITH LOGIN PASSWORD %s",
                    (APP_DB_PASSWORD,),
                )
            else:
                cur.execute(
                    f"ALTER ROLE {APP_DB_USER} WITH LOGIN PASSWORD %s",
                    (APP_DB_PASSWORD,),
                )

            cur.execute(f"GRANT CONNECT ON DATABASE {DB_NAME} TO {APP_DB_USER}")
            cur.execute(f"GRANT USAGE ON SCHEMA public TO {APP_DB_USER}")
            cur.execute(
                f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_DB_USER}"
            )
            cur.execute(
                f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_DB_USER}"
            )
            cur.execute(
                f"GRANT EXECUTE ON FUNCTION record_stock_movement(BIGINT, INT, INT, TEXT, BIGINT) TO {APP_DB_USER}"
            )

            # 2. Seed Users (compute bcrypt(12) once per unique password for <0.5s boot)
            users_cfg = catalog["users"]
            admin_cfg = users_cfg["admin"]
            cust_cfg = users_cfg["customer"]
            lt_cfg = users_cfg["load_test_users"]

            cur.execute("SELECT crypt(%s, gen_salt('bf', 12))", (admin_cfg["password"],))
            admin_hash = cur.fetchone()[0]

            cur.execute("SELECT crypt(%s, gen_salt('bf', 12))", (cust_cfg["password"],))
            cust_hash = cur.fetchone()[0]

            seed_users = [
                ("admin", admin_cfg["email"].lower(), admin_cfg["name"], admin_hash, "admin"),
                ("player", cust_cfg["email"].lower(), cust_cfg["name"], cust_hash, "customer"),
            ]
            for idx in range(1, int(lt_cfg["count"]) + 1):
                tag = f"{idx:02d}"
                uname = f"user{tag}"
                email = (lt_cfg["email_pattern"] % tag).lower()
                seed_users.append((uname, email, f"Pixel Member {tag}", cust_hash, "customer"))

            for uname, email, dname, phash, role in seed_users:
                cur.execute(
                    """
                    INSERT INTO users (username, email, display_name, password_hash, role)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (email) DO NOTHING
                    """,
                    (uname, email, dname, phash, role),
                )

            # 3. Seed Products + Cryptographic Genesis Ledger Movements
            for item in catalog["products"]:
                sku = item["sku"].strip().upper()
                slug = slugify(sku)
                stock = int(item["stock"])
                cur.execute("SELECT id FROM products WHERE sku = %s", (sku,))
                if cur.fetchone():
                    continue

                cur.execute(
                    """
                    INSERT INTO products (
                        sku, slug, name, description, category, platform,
                        price_cents, previous_price_cents, stock, rating,
                        tag, icon, theme, image_url, source_url, featured_rank
                    ) VALUES (
                        %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s
                    )
                    RETURNING id
                    """,
                    (
                        sku,
                        slug,
                        item["name"],
                        item.get("description", ""),
                        item["category"],
                        item.get("platform"),
                        int(item["price_cents"]),
                        int(item["previous_price_cents"])
                        if item.get("previous_price_cents") is not None
                        else None,
                        stock,
                        float(item.get("rating", 4.8)),
                        item.get("tag", "NEW"),
                        item.get("icon", "✦"),
                        item.get("theme", "violet"),
                        item.get("image_url"),
                        item.get("source_url"),
                        int(item.get("featured_rank", 100)),
                    ),
                )
                product_id = cur.fetchone()[0]
                if stock > 0:
                    cur.execute(
                        "SELECT record_stock_movement(%s, %s, %s, 'seed', NULL)",
                        (product_id, stock, stock),
                    )

            # Pre-create physical replication slot for pg-2 initial basebackup
            cur.execute(
                """
                SELECT pg_create_physical_replication_slot('pg2_slot')
                WHERE NOT EXISTS (
                    SELECT 1 FROM pg_replication_slots WHERE slot_name = 'pg2_slot'
                )
                """
            )

        conn.commit()
        print("[02-seed] Seeded roles, 52 users, products, hash-chained ledger, and pg2_slot.", flush=True)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
