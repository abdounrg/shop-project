# 04 — Networking, HAProxy 3.0, Keepalived Unicast VRRP & Docker Topology

> **Tier:** Tier 0 — Edge Gateway & High-Availability Load-Balancing Layer (`edge-router`, `lb-1`, `lb-2`) + 3-Zone Docker Compose Fabric  
> **Technologies:** HAProxy 3.0 (`haproxy:3.0-alpine`) · Keepalived (Unicast VRRP VRID 51) · Linux `iproute2` / `tc netem` / `iptables` · Docker Compose IPAM

---

## 1. Why Our Ingress Eliminates the Single Point of Failure

Most student projects deploy **one** Nginx or HAProxy container as the load balancer—making the load balancer itself a Single Point of Failure (SPOF). Our platform deploys a true production edge topology:

1. **`lb-1` (`10.10.10.2`, VRRP `MASTER`, priority `150`)** and **`lb-2` (`10.10.10.3`, VRRP `BACKUP`, priority `100`)** both run **HAProxy 3.0 + Keepalived**.
2. They share floating **Virtual IP `10.10.10.100/24`** on `edge_net` using **Unicast VRRP** (`unicast_src_ip` / `unicast_peer`), which avoids multicast `224.0.0.18` IGMP snooping issues on Docker Linux bridges.
3. Keepalived executes `chk_haproxy` (`curl -fsS http://127.0.0.1:8404/health`) every `1s` (`fall 2`, `weight -60`):
   - If `lb-1` is killed (`docker kill lb-1`), frozen (`docker pause lb-1`), or its HAProxy process crashes, priority drops or VRRP advertisements stop.
   - Within **~1.5 seconds**, `lb-2` transitions to `MASTER`, binds `10.10.10.100/24`, and broadcasts **3 Gratuitous ARP frames** (`garp_master_repeat 3`).
4. **`edge-router` (`10.10.10.254`, publishing host `8080:80`)** models the upstream ISP L2 router on `edge_net`, forwarding host traffic (`http://localhost:8080`) to `10.10.10.100:80` with `timeout connect 650ms` and `retries 4` so even Windows WSL2 / macOS Docker Desktop browsers survive `lb-1` death with **zero dropped clicks**.

---

## 2. Dynamic Interface Discovery (`backend/gateway/lb/entrypoint.sh`)

Because `lb-1` and `lb-2` attach to **two** networks (`edge_net` `10.10.10.0/24` and `app_net` `10.10.20.0/24`), Docker does not guarantee whether `10.10.10.x` lands on `eth0` or `eth1`. Hardcoding `interface eth0` in `keepalived.conf` breaks VRRP whenever Docker attaches `app_net` first.

Our `backend/gateway/lb/entrypoint.sh` dynamically queries the Linux kernel routing table at boot:
```bash
EDGE_IFACE="$(ip -o -4 addr show | awk '$4 ~ /^10\.10\.10\./ {print $2; exit}')"
```
and injects `${EDGE_IFACE}` into `keepalived.conf.tmpl` via `envsubst`, ensuring 100% deterministic VRRP binding on every host OS.

---

## 3. HAProxy 3.0 Design Choices & Justifications (`backend/gateway/lb/haproxy.cfg`)

| Directive | Pool / Scope | Systems & Network Engineering Justification |
|---|---|---|
| `balance leastconn` | `app_pool` (`app-1`, `app-2`) | **Gray-Failure Immunity:** Under asymmetric latency (e.g., GC pause or `650ms tc netem` delay on `app-1`), `roundrobin` blindly sends 50% of requests to the slow node, exhausting worker queues. `leastconn` sees in-flight requests accumulating on `app-1` and dynamically shifts ~85%+ of traffic to fast `app-2` (proven live in Test `T3`). |
| `balance roundrobin` | `web_pool` (`web-1`, `web-2`) | Static Nginx asset delivery is uniform, sub-millisecond, and CPU-light; equal cyclic distribution is optimal. |
| `http-check send meth GET uri /health/ready` | `app_pool` | **Active Layer-7 Readiness:** Probes database-fabric reachability every `1500ms` (`fall 2 rise 2`). Isolates hung (`docker pause`) or network-partitioned (`iptables DROP` to `10.10.30.0/24`) app servers within ~3s, while keeping app nodes `UP` in Read-Only mode when only Primary DB `pg-1` is down. |
| `on-marked-down shutdown-sessions` | `app_pool` & `web_pool` | Immediately terminates stalled keep-alive / in-flight TCP sockets when a server fails health checks instead of letting clients wait on dead connections. |
| `retries 2` + `option redispatch` + `retry-on conn-failure empty-response response-timeout 502 503` | `app_pool` | Transparently re-dispatches failed requests onto the surviving healthy app server. **Safe on mutating endpoints ONLY because our API enforces strict idempotency** (`PUT /api/cart/:id` absolute quantities and `POST /api/orders` UUID `Idempotency-Key`). |
| `stick-table type ip size 10k expire 60s store http_req_rate(60s)` | `frontend http_in` (`/api/auth/login`) | Layer-7 edge brute-force protection returning RFC 9457 `429 Too Many Requests` if a single IP exceeds 30 login POSTs/min (with toggleable `X-Load-Test-Bypass` header for the 50-user automated race test). |
| `X-Request-ID`, `X-LB-Node`, `X-App-Node`, `X-Web-Node` | Response Headers | End-to-end packet provenance rendered live in the browser's NOC X-Ray Drawer and `shopctl`. |

---

## 4. Strict 3-Zone Docker Compose Security Rules (`docker-compose.yml`)

1. **`edge_net` (`10.10.10.0/24`):** Ingress DMZ containing `edge-router` (`.254`), VRRP VIP (`.100`), `lb-1` (`.2`), `lb-2` (`.3`), `web-1` (`.11`), `web-2` (`.12`).
2. **`app_net` (`10.10.20.0/24`, `internal: true`):** Internal application fabric connecting `lb-1`/`lb-2` (`.2`/`.3`) to `app-1`/`app-2` (`.11`/`.12`). No external NAT gateway.
3. **`data_net` (`10.10.30.0/24`, `internal: true`):** Isolated database zone connecting `app-1`/`app-2` (`.11`/`.12`) to `pg-1`/`pg-2` (`.21`/`.22`). Inaccessible from `web-*`, `lb-*`, `edge-router`, and the host OS.
4. **Linux Capabilities (`cap_add`):**
   - `lb-1`, `lb-2`: `NET_ADMIN`, `NET_RAW`, `NET_BROADCAST` + `sysctls: net.ipv4.ip_nonlocal_bind=1` (required for Keepalived raw VRRP IP protocol 112 sockets and VIP assignment).
   - `app-1`, `app-2`: `NET_ADMIN` (allows automated chaos tests to inject real Linux kernel `tc qdisc netem delay 650ms` and `iptables` zone partitions).
5. **Windows/Linux Line-Ending Hardening:** `.gitattributes` enforces `eol=lf` AND every `Dockerfile` runs `sed -i 's/\r$//'` during image build so containers boot identically whether cloned on Windows or Linux.
