# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV OPENDASHBOARDS_SELF_HOSTED=1 NEXT_TELEMETRY_DISABLED=1 OPENUI_TELEMETRY_DISABLED=1
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,target=/pnpm-store pnpm install --frozen-lockfile --store-dir /pnpm-store
COPY . .
RUN pnpm build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    OPENUI_TELEMETRY_DISABLED=1 \
    OPENDASHBOARDS_SELF_HOSTED=1 \
    PORT=3000
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/config ./config
COPY --from=build --chown=node:node /app/next.config.ts /app/package.json ./
COPY --chown=node:node db/migrations ./db/migrations
COPY --chown=node:node scripts/db-migrate.mjs scripts/init-reporting.mjs scripts/start-container.sh ./scripts/
USER node
EXPOSE 3000
CMD ["sh", "scripts/start-container.sh"]
