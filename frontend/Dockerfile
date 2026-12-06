# =============================================================================
# TIER 1 — STATELESS FRONTEND WEB SERVER (web-1, web-2)
# Multi-stage build: compiles React 19 + TypeScript + Tailwind CSS static
# bundle, then serves purely static assets via isolated nginx:alpine (:80).
# Zero server-side sessions, zero app_net/data_net access.
# =============================================================================
FROM node:22-alpine AS builder
WORKDIR /build
COPY package.json ./
RUN npm install
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM nginx:1.27-alpine
ENV WEB_ID=web-1
ENV NGINX_ENVSUBST_FILTER=^WEB_ID$

RUN apk add --no-cache curl && rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/templates/default.conf.template
RUN sed -i 's/\r$//' /etc/nginx/templates/default.conf.template
COPY --from=builder /build/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=3s --timeout=2s --start-period=3s --retries=2 \
    CMD curl -fsS http://127.0.0.1:80/healthz >/dev/null || exit 1
