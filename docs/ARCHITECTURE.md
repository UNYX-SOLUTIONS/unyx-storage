# Arquitectura — UNYX Storage

## Visión general

UNYX Storage es un microservicio modular para almacenamiento y optimización de archivos. Se compone de cuatro servicios principales más un servicio one-shot de inicialización.

```mermaid
flowchart LR
  Client[Cliente / Navegador] -->|HTTP :3000| Web[unyx-storage-web<br/>Next.js]
  Client -->|HTTP :4000| API[unyx-storage-api<br/>Fastify + TS]
  Web -->|/health /ready| API
  API -->|SQL :5432| DB[(unyx-storage-db<br/>PostgreSQL 17)]
  API -->|S3 API :9000| S3[(unyx-storage-s3<br/>RustFS)]
  Init[unyx-storage-init<br/>one-shot] -->|CreateBucket| S3
  API -.->|futuro S03+| S3
```

## Servicios Docker

| Servicio | Imagen / build | Puerto local | Rol |
|---|---|---|---|
| `unyx-storage-db` | `postgres:17-alpine` | `127.0.0.1:5433` | Metadatos, usuarios, proyectos, API Keys, auditoría (a partir de S02) |
| `unyx-storage-s3` | `rustfs/rustfs:1.1.0` | `127.0.0.1:9000` S3, `127.0.0.1:9001` consola | Almacenamiento de objetos compatible con S3 |
| `unyx-storage-init` | `unyx-storage-api:local` | — | Crea el bucket privado de forma idempotente y finaliza |
| `unyx-storage-api` | `infrastructure/docker/api.Dockerfile` | `127.0.0.1:4000` | API REST, health checks, procesamiento futuro |
| `unyx-storage-web` | `infrastructure/docker/web.Dockerfile` | `127.0.0.1:3000` | Interfaz web; en S01 página de estado |

## Red y volúmenes

- Red bridge del proyecto: `unyx-storage-net`. Los servicios se resuelven por nombre (`unyx-storage-db`, `unyx-storage-s3`).
- Volúmenes nombrados: `unyx-storage_pgdata` y `unyx-storage_s3data`. Sobreviven a `docker compose down`; solo se eliminan con `docker compose down -v` (acción destructiva no autorizada por defecto).
- Los puertos publicados están enlazados a `127.0.0.1` para el entorno local.

## Orden de arranque

1. `unyx-storage-db` y `unyx-storage-s3` arrancan y superan sus health checks.
2. `unyx-storage-init` espera a S3, crea `unyx-storage` si no existe y termina con código 0.
3. `unyx-storage-api` espera a DB sana, S3 sano e init completado; arranca y expone `/health` y `/ready`.
4. `unyx-storage-web` espera a que la API esté sana.

## Backend

- `apps/api/src/config/env.ts`: validación de variables con Zod; carga `.env` de la raíz en desarrollo.
- `apps/api/src/plugins/security.ts`: Helmet, CORS, rate limit.
- `apps/api/src/plugins/swagger.ts`: OpenAPI y Swagger UI.
- `apps/api/src/routes/health.ts`: liveness/readiness.
- `apps/api/src/services/readiness.ts`: chequeos paralelos con timeout y cierre limpio del pool y del cliente S3.
- `apps/api/src/app.ts`: composición de la aplicación, request IDs y errores estandarizados.
- `apps/api/src/server.ts`: arranque y apagado ordenado por señales.

## Almacenamiento

- `packages/storage-sdk` encapsula `S3Client` y operaciones de bucket. El backend no construye clientes S3 directamente.
- `infrastructure/scripts/init-buckets.mjs` usa el SDK compilado para crear el bucket.
- Los archivos binarios nunca se almacenarán en PostgreSQL (regla de diseño para S03+).

## Evolución prevista

- **Worker asíncrono:** la lógica de procesamiento se ubicará en módulos independientes del transporte HTTP para poder extraerla a un worker. Si se incorpora Redis/BullMQ más adelante, se documentará la justificación.
- **Traefik / VPS:** los puertos publicados a `127.0.0.1` y la red del proyecto facilitan la exposición futura mediante Traefik y HTTPS. No se configuró nada de producción en S01.
- **Almacenamiento S3:** RustFS seleccionado tras verificar que MinIO está archivado y su imagen Docker Hub no está disponible. Ver `docs/MASTER.md` sección 4.1.
