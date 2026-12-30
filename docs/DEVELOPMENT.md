# Desarrollo — UNYX Storage

## Requisitos

- Node.js 24 LTS o superior (host probado v26.15.1; Sharp y `file-type` requieren Node >=20.9/22).
- pnpm 12.x (`packageManager: pnpm@12.30.1`).
- Git.
- PostgreSQL 16 para migraciones/integración (Compose lo publica en 5433).
- Credenciales R2 y secretos S03 en `.env` (solo desarrollo; nunca en Git/Docker).
- Docker Desktop + Docker Compose v2 (pendiente en el host actual; sin WSL ni privilegios admin).
- Chrome/Chromium solo si se desea repetir la validación E2E visual del panel (no es dependencia del proyecto).

## Instalación local

```powershell
pnpm install
Copy-Item .env.example .env   # editar R2, PostgreSQL, JWT_SECRET, API_KEY_HASH_SECRET
pnpm db:migrate:deploy
pnpm --filter @unyx/api admin:bootstrap
pnpm build
pnpm test
```

## Ejecutar el panel y la API (sin Docker)

```powershell
# Terminal 1: API en http://localhost:4000
pnpm --filter @unyx/api start

# Terminal 2: panel en http://localhost:3000
pnpm --filter @unyx/web start
```

- Desarrollo con recarga: `pnpm --filter @unyx/api dev` y `pnpm --filter @unyx/web dev`.
- Antes de `start` ejecutar `pnpm build` (o `pnpm --filter @unyx/web build`).
- El panel lee `API_INTERNAL_URL` (default `http://localhost:4000`) y `COOKIE_SECURE` (default `false` en local; `true` obligatorio en producción HTTPS). Next.js no lee el `.env` raíz: para sobrescribir en local copiar `apps/web/.env.example` a `apps/web/.env.local`; en Docker/VPS se pasan como variables de entorno. No se necesitan en el cliente/navegador.
- Login: el SUPER_ADMIN creado con `admin:bootstrap`. No existe registro público.
- Si Next.js corre en otro puerto/host, `CORS_ORIGINS` de la API debe incluir el origen del panel (no aplica al BFF, que es servidor-a-servidor).

## Dependencias relevantes

