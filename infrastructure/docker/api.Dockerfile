# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS builder

RUN npm install -g pnpm@12.30.1

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/storage-sdk/package.json packages/storage-sdk/package.json

RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/storage-sdk packages/storage-sdk
COPY apps/api apps/api
COPY infrastructure/scripts/init-buckets.mjs infrastructure/scripts/init-buckets.mjs

RUN pnpm --filter @unyx/shared build \
  && pnpm --filter @unyx/storage-sdk build \
  && pnpm --filter @unyx/api build

FROM node:24-alpine AS runner

ENV NODE_ENV=production

WORKDIR /app

COPY --from=builder --chown=node:node /app ./

USER node

EXPOSE 4000

CMD ["node", "apps/api/dist/server.js"]
