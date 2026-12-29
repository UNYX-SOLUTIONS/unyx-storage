# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS builder

RUN npm install -g pnpm@12.30.1

ENV NEXT_TELEMETRY_DISABLED=1

ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}

WORKDIR /app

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

RUN npm install -g pnpm@12.30.1

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

WORKDIR /app

COPY --from=builder --chown=node:node /app ./

USER node

EXPOSE 3000

CMD ["pnpm", "--filter", "@unyx/web", "start"]
