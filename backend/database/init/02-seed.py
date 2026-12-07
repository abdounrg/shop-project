#!/usr/bin/env python3
"""
02-seed.py — Fast, Idempotent Pluggable Catalogue & Hash-Chained Ledger Seeder
"""

import os
import psycopg2

DB_NAME = os.environ.get("POSTGRES_DB", "shop")
APP_DB_USER = os.environ.get("APP_DB_USER", "shop_app")
APP_DB_PASSWORD = os.environ.get("APP_DB_PASSWORD", "shop_app_secret_2026")
REPLICATOR_USER = os.environ.get("REPLICATOR_USER", "replicator")
REPLICATOR_PASSWORD = os.environ.get("REPLICATOR_PASSWORD", "replicator_secret_2026")
APP_ENV = os.environ.get("APP_ENV", "development")


def main():
    if APP_ENV not in ("development", "production"):
        raise ValueError("APP_ENV must be either 'development' or 'production'.")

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
            if APP_ENV == "production":
                admin_email = os.environ.get("SEED_ADMIN_EMAIL", "").strip().lower()
                admin_password = os.environ.get("SEED_ADMIN_PASSWORD", "")
                if "@" not in admin_email or len(admin_password) < 12:
                    raise ValueError(
                        "Production first-run seeding requires SEED_ADMIN_EMAIL and "
                        "SEED_ADMIN_PASSWORD (at least 12 characters)."
                    )
                admin_name = os.environ.get("SEED_ADMIN_NAME", "Store Administrator")
                seed_users_cfg = [(admin_email, admin_name, admin_password, "admin")]
            else:
                customer_password = "Player123!"
                seed_users_cfg = [
                    (
                        "admin@pixeljinx.com",
                        "Pixel Jinx Admin",
                        "JinxAdmin123!",
                        "admin",
                    ),
                    (
                        "player@pixeljinx.com",
                        "Pixel Player",
                        customer_password,
                        "customer",
                    ),
                ]
                for idx in range(1, 51):
                    tag = f"{idx:02d}"
                    email = f"user{tag}@pixeljinx.com"
                    seed_users_cfg.append(
                        (email, f"Pixel Member {tag}", customer_password, "customer")
                    )

            seed_users = []
            password_hashes = {}
            for email, display_name, password, role in seed_users_cfg:
                if password not in password_hashes:
                    cur.execute("SELECT crypt(%s, gen_salt('bf', 12))", (password,))
                    password_hashes[password] = cur.fetchone()[0]
                username = (
                    "admin"
                    if role == "admin"
                    else email.split("@", 1)[0].split("+", 1)[0]
                )
                seed_users.append(
                    (username, email, display_name, password_hashes[password], role)
                )

            for uname, email, dname, phash, role in seed_users:
                cur.execute(
                    """
                    INSERT INTO users (username, email, display_name, password_hash, role)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (email) DO NOTHING
                    """,
                    (uname, email, dname, phash, role),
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
        print(
            f"[02-seed] Seeded roles, {len(seed_users)} users, and pg2_slot.",
            flush=True,
        )
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
