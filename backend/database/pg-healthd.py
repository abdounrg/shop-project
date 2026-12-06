#!/usr/bin/env python3
"""
pg-healthd.py — Epoch-Fence-Aware PostgreSQL 16 Sidecar Health Daemon (:8008)

Exposes:
  GET /status  -> Full JSON telemetry (role, timeline_id, wal_lsn, lag, fenced, replicas)
  GET /primary -> 200 OK iff reachable, NOT fenced, and NOT pg_is_in_recovery()
  GET /standby -> 200 OK iff reachable, NOT fenced, and pg_is_in_recovery()
"""

import json
import os
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import psycopg2
import psycopg2.extras

PGDATA = os.environ.get("PGDATA", "/var/lib/postgresql/data")
FENCE_FILE = os.path.join(PGDATA, ".fenced")
NODE_ID = os.environ.get("NODE_ID", socket.gethostname())
NODE_IP = os.environ.get("NODE_IP", "127.0.0.1")
PORT = int(os.environ.get("HEALTHD_PORT", "8008"))
DB_NAME = os.environ.get("POSTGRES_DB", "shop")


def probe_postgres():
    fenced = os.path.exists(FENCE_FILE)
    base = {
        "node_id": NODE_ID,
        "ip": NODE_IP,
        "reachable": False,
        "in_recovery": None,
        "role": "fenced" if fenced else "offline",
        "timeline_id": None,
        "wal_lsn": None,
        "receive_lsn": None,
        "replay_lag_bytes": None,
        "replay_lag_ms": None,
        "sync_mode": None,
        "replicas": [],
        "fenced": fenced,
    }
    if fenced:
        return base

    conn = None
    try:
        conn = psycopg2.connect(
            host="/var/run/postgresql",
            user="postgres",
            dbname=DB_NAME,
            connect_timeout=1,
        )
        conn.autocommit = True
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute(
                """
                SELECT
                    pg_is_in_recovery() AS in_recovery,
                    (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline_id,
                    current_setting('synchronous_standby_names') AS sync_names
                """
            )
            row = cur.fetchone()
            in_recovery = bool(row["in_recovery"])
            timeline_id = int(row["timeline_id"])
            sync_names = (row["sync_names"] or "").strip()

            base["reachable"] = True
            base["in_recovery"] = in_recovery
            base["timeline_id"] = timeline_id
            base["role"] = "standby" if in_recovery else "primary"
            base["sync_mode"] = "sync" if sync_names else "async"

            if not in_recovery:
                cur.execute("SELECT pg_current_wal_lsn()::text AS lsn")
                base["wal_lsn"] = cur.fetchone()["lsn"]
                base["replay_lag_bytes"] = 0
                base["replay_lag_ms"] = 0.0

                cur.execute(
                    """
                    SELECT
                        application_name,
                        client_addr::text AS client_addr,
                        state,
                        sync_state,
                        sent_lsn::text AS sent_lsn,
                        replay_lsn::text AS replay_lsn,
                        COALESCE(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)::bigint AS lag_bytes
                    FROM pg_stat_replication
                    """
                )
                base["replicas"] = [dict(r) for r in cur.fetchall()]
            else:
                cur.execute(
                    """
                    SELECT
                        pg_last_wal_receive_lsn()::text AS receive_lsn,
                        pg_last_wal_replay_lsn()::text AS replay_lsn,
                        COALESCE(
                            pg_wal_lsn_diff(
                                COALESCE(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()),
                                pg_last_wal_replay_lsn()
                            ),
                            0
                        )::bigint AS lag_bytes,
                        CASE
                            WHEN pg_last_wal_receive_lsn() IS DISTINCT FROM pg_last_wal_replay_lsn()
                                 AND pg_last_xact_replay_timestamp() IS NOT NULL
                            THEN GREATEST(0, EXTRACT(EPOCH FROM (now() - pg_last_xact_replay_timestamp())) * 1000.0)
                            ELSE 0.0
                        END AS lag_ms
                    """
                )
                srow = cur.fetchone()
                base["receive_lsn"] = srow["receive_lsn"]
                base["wal_lsn"] = srow["replay_lsn"] or srow["receive_lsn"]
                base["replay_lag_bytes"] = int(srow["lag_bytes"] or 0)
                base["replay_lag_ms"] = round(float(srow["lag_ms"] or 0.0), 2)
    except Exception as exc:
        base["error"] = str(exc)
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    return base


class HealthHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return  # Keep container stderr clean for PostgreSQL WAL logs

    def _send(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        state = probe_postgres()

        if path == "/status":
            code = 200 if (state["reachable"] and not state["fenced"]) else 503
            self._send(code, state)
        elif path == "/primary":
            ok = state["reachable"] and (not state["fenced"]) and (state["in_recovery"] is False)
            self._send(200 if ok else 503, state)
        elif path == "/standby":
            ok = state["reachable"] and (not state["fenced"]) and (state["in_recovery"] is True)
            self._send(200 if ok else 503, state)
        else:
            self._send(404, {"error": "not_found"})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), HealthHandler)
    print(f"[pg-healthd] Listening on 0.0.0.0:{PORT} for {NODE_ID} ({NODE_IP})", flush=True)
    server.serve_forever()
