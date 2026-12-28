FROM node:22-alpine
WORKDIR /app
COPY app/ /app/
ENV BOX_DATA=/data BOX_DOSSIERS=/dossiers BOX_PORT=8080 TZ=Europe/Amsterdam
VOLUME ["/data", "/dossiers"]
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/version >/dev/null || exit 1
CMD ["node", "/app/server.js"]
