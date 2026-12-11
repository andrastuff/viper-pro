# viper-core: Viper Pro core (API :4400 + Telegram channel). Tanpa UI.
# Build context = apps/core (vendor/ berisi tgz engine). Data (SQLite, artifacts) ada di volume /data, bukan di image.
#   docker build -t viper-core:local apps/core

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build \
 && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    VIPER_PRO_LISTEN_HOST=0.0.0.0 \
    VIPER_PRO_PORT=4400 \
    VIPER_PRO_WORKSPACE_ROOT=/data \
    VIPER_DB_DRIVER=sqlite \
    VIPER_DB_DIR=.viper/db
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git procps \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app /data \
 && chown node:node /app /data
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node skills ./skills
USER node
VOLUME ["/data"]
EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4400/health/ready', { signal: AbortSignal.timeout(3000) }).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
