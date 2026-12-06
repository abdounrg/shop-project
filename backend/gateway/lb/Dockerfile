FROM haproxy:3.0-alpine
USER root

RUN apk add --no-cache \
    bash \
    curl \
    gettext \
    iproute2 \
    keepalived

COPY haproxy.cfg /usr/local/etc/haproxy/haproxy.cfg
COPY keepalived.conf.tmpl /etc/keepalived/keepalived.conf.tmpl
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN sed -i 's/\r$//' \
    /usr/local/etc/haproxy/haproxy.cfg \
    /etc/keepalived/keepalived.conf.tmpl \
    /usr/local/bin/entrypoint.sh && \
    chmod +x /usr/local/bin/entrypoint.sh && \
    LB_ID=lb-validate haproxy -c -f /usr/local/etc/haproxy/haproxy.cfg

EXPOSE 80 8404
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
