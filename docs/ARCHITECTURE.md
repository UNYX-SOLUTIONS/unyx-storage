# Arquitectura — UNYX Storage

**Fase actual: S08 — Preparación para despliegue manual (PREPARADA PARA DESPLIEGUE MANUAL, no desplegada ni validada en producción).** Se añaden Dockerfiles de producción, Compose base + override PostgreSQL dedicado, labels Traefik exclusivos, bootstrap CLI endurecido, Swagger deshabilitado por defecto en producción, `trustProxy` configurable y PreviewStore configurable. S07 (validación), S06 (panel + BFF) y S05 (motor) continúan vigentes.

## Visión general

```mermaid
flowchart LR
  subgraph Cliente
    Browser[Navegador<br/>Panel Next.js UI]
  end
  subgraph Next["apps/web — Next.js 15 (servidor)"]
    BFF["/api/bff/*<br/>cookies HttpOnly + proxy + refresh single-flight"]
  end
  subgraph API["apps/api — Fastify 5"]
    Guards[Auth Guards S03 + file-auth S06]
    Files[Files API S04/S05]
    Lab[Optimization Lab S06<br/>PreviewStore memoria]
    Opt[Optimization Engine S05<br/>Sharp 0.35.6]
    Admin[Projects / API Keys / Auth]
  end
  ERP[ERP ALTOSA / n8n] -->|X-API-Key + scopes| Files
  Browser -->|same-origin| BFF
  BFF -->|Bearer JWT + X-Project-Id| Files
  BFF -->|Bearer JWT + X-Project-Id| Lab
  BFF -->|Bearer JWT| Admin
  Files --> Guards
  Lab --> Guards
  Guards --> Opt
  Files --> Opt
  Opt --> Temp[Temp upload dir + Sharp cache acotada]
  Files --> PG[(PostgreSQL 16<br/>StoredFile + FileVariant + cuotas + auditoría)]
  Admin --> PG
  Files --> Provider[StorageProvider]
  Lab -. sin persistencia .-> Mem[(PreviewStore<br/>TTL 10 min · 20 · 128 MB)]
  Provider --> R2[(Cloudflare R2 privado<br/>optimized / thumbnail / original)]
```

- **Multitenant:** con API Key el proyecto se deriva de la clave; con JWT se exige `X-Project-Id` y se valida membresía/rol (`READER`/`MANAGER`/`OWNER`). Todas las consultas filtran por `projectId`.
- **R2 privado:** sin acceso público ni PUT directo público; descargas vía API Key/URL firmada o panel autenticado.
- **Dos clientes de la misma API:** el ERP usa API Keys; el panel usa JWT + BFF.

## Panel administrativo S06 (`apps/web`)

```text
apps/web/src/
├── app/
│   ├── layout.tsx, providers.tsx, page.tsx (/dashboard)
│   ├── login/page.tsx
│   ├── (app)/layout.tsx                 # SessionProvider + AppShell
│   ├── (app)/dashboard/page.tsx
│   ├── (app)/files/page.tsx
│   ├── (app)/files/[id]/page.tsx
│   ├── (app)/upload/page.tsx
│   ├── (app)/lab/page.tsx
│   ├── (app)/projects/page.tsx
│   ├── (app)/api-keys/page.tsx
│   ├── (app)/settings/page.tsx
│   └── api/bff/
│       ├── auth/login/route.ts
│       ├── auth/logout/route.ts
│       ├── status/route.ts
│       └── [...path]/route.ts           # proxy autenticado a /api/v1/*
├── components/                          # AppShell, providers, UI Radix/Tailwind, FilePreview/Thumbnail
└── lib/                                 # session.ts (cookies/CSRF/rotación), bff-client.ts, types, utils, errors
```

### Flujo de sesión y proxy

```mermaid
sequenceDiagram
  participant B as Navegador
  participant N as Next BFF
  participant A as API Fastify
  B->>N: POST /api/bff/auth/login (JSON)
  N->>N: Validar Origin y body (Zod)
  N->>A: POST /api/v1/auth/login
  A-->>N: access (15 min) + refresh (7 días)
  N-->>B: Set-Cookie HttpOnly (access path /, refresh path /api/bff) + usuario (sin tokens)
  B->>N: GET /api/bff/files (X-Project-Id)
  N->>A: GET /api/v1/files (Bearer + X-Project-Id)
  A-->>N: 200 / 401
  opt access expirado
    N->>A: POST /api/v1/auth/refresh (single-flight)
    A-->>N: nuevo par rotado
    N->>A: reintento con nuevo access
    N-->>B: respuesta + Set-Cookie actualizado
  end
  N-->>B: JSON o binario en streaming
```

