#!/usr/bin/env bash
set -euo pipefail

export PGDATA="${PGDATA:-/var/lib/postgresql/data}"
export POSTGRES_DB="${POSTGRES_DB:-shop}"
export PRIMARY_HOST="${PRIMARY_HOST:-10.10.30.21}"
export REPLICATOR_USER="${REPLICATOR_USER:-replicator}"
export REPLICATOR_PASSWORD="${REPLICATOR_PASSWORD:-replicator_secret_2026}"
export REPLICATION_SLOT="${REPLICATION_SLOT:-pg2_slot}"

if [[ "${APP_ENV:-development}" == "production" ]]; then
    for secret_name in POSTGRES_PASSWORD APP_DB_PASSWORD REPLICATOR_PASSWORD; do
        secret_value="${!secret_name:-}"
        if [[ ${#secret_value} -lt 24 ||
              "$secret_value" == "postgres_super_2026" ||
              "$secret_value" == "shop_app_secret_2026" ||
              "$secret_value" == "replicator_secret_2026" ]]; then
            echo "[entrypoint-standby] Production requires unique database secrets of at least 24 characters ($secret_name)." >&2
            exit 1
        fi
    done
fi

mkdir -p "$PGDATA" /var/run/postgresql
chown -R postgres:postgres "$PGDATA" /var/run/postgresql
chmod 0700 "$PGDATA"

# Start epoch-fence-aware sidecar health daemon on :8008 immediately
su-exec postgres python3 /usr/local/bin/pg-healthd.py &

# ANTI-SPLIT-BRAIN GUARD
if [ -f "$PGDATA/.fenced" ]; then
    echo "[entrypoint-standby] CRITICAL: $PGDATA/.fenced detected! Refusing to start PostgreSQL to prevent split-brain." >&2
    wait
    exit 1
fi

if [ ! -s "$PGDATA/PG_VERSION" ]; then
    echo "[entrypoint-standby] Waiting for initial primary ${PRIMARY_HOST}:8008/primary to be ready..."
    until curl -fsS "http://${PRIMARY_HOST}:8008/primary" >/dev/null 2>&1; do
        sleep 1
    done

    echo "[entrypoint-standby] Cloning primary ${PRIMARY_HOST} via pg_basebackup (streaming WAL + standby.signal)..."
    rm -rf "${PGDATA:?}"/*

    # Ensure replication slot exists on primary before basebackup
    PGPASSWORD="$POSTGRES_PASSWORD" su-exec postgres psql \
        -h "$PRIMARY_HOST" -p 5432 -U postgres -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
        -c "SELECT pg_create_physical_replication_slot('${REPLICATION_SLOT}') WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = '${REPLICATION_SLOT}');"

    PGPASSWORD="$REPLICATOR_PASSWORD" su-exec postgres pg_basebackup \
        -h "$PRIMARY_HOST" \
        -p 5432 \
        -U "$REPLICATOR_USER" \
        -D "$PGDATA" \
        -Fp -Xs -P -R \
        -S "$REPLICATION_SLOT"

    # Append application_name so pg_stat_replication clearly identifies node_id (pg-2)
    cat >> "$PGDATA/postgresql.auto.conf" <<EOF
primary_conninfo = 'host=${PRIMARY_HOST} port=5432 user=${REPLICATOR_USER} password=${REPLICATOR_PASSWORD} application_name=${NODE_ID:-pg-2}'
primary_slot_name = '${REPLICATION_SLOT}'
EOF

    chown -R postgres:postgres "$PGDATA"
    chmod 0700 "$PGDATA"
    echo "[entrypoint-standby] Base backup complete; standby.signal created."
else
    if [ -f "$PGDATA/standby.signal" ]; then
        echo "[entrypoint-standby] Existing PGDATA found with standby.signal -> resuming Hot Standby."
    else
        echo "[entrypoint-standby] Existing PGDATA found WITHOUT standby.signal -> resuming as Promoted Primary!"
    fi
fi

exec su-exec postgres postgres \
    -D "$PGDATA" \
    -c config_file=/etc/postgresql/postgresql.conf \
    -c hba_file=/etc/postgresql/pg_hba.conf
