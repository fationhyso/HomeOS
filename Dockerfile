FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY homeos-ui/package.json homeos-ui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY homeos-ui .
RUN npm run build

FROM node:24-bookworm-slim AS parts
WORKDIR /app
COPY homeos-engine/package.json homeos-engine/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
# Reads the health report of hard drives and SSDs.
RUN apt-get update && apt-get install -y --no-install-recommends smartmontools && rm -rf /var/lib/apt/lists/*
COPY --from=docker:29.10.2-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/bin/docker-compose
COPY --from=parts /app/node_modules node_modules
COPY homeos-engine/package.json ./
COPY homeos-engine/src src
COPY --from=web /app/dist web
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1/v1/users/status').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/main.ts"]