- **Cookies:** `unyx_access` (HttpOnly, SameSite=Lax, path `/`, maxAge=`expires_in`), `unyx_refresh` (HttpOnly, SameSite=Lax, path `/api/bff`, 7 días). `COOKIE_SECURE=true` en HTTPS (S08).
- **CSRF:** mutaciones con `Origin` se comparan contra el origen esperado calculado con `X-Forwarded-Host`/`Host` y `X-Forwarded-Proto`/URL; sin `Origin` se permiten (CLI). El proxy inverso S08 debe preservar esos encabezados.
- **Rotación segura:** el BFF deduplica refresh concurrentes en memoria (`Map` de promesas) y conserva por 60 s el resultado de tokens recién rotados (máx. 100) para peticiones tardías que aún traen el anterior. Es por proceso; con varias réplicas se necesita sticky sessions o almacén compartido (S08).
- **Proxy `[...path]`:** reenvía solo `Authorization`, `Content-Type`, `Accept`, `If-None-Match`, `X-Project-Id`, `Idempotency-Key`; devuelve `Content-Type`, `Content-Disposition`, `Content-Length`, `Cache-Control`, `X-Request-Id`, `X-UNYX-SHA256`, `Idempotency-Replayed`. Bloquea `/auth/login|logout|refresh` en el catch-all. Descargas/miniaturas se transmiten como stream.
- **Cliente:** `bffFetch` unifica errores en `ApiClientError` con códigos mapeados a mensajes en español; TanStack Query gestiona caché/refetch; `SessionProvider` redirige a `/login` ante 401/403 y `ProjectProvider` resuelve proyecto activo (preferencia `altosa`/primer activo, persistido en localStorage) y rol.
- **Permisos UI:** oculta/deshabilita escritura según `project_role` y estado del proyecto; la API siempre revalida el permiso.

## Backend S06

- **Acceso a archivos (`modules/files/file-auth.ts`):** `createFileAccessGuard` elige API Key (`requireApiKey` + scope) o JWT (`requireAuth` + `X-Project-Id` + rol mínimo); `resolveFileActor` devuelve `{ kind:"api_key"|"user", projectId, userId, role, scopes }`. Las rutas de archivos y stats usan este guard. `projects.routes` añade `project_role` a `GET /projects/:id`.
- **Listado:** parámetro `search` (contains insensible a mayúsculas sobre nombre) combinable con filtros y paginación.
- **Stats:** `ready_file_count`, `optimized_file_count`, `original_bytes`, `primary_bytes`, `variant_bytes`, `stored_bytes`, `net_savings_bytes` (original − físico), cuota y restante.
- **Info:** `/api/v1/info` expone `limits`, `supported_formats` y `optimization_profiles` sin secretos.
- **Laboratorio (`modules/optimization/optimization.routes.ts`):** `POST /preview` (JWT + MANAGER activo), `GET /preview/:id/result?kind=optimized|thumbnail` (READER, solo creador/proyecto), `DELETE /preview/:id` (READER, idempotente). `PreviewStore` en memoria: TTL 10 min, 20 entradas, 128 MB, sin R2/BD. `optimizeExperimental` comparte el semáforo/cola/timeout del motor; `optimized.has_alpha` es real.
- **CORS:** `X-Project-Id`, `Idempotency-Key` permitidos.
- **Auditoría:** las acciones de archivos siguen registrando actor usuario o API Key; el laboratorio no persiste ni audita archivos (solo rate limit admin).

## Motor de optimización S05 (vigente)

```text
apps/api/src/modules/optimization/
├── optimization.types.ts       # ProfileDefinition, OptimizationOutcome, OptimizationError
├── optimization.profiles.ts    # Perfiles ALTOSA + resolución por categoría/PDF/unknown
├── optimization.service.ts     # Semáforo/cola acotada, timeout, ahorro mínimo, fallback/skip, optimizeExperimental
├── image-processor.ts          # Sharp: rotate, resize inside, srgb, webp, thumbnail, hasAlpha
├── image-validation.ts         # Metadatos, límites de píxeles, animados, calidad de salida, timeout
├── optimization-metrics.ts     # compressionPercent / beneficial
├── preview-store.ts            # S06: previews efímeros en memoria
└── index.ts
```

