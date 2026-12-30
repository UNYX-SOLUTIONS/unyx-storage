# UNYX Storage

Microservicio privado de almacenamiento y optimización de archivos, propiedad de **UNYX SOLUTIONS**. Centraliza imágenes, PDF y documentos detrás de una API REST multiproyecto con Cloudflare R2 como almacenamiento de objetos y un panel administrativo interno para la operación de ALTOSA.

## Estado actual

**Fase S08 — Preparación para despliegue manual: PREPARADA PARA DESPLIEGUE MANUAL (no desplegada ni validada en producción).**

- **Producción preparada:** `infrastructure/docker/api.Dockerfile` (Node 24 Alpine multi-stage, Prisma CLI para migraciones manuales, usuario `node`, healthcheck, sin migraciones automáticas) y `infrastructure/docker/web.Dockerfile` (Next standalone, usuario `node`). `docker-compose.prod.yml` (API + web, Modalidad A PostgreSQL existente) y `docker-compose.prod.db.yml` (Modalidad B PostgreSQL 16 dedicado con volumen exclusivo); labels Traefik exclusivos (`storage.unyxsolutions.com` / `storage-api.unyxsolutions.com`), redes internas, sin puertos publicados, límites de recursos y logs rotados. `.env.production.example` con todas las variables reales y placeholders (sin secretos).
- **Seguridad S08:** bootstrap CLI compilado con `--confirm`, advisory lock PostgreSQL, sin sobrescritura y auditoría `ADMIN_BOOTSTRAPPED`; `SWAGGER_ENABLED=false` por defecto en producción; `TRUST_PROXY=false` por defecto configurable con IP/CIDR real de Traefik; `COOKIE_SECURE=true` en compose; cabeceras Next + Traefik + Helmet; PreviewStore configurable; rechazo de `unyx-storage-dev` en producción; binarios no root y `.dockerignore` sin `.env`/notebooks/datasets/resultados.
- **Documentación de despliegue:** [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (pasos manuales, Modalidad A/B, migraciones one-off, bootstrap, smoke), [`docs/PRODUCTION_RUNBOOK.md`](docs/PRODUCTION_RUNBOOK.md) (operación, actualización, rollback, checklist de 22 puntos pendiente VPS, benchmarks Linux), [`docs/S08_BARBOSA_REFERENCE.md`](docs/S08_BARBOSA_REFERENCE.md) (convenciones de `demos_unyx` Barbosa encontradas en `barbosa guayaca/barbosa_demo`).
- **Validación local S08:** `pnpm typecheck`, `pnpm build` y `pnpm test` (**113/113** unitarias en 17 archivos; 7 nuevas S08), validación estática de YAML Compose/labels/redes/Dockerfiles/ignore, `.env.production.example` contra el esquema, migraciones y bootstrap en PostgreSQL 16 temporal (incluida concurrencia 1 éxito/1 rechazo), layout de producción API simulado localmente y smoke API `NODE_ENV=production` (`/docs` 404, CORS restrictivo, Helmet).
- **Pendiente VPS:** build/ejecución real de contenedores Linux/Alpine (Sharp/Argon2/Prisma/Next standalone), Traefik/TLS/DNS/R2 `unyx-storage-prod`/checklist funcional; **Docker no está instalado en el host local**. S08 no debe declararse desplegada hasta completar `docs/PRODUCTION_RUNBOOK.md`.
- **Historial S07:** notebook `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` + resultados en `notebooks/results/s07/` e informe [`docs/S07_QUALITY_PERFORMANCE_REPORT.md`](docs/S07_QUALITY_PERFORMANCE_REPORT.md); recomendación preliminar de mantener perfiles actuales. S06 (panel/BFF) y S05 (motor Sharp) continúan vigentes.
- **Pendiente además:** revisión humana con fotografías/comprobantes reales autorizados y lector QR de ALTOSA; Docker S01–S08; S09 integración real ERP ALTOSA.

## Stack

- Node.js 24+ (host probado v26.15.1), pnpm 12, TypeScript estricto.
- API: Fastify 5, Prisma 6, PostgreSQL 16, Zod, Pino, Swagger/OpenAPI, `@fastify/jwt`, `@node-rs/argon2`, `@fastify/rate-limit`, Helmet, CORS.
- Almacenamiento: Cloudflare R2 privado con AWS SDK v3; `@fastify/multipart`, `file-type`.
- Optimización: **Sharp 0.35.6** (win32-x64, linux-x64, linuxmusl-x64); PDF sin reprocesar.
- Panel: **Next.js 15.5.31**, React 19, Tailwind CSS 3, Radix UI, TanStack Query 5, Recharts 3, Sonner, lucide-react.
- pnpm workspaces, Docker Compose (validación pendiente), health checks, volumen persistente.

## Inicio rápido local (sin Docker)

Requisitos: PostgreSQL 16 accesible en `DATABASE_URL`, bucket R2 privado y credenciales en `.env` (ver `.env.example`).

```powershell
pnpm install
Copy-Item .env.example .env   # editar credenciales R2/PostgreSQL y secretos JWT/HMAC
pnpm db:migrate:deploy
pnpm --filter @unyx/api admin:bootstrap

pnpm build
pnpm --filter @unyx/api start   # API en http://localhost:4000
pnpm --filter @unyx/web start   # Panel en http://localhost:3000
```

En desarrollo: `pnpm --filter @unyx/api dev` y `pnpm --filter @unyx/web dev`.

URLs locales: panel `http://localhost:3000/login`, API `http://localhost:4000`, Swagger `http://localhost:4000/docs`, PostgreSQL `localhost:5433` (referencia Compose).

> El panel usa por defecto `API_INTERNAL_URL=http://localhost:4000` y `COOKIE_SECURE=false` (HTTP local). Next.js no lee el `.env` raíz: para sobrescribir en local copiar `apps/web/.env.example` a `apps/web/.env.local`; en Docker/VPS se pasan como variables de entorno del contenedor (`COOKIE_SECURE=true` y URL interna real de la API, S08).

## Pruebas

```powershell
pnpm build
pnpm typecheck
pnpm test

# Integración S06 (HTTP + PostgreSQL + R2 real; pide ELIMINAR para limpiar)
pnpm --filter @unyx/api test:s06:integration -- --confirm-cleanup=ELIMINAR

# Integraciones históricas
pnpm --filter @unyx/api test:s05:integration
pnpm --filter @unyx/api test:s04:integration
```

Benchmark S07: abrir y ejecutar `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` con `notebooks/.venv` y la API local en ejecución; ver instrucciones, flags y variables en [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md). Dataset y resultados: `notebooks/datasets/README.md` y `notebooks/results/s07/`.

## Panel administrativo

| Ruta | Función |
|---|---|
| `/login` | Acceso administrativo con sesión JWT gestionada por cookies del BFF |
| `/dashboard` | Métricas de almacenamiento/ahorro, salud de PostgreSQL/R2, gráficas por categoría/MIME, archivos recientes |
| `/files` | Listado, búsqueda, filtros, paginación, descarga y acceso al detalle |
| `/files/[id]` | Vista previa, información, variantes, URL firmada, metadatos y eliminación (OWNER) |
| `/upload` | Carga multipart con categoría, referencias externas, metadatos e idempotencia |
| `/lab` | Laboratorio de optimización con comparación visual, métricas reales y preview temporal |
| `/projects` | Proyectos disponibles, configuración/ciclo de vida (OWNER), miembros y creación (ADMIN) |
| `/api-keys` | Crear, rotar y revocar API Keys; secreto visible una sola vez |
| `/settings` | Límites del servicio, perfiles, estado, cuenta y cambio de contraseña |

Capturas de referencia de la validación S06 en [`docs/screenshots/s06/`](docs/screenshots/s06/).

## Integración ALTOSA

La API para el ERP no cambia en S06. Ver [`docs/ALTOSA_INTEGRATION.md`](docs/ALTOSA_INTEGRATION.md) (perfiles por categoría, API Key, cURL, TypeScript, n8n, representaciones, errores y reintentos) y [`docs/IMAGE_OPTIMIZATION.md`](docs/IMAGE_OPTIMIZATION.md).

## Estructura

```text
apps/api                  Fastify modular + Prisma + auth/proyectos/API Keys + Files API + Optimization Engine + R2StorageProvider
apps/web                  Panel administrativo Next.js 15 (App Router) + BFF de sesión/proxy + UI Radix/Tailwind
packages/shared           Tipos compartidos (storage, auth, optimization)
packages/storage-sdk      Scaffold previo
notebooks                 Validación S00 + notebook S07 (calidad/rendimiento), datasets locales y results/s07
infrastructure/docker     Dockerfiles de producción API y web (S08)
infrastructure/scripts    Scripts start/stop locales
docs                      Documentación del proyecto, S08 despliegue/runbook, informe S07, capturas S06
docker-compose.prod.yml       Compose de producción base (Modalidad A)
docker-compose.prod.db.yml    Override PostgreSQL dedicado (Modalidad B)
.env.production.example       Plantilla de entorno de producción (sin secretos)
```

## Documentación

- [docs/MASTER.md](docs/MASTER.md) — fuente principal de verdad (S08 PREPARADA; historial S00–S07 conservado)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — despliegue manual en VPS (pendiente de ejecutar por el administrador)
- [docs/PRODUCTION_RUNBOOK.md](docs/PRODUCTION_RUNBOOK.md) — operación, actualización, rollback, checklist VPS y benchmarks Linux
- [docs/S08_BARBOSA_REFERENCE.md](docs/S08_BARBOSA_REFERENCE.md) — referencia Barbosa y adaptaciones
- [docs/S07_QUALITY_PERFORMANCE_REPORT.md](docs/S07_QUALITY_PERFORMANCE_REPORT.md) — metodología, resultados y recomendaciones preliminares S07
- [docs/OPTIMIZATION_LAB.md](docs/OPTIMIZATION_LAB.md) — laboratorio, PreviewStore y hallazgos S07
- [docs/IMAGE_OPTIMIZATION.md](docs/IMAGE_OPTIMIZATION.md) — motor Sharp, perfiles, endurecimiento y resultados S07
- [docs/ALTOSA_INTEGRATION.md](docs/ALTOSA_INTEGRATION.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/API.md](docs/API.md)
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- [docs/SECURITY.md](docs/SECURITY.md)
- [docs/CHANGELOG.md](docs/CHANGELOG.md)

## Seguridad

No uses los valores de `.env.example` en producción. `.env` está ignorado por Git y Docker. No expongas credenciales R2, `JWT_SECRET` ni `API_KEY_HASH_SECRET`. El bucket R2 es privado; no se permite acceso público ni PUT directo público. El panel usa cookies `HttpOnly` y proxy BFF; en producción debe servirse por HTTPS con `COOKIE_SECURE=true`. La detección MIME/Sharp no sustituye análisis antimalware. El primer SUPER_ADMIN se crea con `admin:bootstrap`; el panel no expone registro público.
