FROM haproxy:3.0-alpine
USER root
RUN apk add --no-cache curl iproute2
COPY haproxy.cfg /usr/local/etc/haproxy/haproxy.cfg
RUN sed -i 's/\r$//' /usr/local/etc/haproxy/haproxy.cfg && \
    haproxy -c -f /usr/local/etc/haproxy/haproxy.cfg
EXPOSE 80
CMD ["haproxy", "-W", "-db", "-f", "/usr/local/etc/haproxy/haproxy.cfg"]
