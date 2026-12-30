# syntax=docker/dockerfile:1.7
# UNYX Storage API — producción (multi-stage, Node.js 24 Alpine, non-root).
# Las migraciones Prisma y el bootstrap NO se ejecutan al iniciar el contenedor:
# se ejecutan manualmente según docs/DEPLOYMENT.md.

FROM node:24-alpine AS base
RUN apk add --no-cache openssl \
  && npm install -g pnpm@12.30.1
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/storage-sdk/package.json packages/storage-sdk/package.json
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @unyx/shared build \
  && pnpm --filter @unyx/api build

# Dependencias de producción estrictas de la API (incluye Prisma CLI para
# migraciones manuales) + artefactos compilados y esquema/migraciones.
FROM base AS prod-deps
ENV NODE_ENV=production
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/storage-sdk/package.json packages/storage-sdk/package.json
RUN pnpm install --frozen-lockfile --prod --filter @unyx/api...

COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY apps/api/prisma apps/api/prisma
RUN node apps/api/node_modules/prisma/build/index.js generate --schema apps/api/prisma/schema.prisma \
  && mkdir -p /app/tmp \
  && chown -R node:node /app

FROM node:24-alpine AS runner
RUN apk add --no-cache openssl
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4000 \
    UPLOAD_TEMP_DIR=/app/tmp
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/server.js"]