- API: `fastify@5`, `@fastify/multipart`, `file-type`, `sharp@0.35.6` (win32-x64, linux-x64, linuxmusl-x64), `@aws-sdk/client-s3`/`lib-storage`/`s3-request-presigner`, `@node-rs/argon2`, `@fastify/jwt`, `@fastify/rate-limit`, Prisma 6, Zod, Pino, Swagger.
- Panel S06: `next@15.5.31`, `react@19.3.1`, `@tanstack/react-query@5`, `@radix-ui/react-dialog|dropdown-menu|slot|tabs`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tailwindcss@3.4`, `recharts@3`, `sonner`, `lucide-react`, `zod`.
- Sin Cloudinary, MinIO, RustFS, Redis, Ghostscript ni qpdf.

## Comandos

| Comando | Descripción |
|---|---|
| `pnpm build` | Compila shared + API (incluye `prisma generate`) y web (Next build). |
| `pnpm typecheck` | TypeScript estricto de shared, API/scripts y web. |
| `pnpm test` | Pruebas unitarias Vitest (**113 pruebas en 17 archivos**: 106 preservadas de S07 + 7 de S08 para env/trustProxy/Swagger/PreviewStore/bucket prod y bootstrap). |
| `pnpm --filter @unyx/api test:s06:integration` | Integración S06 (laboratorio, JWT/roles, búsqueda, stats, info) con PostgreSQL + R2 real. |
| `pnpm --filter @unyx/api test:s05:integration` | Integración HTTP + R2 real S05. |
| `pnpm --filter @unyx/api test:s04:integration` | Regresión S04 con optimización desactivada (`minSavingPercent=100`). |
| `pnpm --filter @unyx/api test:s03:integration` | Integración S03 auth/proyectos/API Keys. |
| `pnpm --filter @unyx/api test:r2:integration` | Integración R2 S02 + benchmark. |
| `pnpm --filter @unyx/api storage:reconcile -- --older-than-minutes=60 --dry-run` | Reconciliación de PENDING/FAILED/DELETING (incluye variantes). |
| `pnpm --filter @unyx/api admin:bootstrap -- --confirm` | Crea el primer SUPER_ADMIN (manual; requiere `--confirm` explícito; en producción usar el CLI compilado dentro del contenedor). |
| `pnpm db:generate` / `db:migrate:deploy` / `db:migrate:dev` / `db:status` | Prisma. |
| `pnpm infra:start` / `infra:stop` | Compose (requiere Docker; pendiente de validar). |

## Pruebas S06

```powershell
pnpm --filter @unyx/api test:s06:integration -- --confirm-cleanup=ELIMINAR
```

- Requiere `DATABASE_URL` migrado (4 migraciones), R2 accesible y `NODE_ENV != production`.
- Crea usuarios y proyectos ficticios `ALTOSA-S06-*`; no usa proyectos reales.
- Verifica `/api/v1/info`, JWT + `X-Project-Id` y roles READER/MANAGER/OWNER, API Key sin header, búsqueda, paginación, stats ampliadas, carga/edición/eliminación JWT, laboratorio producto/alfa lossless, rechazo de WebP animado/PDF/parámetros inválidos, aislamiento de previews entre usuarios, `DELETE` idempotente, cero persistencia en BD/R2, temporales vacíos y limpieza R2 con confirmación `ELIMINAR` (bucket final 0).
- El script limpia automáticamente objetos de la sesión si falla antes de la confirmación.

### Validación del panel (BFF + E2E)

- Flujo BFF por HTTP (se ejecutó en S06 contra `next start` + API local): login, cookies HttpOnly, CSRF, credenciales inválidas, `/auth/me`, `/status`, `/info`, `/projects`, `/files`, búsqueda, stats, miniatura binaria, bloqueo de `/auth/refresh`, refresh sin access, 4 refresh concurrentes (single-flight), petición tardía con refresh anterior, logout y sesión cerrada.
- E2E con Chrome headless (25 verificaciones, 1440×1000 y 390×844): login, dashboard, búsqueda, detalle, URL firmada, metadatos, subida, eliminación, laboratorio (producto, animado rechazado, PNG alfa lossless), proyectos, API Keys (crear/revocar sin exponer secreto en capturas), configuración, menú móvil y logout. Capturas seleccionadas en `docs/screenshots/s06/`.
- La automatización E2E se ejecutó con Chrome DevTools Protocol y datos de demostración temporales; no está versionada como prueba de CI en S06.

### Validación S07 (calidad, compresión y rendimiento)

- Notebook: `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` + librería `notebooks/s07_benchmark_lib.py`; entorno `notebooks/.venv` (ver `notebooks/requirements.txt`: requests, scikit-image, scipy, qrcode, opencv-python-headless, psutil, nbclient/nbformat además de Pillow/pandas/matplotlib/dotenv).
- Requisitos: API en ejecución (`UNYX_STORAGE_API_URL`), PostgreSQL temporal migrado, R2 `unyx-storage-dev` accesible y credenciales admin S07 por variables de entorno. No guardar secretos en el notebook ni en resultados.
- Dataset local en `notebooks/datasets/altosa/` (fixtures sintéticos generados si faltan; fotos reales autorizadas pueden añadirse y declararse en `dataset_manifest.json`; contenido ignorado por Git salvo READMEs). Resultados sanitizados en `notebooks/results/s07/`.
- Flags principales: `UNYX_S07_RUN_MATRIX`, `RUN_VISUAL`, `SAVE_ALL_COMPARISONS`, `RUN_PROCESSING_BENCHMARK`, `RUN_STORAGE_BENCHMARK`, `RUN_CONCURRENCY`, `RUN_STABILITY`, `RUN_PREVIEW_AUDIT`, `RUN_RESTART_TEST`, `RUN_RECONCILE`, `RUN_CLEANUP`; `MATRIX_RESOLUTIONS`, `MATRIX_QUALITIES`, `MATRIX_MAX_IMAGES`, `PROCESSING_REPS`, `CONCURRENCY_LEVELS` (por defecto `1,2,5,10,15`), `STORAGE_DOWNLOAD_REPS`.
- Variables obligatorias para la corrida completa: `UNYX_STORAGE_ADMIN_EMAIL`, `UNYX_STORAGE_ADMIN_PASSWORD`, `UNYX_STORAGE_CLEANUP_CONFIRM=ELIMINAR` (limpieza R2); opcionales `UNYX_STORAGE_PROJECT_ID`, `UNYX_STORAGE_TEST_API_KEY`, `UNYX_STORAGE_RESTART_COMMAND` (para probar pérdida de previews tras reinicio) y `UNYX_S07_API_PID`.
- Ejecución headless de referencia: `notebooks/.venv/Scripts/python.exe` + `nbclient` con `resources.metadata.path = notebooks/` (ver flujo usado en S07; no es dependencia de producción).
- Salidas esperadas: `summary.json`, CSV y 6 gráficos en `notebooks/results/s07/`; comparaciones visuales y entradas de benchmark generadas localmente (`visuals/`, `benchmark_inputs/`, ignoradas por Git). Escanear secretos antes de publicar: el notebook nunca imprime tokens/API Keys/URLs firmadas y la corrida final tuvo 0 coincidencias.
- **Resultados S07:** ver `docs/S07_QUALITY_PERFORMANCE_REPORT.md`. Recomendación preliminar: no cambiar perfiles productivos sin fotos reales y revisión humana. Fallo intermitente `STORAGE_PERSISTENCE_FAILED` corregido en `files.service.ts` con logging + reintentos Prisma transitorios y pruebas en `prisma-errors.test.ts`.

## Variables S05/S06

- `OPTIMIZATION_MIN_SAVING_PERCENT` (default 5, 0–100): ahorro mínimo para usar el optimizado como principal.
- `MAX_IMAGE_PIXELS` (40,000,000), `MAX_PROCESSING_CONCURRENCY` (2).
- `OPTIMIZATION_TIMEOUT_SECONDS` (default 30): timeout de Sharp por operación.
- `MAX_PROCESSING_QUEUE` (default 10): tamaño máximo de cola del semáforo; al superarse → `503 OPTIMIZATION_BUSY`.
- `UPLOAD_TEMP_DIR`: temporales de carga y laboratorio; Sharp sin caché de archivos.
- `API_INTERNAL_URL` (panel): URL interna de la API para el BFF; default `http://localhost:4000`.
- `COOKIE_SECURE` (panel): `false` local HTTP; `true` en producción HTTPS.
- Rate limits: `AUTH_LOGIN_*`, `AUTH_REFRESH_*`, `ADMIN_*`, `API_*`, `RATE_LIMIT_*`.

