#!/usr/bin/env bash
set -euo pipefail

export PGDATA="${PGDATA:-/var/lib/postgresql/data}"
export POSTGRES_DB="${POSTGRES_DB:-shop}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-postgres_super_2026}"

if [[ "${APP_ENV:-development}" == "production" ]]; then
    for secret_name in POSTGRES_PASSWORD APP_DB_PASSWORD REPLICATOR_PASSWORD; do
        secret_value="${!secret_name:-}"
        if [[ ${#secret_value} -lt 24 ||
              "$secret_value" == "postgres_super_2026" ||
              "$secret_value" == "shop_app_secret_2026" ||
              "$secret_value" == "replicator_secret_2026" ]]; then
            echo "[entrypoint-primary] Production requires unique database secrets of at least 24 characters ($secret_name)." >&2
            exit 1
        fi
    done
fi

mkdir -p "$PGDATA" /var/run/postgresql
chown -R postgres:postgres "$PGDATA" /var/run/postgresql
chmod 0700 "$PGDATA"

# Start epoch-fence-aware sidecar health daemon on :8008 immediately
su-exec postgres python3 /usr/local/bin/pg-healthd.py &

# ANTI-SPLIT-BRAIN GUARD: Refuse to boot PostgreSQL if node is fenced!
if [ -f "$PGDATA/.fenced" ]; then
    echo "[entrypoint-primary] CRITICAL: $PGDATA/.fenced detected! Refusing to start PostgreSQL to prevent split-brain." >&2
    echo "[entrypoint-primary] Run scripts/rejoin-old-primary.sh (or .ps1) to pg_rewind and re-attach cleanly." >&2
    wait
    exit 1
fi

# First-time bootstrap ONLY if volume is empty
if [ ! -s "$PGDATA/PG_VERSION" ]; then
    echo "[entrypoint-primary] Initializing fresh PostgreSQL 16 primary cluster with data checksums..."
    PWFILE="$(mktemp)"
    printf "%s" "$POSTGRES_PASSWORD" > "$PWFILE"
    chown postgres:postgres "$PWFILE"
    chmod 0600 "$PWFILE"

    su-exec postgres initdb \
        -D "$PGDATA" \
        --username=postgres \
        --pwfile="$PWFILE" \
        --encoding=UTF8 \
        --locale=C \
        --data-checksums \
        --auth-local=trust \
        --auth-host=scram-sha-256

    rm -f "$PWFILE"

    # Start temporary local-only server (zero TCP sockets) to apply schema & seed atomically
    su-exec postgres pg_ctl -D "$PGDATA" \
        -o "-c listen_addresses='' -c config_file=/etc/postgresql/postgresql.conf -c hba_file=/etc/postgresql/pg_hba.conf" \
        -w start

    su-exec postgres psql -v ON_ERROR_STOP=1 --username postgres --dbname postgres \
        -c "CREATE DATABASE \"${POSTGRES_DB}\";"

    su-exec postgres psql -v ON_ERROR_STOP=1 --username postgres --dbname "$POSTGRES_DB" \
        -f /docker-entrypoint-initdb.d/01-schema.sql

    su-exec postgres python3 /docker-entrypoint-initdb.d/02-seed.py
    su-exec postgres psql -v ON_ERROR_STOP=1 --username postgres --dbname "$POSTGRES_DB" \
        -f /docker-entrypoint-initdb.d/03-seed-products.sql

    su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop
    echo "[entrypoint-primary] Bootstrap complete."
else
    if [ -f "$PGDATA/standby.signal" ]; then
        echo "[entrypoint-primary] Existing PGDATA has standby.signal -> booting as Hot Standby!"
    else
        echo "[entrypoint-primary] Existing PGDATA found -> booting as Primary!"
    fi
fi

exec su-exec postgres postgres \
    -D "$PGDATA" \
    -c config_file=/etc/postgresql/postgresql.conf \
    -c hba_file=/etc/postgresql/pg_hba.conf
