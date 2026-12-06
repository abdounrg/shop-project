# =============================================================================
# TIER 2 — STATELESS EXPRESS.JS APPLICATION SERVER (app-1, app-2)
# Includes iproute2 (tc netem) + iptables for real Linux gray-failure &
# zone-partition chaos testing.
# =============================================================================
FROM node:22-alpine AS builder
WORKDIR /build
COPY package.json ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache \
    bash \
    curl \
    iproute2 \
    iproute2-tc \
    iptables

WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY --from=builder /build/dist ./dist

EXPOSE 8000
HEALTHCHECK --interval=3s --timeout=2s --start-period=5s --retries=2 \
    CMD curl -fsS http://127.0.0.1:8000/health/live >/dev/null || exit 1

CMD ["node", "dist/index.js"]