## S08: preparación de despliegue manual (sin Docker local)

- `infrastructure/docker/api.Dockerfile` (Node 24 Alpine multi-stage; prod deps filtradas; Prisma CLI para migraciones manuales; `USER node`; healthcheck `/health`; CMD sin migraciones) y `infrastructure/docker/web.Dockerfile` (Next standalone con `NEXT_STANDALONE=true`; `USER node`; healthcheck `/login`).
- `docker-compose.prod.yml` (API + web; Modalidad A PostgreSQL existente) y `docker-compose.prod.db.yml` (override Modalidad B PostgreSQL 16 dedicado). Comandos exactos, verificación Traefik, modalidades, migraciones one-off y bootstrap en `docs/DEPLOYMENT.md`; operación/rollback/checklist y benchmarks Linux en `docs/PRODUCTION_RUNBOOK.md`; referencia Barbosa en `docs/S08_BARBOSA_REFERENCE.md`.
- Variables nuevas de API: `TRUST_PROXY` (`false` por defecto; `true` o lista IP/CIDR), `SWAGGER_ENABLED` (default `true` fuera de producción y `false` en producción), `PREVIEW_STORE_TTL_SECONDS`, `PREVIEW_STORE_MAX_ENTRIES`, `PREVIEW_STORE_MAX_TOTAL_BYTES`. `.env.production.example` contiene todas las variables de producción; no copiar a Git.
- Bootstrap compilado: `apps/api/src/modules/auth/admin-bootstrap.ts` + `apps/api/src/cli/bootstrap-admin.ts` → `dist/cli/bootstrap-admin.js`. Requiere `--confirm`; funciona en `NODE_ENV=production`; en desarrollo usar `pnpm --filter @unyx/api admin:bootstrap -- --confirm` (o `pnpm --filter @unyx/api admin:bootstrap:prod -- --confirm` tras build). El password se ingresa por prompt oculto; `ADMIN_PASSWORD` en entorno solo para automatización controlada. Auditoría `ADMIN_BOOTSTRAPPED`, advisory lock PostgreSQL; no sobrescribe usuarios.
- Migraciones en producción (una sola vez, contenedor one-off): `node apps/api/node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma`. No auto-migración al arrancar; nunca `migrate reset`. Prisma CLI se movió a `dependencies` de `@unyx/api` para estar disponible en la imagen de producción.
- **Next standalone local:** `output: "standalone"` solo se activa con `NEXT_STANDALONE=true`; el build local Windows sin flag sigue funcionando. El build standalone en Windows falla por `EPERM` de symlinks sin privilegios; se valida en Linux/VPS (Dockerfile lo activa en builder).
- **Docker no disponible en el host local:** no se ejecutó build ni `docker compose config/up`. Se validó estáticamente YAML/labels/redes/Dockerfiles, `.env.production.example` contra `loadConfig`, layout de producción API en temp (`pnpm install --prod --filter @unyx/api...` + `prisma generate` + import), migraciones y bootstrap en PostgreSQL 16 temporal (incluida concurrencia) y smoke API en modo producción (Swagger 404, CORS, Helmet). Pendiente validación real en VPS según `docs/PRODUCTION_RUNBOOK.md`.

