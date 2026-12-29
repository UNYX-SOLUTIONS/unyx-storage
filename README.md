# UNYX Storage

Microservicio privado y autohospedado de almacenamiento y optimización de archivos, propiedad de **UNYX SOLUTIONS**. Alternativa interna a Cloudinary que centraliza imágenes, PDF y documentos detrás de una API REST.

## Estado actual

**Fase S01 — Inicialización (implementada, pendiente de verificación con Docker en el host local).**

En este host no hay Docker Desktop instalado, por lo que los contenedores aún no se han levantado. Ver `docs/MASTER.md` para el detalle completo de pruebas y resultados reales.

## Stack

- Node.js LTS, TypeScript, Fastify, Zod, Swagger/OpenAPI.
- PostgreSQL 17.
- RustFS 1.1.0 (S3 compatible, Apache-2.0) — seleccionado tras verificar que MinIO está archivado y sin imagen en Docker Hub. Decisión documentada en `docs/MASTER.md`.
- Next.js, Tailwind CSS, Lucide.
- Docker Compose, health checks, redes internas y volúmenes persistentes.

## Inicio rápido

```powershell
# 1. Construir y levantar todos los servicios
docker compose up -d --build

# 2. Comprobar estado
docker compose ps
curl http://localhost:4000/health
curl http://localhost:4000/ready

# 3. Detener sin borrar datos
docker compose down
```

URLs locales:

| Servicio | URL |
|---|---|
| Frontend | http://localhost:3000 |
| API | http://localhost:4000 |
| Swagger | http://localhost:4000/docs |
| RustFS S3 | http://localhost:9000 |
| RustFS Console | http://localhost:9001 |
| PostgreSQL | localhost:5433 |

## Desarrollo local

```powershell
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

Ver `docs/DEVELOPMENT.md` para comandos y variables de entorno.

## Estructura

```
apps/api                  Backend Fastify
apps/web                  Frontend Next.js
packages/shared           Tipos y constantes compartidas
packages/storage-sdk      Cliente S3 y utilidades de buckets
infrastructure/docker     Dockerfiles
infrastructure/scripts    Init de buckets, start/stop
docs                      Documentación del proyecto
```

## Documentación

- [docs/MASTER.md](docs/MASTER.md) — fuente principal de verdad.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/API.md](docs/API.md)
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- [docs/SECURITY.md](docs/SECURITY.md)
- [docs/CHANGELOG.md](docs/CHANGELOG.md)

## Seguridad

No uses las credenciales de `.env.example` en producción. `.env` está ignorado por Git. El almacenamiento S3 no debe exponerse directamente a internet en producción.
