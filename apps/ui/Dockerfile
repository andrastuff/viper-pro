# viper-ui: Next.js standalone server (landing /, chat /chat, panel /embed, embed.js loader).
# LAUNCHPAD_URL, LAUNCHPAD_ACCOUNT_TYPE and VIPER_HOST_URL are read by next.config.ts at BUILD time
# (env inlining + rewrites), so build one image per environment:
#   docker build --build-arg LAUNCHPAD_URL=https://workspace.duluin.com --build-arg VIPER_HOST_URL=http://viper-host:4300 -t viper-ui .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG LAUNCHPAD_URL=http://localhost:3003
ARG LAUNCHPAD_ACCOUNT_TYPE=launchpad_workspace
ARG VIPER_HOST_URL=http://viper-host:4300
# http = real data through viper-host (U2-01 done); mock = scripted scenarios without a backend.
ARG NEXT_PUBLIC_VIPER_DRIVER=http
ARG NEXT_PUBLIC_VIPER_API_URL=/viper-api
ARG NEXT_PUBLIC_STREAM_RESPONSE=true
# Host apps allowed to frame /embed (CSP frame-ancestors, postMessage allowlist), comma separated.
ARG NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS=https://workspace.duluin.com
# Viper Pro: own login instead of launchpad SSO, Pro branding and the model picker. Baked at build like the rest.
ARG STANDALONE_AUTH=false
ARG NEXT_PUBLIC_VIPER_EDITION=
ARG NEXT_PUBLIC_ENABLE_MULTI_MODEL=false
ENV LAUNCHPAD_URL=$LAUNCHPAD_URL LAUNCHPAD_ACCOUNT_TYPE=$LAUNCHPAD_ACCOUNT_TYPE VIPER_HOST_URL=$VIPER_HOST_URL \
    STANDALONE_AUTH=$STANDALONE_AUTH NEXT_PUBLIC_VIPER_EDITION=$NEXT_PUBLIC_VIPER_EDITION \
    NEXT_PUBLIC_ENABLE_MULTI_MODEL=$NEXT_PUBLIC_ENABLE_MULTI_MODEL \
    NEXT_PUBLIC_VIPER_DRIVER=$NEXT_PUBLIC_VIPER_DRIVER NEXT_PUBLIC_VIPER_API_URL=$NEXT_PUBLIC_VIPER_API_URL \
    NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS=$NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS \
    NEXT_PUBLIC_STREAM_RESPONSE=$NEXT_PUBLIC_STREAM_RESPONSE \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -q -O /dev/null http://127.0.0.1:3100/ || exit 1
CMD ["node", "server.js"]
