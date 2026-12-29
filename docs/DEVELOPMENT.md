# Desarrollo — UNYX Storage

## Requisitos

- Node.js 24 LTS o superior (host probado con v26.15.1).
- pnpm 12.x (`packageManager: pnpm@12.30.1`).
- Git.
- Docker Desktop con Docker Compose v2 (necesario para el entorno completo).

## Instalación local

```powershell
pnpm install
Copy-Item .env.example .env   # si no existe
pnpm build
pnpm test
```

> En pnpm 12 los scripts de build de dependencias requieren aprobación. `esbuild` ya está aprobado en `pnpm-workspace.yaml` (`allowBuilds`).

## Comandos

| Comando | Descripción |
|---|---|
| `pnpm build` | Compila shared, storage-sdk, API y web (orden topológico). |
| `pnpm typecheck` | Verificación TypeScript en todos los paquetes. |
| `pnpm test` | Ejecuta pruebas disponibles en workspaces. |
| `pnpm dev:api` | Compila paquetes base y arranca API en modo watch. |
| `pnpm dev:web` | Compila shared y arranca Next.js en desarrollo. |
| `pnpm infra:start` | Ejecuta `start.ps1` (PowerShell). |
| `pnpm infra:stop` | Ejecuta `stop.ps1` (PowerShell, no borra volúmenes). |
| `pnpm infra:init-buckets` | Ejecuta el script de creación de bucket usando `.env`. |

## Entorno Docker

```powershell
docker compose up -d --build
docker compose ps
docker compose logs -f unyx-storage-api
docker compose down
```

- `docker compose down` conserva los volúmenes `pgdata` y `s3data`.
- No ejecutar `docker compose down -v` sin autorización explícita.
- Los Dockerfiles están en `infrastructure/docker/` y usan el contexto raíz del monorepo.
- El build de la web recibe `NEXT_PUBLIC_API_URL` como argumento de build.
- La consola de RustFS en `http://localhost:9001` usa como usuario/contraseña `S3_ACCESS_KEY` / `S3_SECRET_KEY` definidos en `.env` (solo entorno local).

## Puertos locales

| Servicio | Puerto |
|---|---:|
| Frontend | 3000 |
| API | 4000 |
| PostgreSQL | 5433 |
| RustFS S3 | 9000 |
| RustFS Console | 9001 |

## Variables de entorno

Ver `.env.example`. Las variables clave del backend:

- `DATABASE_URL`: conexión PostgreSQL para el host; Compose construye su propia URL interna.
- `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`.
- `CORS_ORIGINS`: orígenes separados por coma.
- `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`.
- `READINESS_TIMEOUT_MS`.

`apps/api/src/config/env.ts` carga automáticamente el `.env` de la raíz si existe. `UNYX_SKIP_ENV_FILE=1` desactiva esa carga.

## Notas de entorno

- En el host local actual **Docker no está instalado**; los contenedores no pudieron levantarse. Ver `docs/MASTER.md` sección 12.4.
- Los scripts `start.sh` / `stop.sh` están pensados para Linux/macOS o Git Bash.
