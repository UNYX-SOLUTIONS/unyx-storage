# Changelog — UNYX Storage

## [0.1.0] — 2026-12-29 — Fase S01 (parcial: verificación Docker pendiente)

### Añadido

- Monorepo pnpm con `apps/api`, `apps/web`, `packages/shared` y `packages/storage-sdk`.
- Backend Fastify en TypeScript con validación de entorno Zod, Helmet, CORS, rate limit, Swagger/OpenAPI.
- Endpoints `GET /health` y `GET /ready` con chequeos reales de PostgreSQL y S3.
- SDK S3 con `ensureBucket`, `bucketExists` y `headBucket`.
- Script `infrastructure/scripts/init-buckets.mjs`.
- Frontend Next.js mínimo con estado real de API, PostgreSQL y S3.
- `docker-compose.yml` con PostgreSQL 17, RustFS 1.1.0, init de bucket, API y web.
- Dockerfiles multi-stage para API y web.
- Scripts de inicio/detención en PowerShell y shell POSIX.
- Documentación base: `MASTER.md`, `ARCHITECTURE.md`, `API.md`, `DEVELOPMENT.md`, `SECURITY.md`.
- Pruebas unitarias Vitest para rutas de sistema (5 pruebas).

### Decisión destacada

- MinIO verificado como archivado en GitHub y sin repositorio disponible en Docker Hub; se sustituye por RustFS 1.1.0 (Apache-2.0) documentando la decisión en `docs/MASTER.md`.

### Limitaciones conocidas

- Docker no está instalado en el host local; no se ejecutaron pruebas de contenedores, conectividad interna ni persistencia.
- Prisma, proyectos, API Keys y toda la funcionalidad de negocio quedan para S02+.