- `sharp(file, { limitInputPixels, sequentialRead })`, `.rotate()`, `.toColourspace("srgb")`, `.resize({ fit:"inside", withoutEnlargement:true })`, `.webp({ quality, lossless, effort:4 })`; miniaturas 400 px WebP 80; sin EXIF/GPS en optimizados.
- `sharp.cache({ files:0, items:0, memory:64 })`, `sharp.concurrency(1)`; semáforo `MAX_PROCESSING_CONCURRENCY=2`, cola `MAX_PROCESSING_QUEUE=10`, timeout `OPTIMIZATION_TIMEOUT_SECONDS=30`.
- **Animados** (`pages>1`) → `415 ANIMATED_IMAGE_UNSUPPORTED`; HEIC no habilitado.
- **Estados:** `NOT_REQUIRED`, `OPTIMIZED`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`, `FAILED`; política por categoría (`OPTIMIZED_ONLY`, `KEEP_ORIGINAL`, `ORIGINAL_ONLY`).
- **Timeout:** laboratorio → `504 OPTIMIZATION_TIMEOUT`; carga normal → `FALLBACK_ORIGINAL` con `optimization_error` (README de `IMAGE_OPTIMIZATION.md`).
- **Cola llena:** `503 OPTIMIZATION_BUSY` tanto en carga como en laboratorio.
- **Representaciones:** `StoredFile` = principal (`ORIGINAL`/`OPTIMIZED`); `FileVariant` = `ORIGINAL` retenido y/o `THUMBNAIL`; `stored_physical_bytes` = principal + variantes; cuota/stats sobre físico.

### Flujo de carga (API Key o JWT MANAGER/OWNER)

```mermaid
sequenceDiagram
  participant C as ERP / Panel
  participant A as API
  participant O as Optimization Engine
  participant DB as PostgreSQL
  participant R as Cloudflare R2
  C->>A: POST /api/v1/files (multipart + auth; X-Project-Id si JWT)
  A->>A: Guard (API Key scope o JWT rol) + temporal + validación MIME/SHA
  A->>O: Perfil por categoría + Sharp + validación
  O-->>A: Outcome (principal, variantes, físico)
  A->>DB: FOR UPDATE cuota (stored_physical_bytes) + PENDING
  A->>R: Subir principal + variantes según política
  A->>DB: READY + FileVariant + auditoría
  A-->>C: 201 archivo + variants[]
  A->>A: Limpiar temporal (finally)
```

## Modelo de datos

- S03: `users`, `projects`, `project_members`, `api_keys`, `refresh_sessions`, `audit_logs`, `system_settings`.
- S04/S05: `stored_files` (principal + campos de optimización y dimensiones) y `file_variants` (`original` retenido / `thumbnail`). Migraciones: `20261229154000_init`, `20261229163000_s03_auth_projects_api_keys`, `20261229170000_s04_stored_files_variants`, `20261229173000_s05_image_optimization`.
- S06 no agrega migraciones (solo endpoints, guards, stats/info, laboratorio y panel).

## Validación S07 y persistencia robusta

- **Notebook S07** (`notebooks/UNYX_Storage_Quality_Benchmark.ipynb` + `s07_benchmark_lib.py`): consume la API real; matriz 120 combinaciones, SSIM/PSNR con referencia Lanczos documentada, QR con OpenCV, visuales 1:1, benchmarks de procesamiento/almacenamiento, concurrencia 1/2/5/10/15, RSS/CPU/temporales del proceso API, auditoría PreviewStore (black-box + arnés interno + reinicio), estabilidad, HEIC e idempotencia concurrente. Resultados sanitizados en `notebooks/results/s07/`; informe en `docs/S07_QUALITY_PERFORMANCE_REPORT.md`.
- **PreviewStore** sigue en memoria por proceso (TTL 10 min, 20 entradas, 128 MB); S07 confirmó desalojo, aislamiento, borrado idempotente, pérdida tras reinicio, sin R2 y temporales limpios. No se añadió Redis ni almacenamiento distribuido.
- **Persistencia post-subida:** la transacción Prisma que marca READY/crea variantes se ejecuta con `maxWait=5000 ms`/`timeout=10000 ms` y reintentos acotados con backoff solo para errores transitorios (`isRetryablePrismaTransactionError`); los errores se registran con `app.log` y se mantiene limpieza R2/FAILED/auditoría si falla definitivamente. Corregido tras un fallo intermitente observado en S07; 3 pruebas de regresión (`prisma-errors.test.ts`).
- **Decisión de perfiles:** preliminar y conservadora (mantener perfiles vigentes) por dataset sintético; `KEEP_ORIGINAL` conserva original y aumenta el espacio físico a cambio de reducir descarga y preservar evidencia. Sin cambios en `packages/shared/src/optimization.ts`.
- **Pendiente S08:** validación multi-réplica de rate limiting/single-flight/PreviewStore, benchmarks Linux con muestras ≥20 (P95), fallos R2/TLS reales, Docker/Traefik/HTTPS; revisión humana con fotografías reales autorizadas.

## Topología de producción S08 (preparada, pendiente validar en VPS)

```mermaid
flowchart TB
  Internet((Internet/HTTPS)) --> Traefik[Traefik existente<br/>red externa TRAEFIK_NETWORK<br/>entrypoint/certresolver configurados]
  Traefik -->|storage.unyxsolutions.com| Web[unyx-storage-web:3000<br/>Next standalone + BFF<br/>red front + traefik]
  Traefik -->|storage-api.unyxsolutions.com| API[unyx-storage-api:4000<br/>Fastify + Sharp<br/>red front + back + traefik]
  Web -->|http://unyx-storage-api:4000<br/>unyx-storage-front| API
  API -->|unyx-storage-back| DB[(PostgreSQL 16<br/>Modalidad A existente<br/>o B dedicado)]
  API -->|HTTPS| R2[(Cloudflare R2<br/>unyx-storage-prod privado)]
