#!/usr/bin/env bash
set -euo pipefail

export LB_ID="${LB_ID:-lb-1}"
export VRRP_STATE="${VRRP_STATE:-MASTER}"
export VRRP_PRIORITY="${VRRP_PRIORITY:-150}"
export UNICAST_SRC_IP="${UNICAST_SRC_IP:-10.10.10.2}"
export UNICAST_PEER_IP="${UNICAST_PEER_IP:-10.10.10.3}"
export VIP_ADDR="${VIP_ADDR:-10.10.10.100}"
export APP_ENV="${APP_ENV:-development}"
export LOAD_TEST_BYPASS_ENABLED="${LOAD_TEST_BYPASS_ENABLED:-false}"
export LOAD_TEST_BYPASS_TOKEN="${LOAD_TEST_BYPASS_TOKEN:-}"

if [[ "$APP_ENV" != "development" && "$APP_ENV" != "production" ]]; then
    echo "[$LB_ID] ERROR: APP_ENV must be development or production." >&2
    exit 1
fi

if [[ "$APP_ENV" == "production" && "$LOAD_TEST_BYPASS_ENABLED" == "true" ]]; then
    echo "[$LB_ID] ERROR: The load-test login bypass must not be enabled in production." >&2
    exit 1
fi

if [[ "$LOAD_TEST_BYPASS_ENABLED" == "true" && ${#LOAD_TEST_BYPASS_TOKEN} -lt 32 ]]; then
    echo "[$LB_ID] ERROR: LOAD_TEST_BYPASS_TOKEN must be at least 32 characters when enabled." >&2
    exit 1
fi

if [[ "$LOAD_TEST_BYPASS_ENABLED" != "true" && "$LOAD_TEST_BYPASS_ENABLED" != "false" ]]; then
    echo "[$LB_ID] ERROR: LOAD_TEST_BYPASS_ENABLED must be true or false." >&2
    exit 1
fi

# Dynamically discover which container ethX interface is attached to edge_net (10.10.10.0/24)
# (Docker attaches multi-network interfaces in non-guaranteed eth0/eth1 order!)
EDGE_IFACE="$(ip -o -4 addr show | awk '$4 ~ /^10\.10\.10\./ {print $2; exit}')"
if [ -z "$EDGE_IFACE" ]; then
    echo "[$LB_ID] ERROR: Could not locate edge_net (10.10.10.0/24) interface!" >&2
    ip -4 addr show >&2
    exit 1
fi
export EDGE_IFACE

echo "[$LB_ID] Detected edge_net interface: ${EDGE_IFACE} (src=${UNICAST_SRC_IP}, peer=${UNICAST_PEER_IP}, VIP=${VIP_ADDR})"

envsubst '${LB_ID} ${VRRP_STATE} ${VRRP_PRIORITY} ${EDGE_IFACE} ${UNICAST_SRC_IP} ${UNICAST_PEER_IP} ${VIP_ADDR}' \
    < /etc/keepalived/keepalived.conf.tmpl \
    > /etc/keepalived/keepalived.conf

# Clean stale PID files if container was forcefully restarted
rm -f /run/keepalived.pid /run/vrrp.pid /var/run/keepalived.pid /var/run/vrrp.pid

haproxy -W -db -f /usr/local/etc/haproxy/haproxy.cfg &
HAPROXY_PID=$!

# Give HAProxy 300ms to open :8404/health before Keepalived starts VRRP health tracking
sleep 0.3

keepalived --dont-fork --log-console --use-file=/etc/keepalived/keepalived.conf &
KEEPALIVED_PID=$!

shutdown_cleanly() {
    echo "[$LB_ID] Caught termination signal — stopping Keepalived (releasing VIP) then HAProxy..."
    kill -TERM "$KEEPALIVED_PID" 2>/dev/null || true
    wait "$KEEPALIVED_PID" 2>/dev/null || true
    kill -USR1 "$HAPROXY_PID" 2>/dev/null || kill -TERM "$HAPROXY_PID" 2>/dev/null || true
    wait "$HAPROXY_PID" 2>/dev/null || true
    exit 0
}

trap shutdown_cleanly SIGTERM SIGINT

wait -n "$HAPROXY_PID" "$KEEPALIVED_PID"
EXIT_CODE=$?
echo "[$LB_ID] Process exited ($EXIT_CODE); terminating container..."
kill -TERM "$KEEPALIVED_PID" "$HAPROXY_PID" 2>/dev/null || true
exit "$EXIT_CODE"
