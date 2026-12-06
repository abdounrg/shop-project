FROM postgres:16-alpine

RUN apk add --no-cache \
    bash \
    curl \
    iproute2 \
    python3 \
    py3-psycopg2 \
    su-exec

COPY postgresql.conf /etc/postgresql/postgresql.conf
COPY pg_hba.conf /etc/postgresql/pg_hba.conf
COPY seed_catalog.json /etc/postgresql/seed_catalog.json
COPY pg-healthd.py /usr/local/bin/pg-healthd.py
COPY entrypoint-primary.sh /usr/local/bin/entrypoint-primary.sh
COPY entrypoint-standby.sh /usr/local/bin/entrypoint-standby.sh
COPY init/01-schema.sql /docker-entrypoint-initdb.d/01-schema.sql
COPY init/02-seed.py /docker-entrypoint-initdb.d/02-seed.py
COPY migrations/001_fulfillment_order_lifecycle.sql /usr/local/share/pixel-jinx/001_fulfillment_order_lifecycle.sql
COPY migrations/002_verified_reviews.sql /usr/local/share/pixel-jinx/002_verified_reviews.sql
COPY migrations/003_customer_support.sql /usr/local/share/pixel-jinx/003_customer_support.sql

# Defensive CRLF -> LF stripping so builds succeed even on Windows CRLF checkouts
RUN sed -i 's/\r$//' \
    /etc/postgresql/postgresql.conf \
    /etc/postgresql/pg_hba.conf \
    /usr/local/bin/pg-healthd.py \
    /usr/local/bin/entrypoint-primary.sh \
    /usr/local/bin/entrypoint-standby.sh \
    /docker-entrypoint-initdb.d/01-schema.sql \
    /docker-entrypoint-initdb.d/02-seed.py \
    /usr/local/share/pixel-jinx/001_fulfillment_order_lifecycle.sql \
    /usr/local/share/pixel-jinx/002_verified_reviews.sql \
    /usr/local/share/pixel-jinx/003_customer_support.sql && \
    chmod +x \
    /usr/local/bin/pg-healthd.py \
    /usr/local/bin/entrypoint-primary.sh \
    /usr/local/bin/entrypoint-standby.sh \
    /docker-entrypoint-initdb.d/02-seed.py

EXPOSE 5432 8008
