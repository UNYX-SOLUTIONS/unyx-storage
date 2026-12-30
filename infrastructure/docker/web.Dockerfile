# syntax=docker/dockerfile:1.7
# Panel administrativo UNYX Storage — Next.js 15 standalone (Node.js 24 Alpine, non-root).
# El BFF consume la API por la red interna Docker (API_INTERNAL_URL).

FROM node:24-alpine AS base
RUN apk add --no-cache libc6-compat \
  && npm install -g pnpm@12.30.1
WORKDIR /app

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_STANDALONE=true
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/storage-sdk/package.json packages/storage-sdk/package.json
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @unyx/shared build \
  && pnpm --filter @unyx/web build

FROM node:24-alpine AS runner
RUN apk add --no-cache libc6-compat
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
RUN mkdir -p /app/apps/web/.next/cache \
  && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