## S07: dataset, resultados y persistencia

- `notebooks/datasets/README.md` y `README.md` de `altosa/` documentan la incorporación de fotografías reales autorizadas; no subir imágenes de clientes ni datos personales.
- `notebooks/results/s07/preview_store_internal_audit.json` conserva la evidencia sanitizada del arnés interno de TTL/bytes/entradas; el notebook ejecuta además la auditoría black-box y el reinicio de la API.
- El fallo de persistencia post-subida se diagnostica ahora con logs estructurados de la API (error Prisma real, `request_id`, `file_id`, código); no se exponen secretos. Los reintentos solo aplican a códigos transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`).
- El host actual no tiene Docker; la validación de `docker compose`/Alpine Sharp/Next standalone sigue pendiente para el VPS (S08 preparada). PostgreSQL temporal S07/S08 se detiene/elimina tras la verificación.

## Migraciones

- `20261229154000_init` (S01)
- `20261229163000_s03_auth_projects_api_keys` (S03)
- `20261229170000_s04_stored_files_variants` (S04)
- `20261229173000_s05_image_optimization` (S05, con backfill S04)
- S06 no requiere migración nueva.
- Aplicar con `pnpm db:migrate:deploy`; nunca `migrate reset`.

## Sharp en Docker/Alpine

- `sharp@0.35.6` usa paquetes opcionales precompilados; lockfile contiene `@img/sharp-linuxmusl-x64` para Alpine. El build Docker no pudo verificarse en este host (Docker ausente); validar `docker compose build` en un host con Docker.
- Host Windows x64 validado con transformaciones reales (WebP, EXIF, transparencia, thumbnail, animado rechazado).

## Integración ALTOSA

Ver [`docs/ALTOSA_INTEGRATION.md`](ALTOSA_INTEGRATION.md) (API Key, perfiles, representaciones, errores y reintentos) y [`docs/IMAGE_OPTIMIZATION.md`](IMAGE_OPTIMIZATION.md) (motor, límites y laboratorio).

## Notas del host

- Docker ausente; se usó PostgreSQL 16.16 nativo temporal fuera del repositorio (detenido y eliminado). No sustituye validación Docker.
- Bucket R2 vacío tras limpieza confirmada de S06.
- Chrome/Edge disponibles para validación visual; no se agregó Playwright al proyecto.