```

- **Compose base `docker-compose.prod.yml`** (Modalidad A): solo `unyx-storage-api` y `unyx-storage-web`; sin puertos publicados; redes `unyx-storage-front` y `unyx-storage-back` (bridge) + `traefik` externa; labels Traefik `unyx-storage-web`/`unyx-storage-api` con middlewares de seguridad propios; `init`, `stop_grace_period`, `no-new-privileges`, logs `json-file` 10m×3 y `deploy.resources.limits` configurables (API 768M/2 CPU, web 512M/1 CPU). Web fuerza `COOKIE_SECURE=true` y usa `API_INTERNAL_URL` interno; depende de API healthy.
- **Compose override `docker-compose.prod.db.yml`** (Modalidad B): añade `unyx-storage-db` (postgres:16-alpine, solo red back, sin puertos, volumen `unyx-storage-postgres-data`, healthcheck, límites) y sobreescribe `DATABASE_URL`/`depends_on` de la API. Nunca se combina con Modalidad A.
- **API Dockerfile**: Node 24 Alpine multi-stage; `openssl`; `pnpm install --frozen-lockfile --prod --filter @unyx/api...` en etapa de producción; Prisma CLI en dependencies (permitido en runtime para migraciones manuales); `prisma generate` en build con schema/migraciones; `USER node`; `/app/tmp` (`UPLOAD_TEMP_DIR`); `HEALTHCHECK` `/health`; `CMD ["node","apps/api/dist/server.js"]` (sin auto-migración ni seed).
- **Web Dockerfile**: Node 24 Alpine multi-stage; `libc6-compat`; build con `NEXT_STANDALONE=true`; runtime standalone `apps/web/server.js`, static y `.next/cache` escribible; `USER node`; healthcheck `/login`; sin Nginx.
- **Migraciones/ bootstrap manuales:** `node apps/api/node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma` en contenedor one-off; bootstrap compilado `node apps/api/dist/cli/bootstrap-admin.js --confirm` con prompt oculto, advisory lock PostgreSQL, sin sobrescritura y auditoría `ADMIN_BOOTSTRAPPED`. No hay endpoints públicos de bootstrap ni migración automática.
- **Security/config S08:** `SWAGGER_ENABLED` default `true` fuera de producción y `false` en producción; `TRUST_PROXY` default `false`, acepta `true`, IP o lista IP/CIDR (se recomienda IP/CIDR real de Traefik); `PREVIEW_STORE_TTL_SECONDS`/`PREVIEW_STORE_MAX_ENTRIES`/`PREVIEW_STORE_MAX_TOTAL_BYTES` configurables con defaults S07; rechazo de bucket dev en producción; Next cabeceras base sin HSTS + Traefik middlewares HSTS/nosniff/frame/referrer/XSS; Helmet en API; CORS restrictivo.
- **Detalle operativo:** `docs/S08_BARBOSA_REFERENCE.md`, `docs/DEPLOYMENT.md` y `docs/PRODUCTION_RUNBOOK.md`. La validación real de contenedores/Traefik/TLS/R2 prod/Linux Alpine está pendiente en el VPS; Docker no está instalado en el host de preparación (Next standalone Linux tampoco se pudo construir localmente por `EPERM` de symlinks en Windows).

## Dependencias y pendientes

- Panel: Next.js 15.5.31, React 19.3.1, TanStack Query, Radix, Tailwind, Recharts, Sonner, Zod, lucide-react.
- API: Fastify 5, Prisma 6, PostgreSQL 16, Sharp 0.35.6, AWS SDK v3, `@node-rs/argon2`, JWT, multipart/file-type.
- **Pendiente:** Docker S01/S05/S06 (build Alpine Sharp + servicio web), HTTPS/Traefik/cookies `Secure` y multi-instancia en S08, SSIM/benchmarks/carga en S07, integración ALTOSA real S09. PDF/qpdf/Ghostscript no implementados.
