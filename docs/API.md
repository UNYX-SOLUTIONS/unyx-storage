# API — UNYX Storage

Documentación interactiva: `GET /docs` (Swagger UI) y `GET /docs/json` (OpenAPI 3.0.3).

## Convenciones

- Formato: JSON (`application/json`).
- Request ID: header `x-request-id` (UUID) en todas las respuestas.
- Errores de API v1:

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Route GET /does-not-exist not found",
    "request_id": "uuid"
  }
}
```

- Rate limiting global configurable (`RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`). Al excederlo se devuelve 429 con `code: RATE_LIMITED`.
- CORS restringido a `CORS_ORIGINS` (lista separada por comas). Se permiten los headers `Content-Type`, `Authorization` y `X-API-Key`.

## Endpoints de sistema (S01)

### `GET /health`

Liveness. No consulta dependencias externas.

Respuesta 200:

```json
{
  "status": "ok",
  "service": "unyx-storage-api",
  "version": "0.1.0",
  "uptime_seconds": 42,
  "timestamp": "2026-12-29T14:28:09.123Z"
}
```

### `GET /ready`

Readiness. Ejecuta en paralelo:

- PostgreSQL: `SELECT 1`.
- S3: `HeadBucket` sobre `S3_BUCKET`.

Respuesta 200 (`status: ready`) cuando ambas dependencias están arriba. Respuesta 503 (`status: not_ready`) si alguna falla.

```json
{
  "status": "ready",
  "service": "unyx-storage-api",
  "timestamp": "2026-12-29T14:30:00.000Z",
  "checks": {
    "database": { "status": "up", "latency_ms": 2.1 },
    "storage": {
      "status": "up",
      "latency_ms": 3.4,
      "bucket": "unyx-storage",
      "endpoint": "http://unyx-storage-s3:9000"
    }
  }
}
```

En entornos distintos de producción se incluye `error` con detalle saneado cuando una dependencia falla. En producción se omiten detalles internos.

### `GET /docs` y `GET /docs/json`

Swagger UI y especificación OpenAPI.

## Endpoints planificados (no implementados aún)

| Método | Ruta | Fase prevista |
|---|---|---|
| POST | `/api/v1/upload` | S03/S04 |
| POST | `/api/v1/upload/bulk` | S03/S04 |
| GET | `/api/v1/files` | S03 |
| GET | `/api/v1/files/:id` | S03 |
| GET | `/api/v1/files/:id/download` | S03 |
| GET | `/api/v1/files/:id/metadata` | S03 |
| GET | `/api/v1/files/:id/thumbnail` | S04 |
| POST | `/api/v1/files/:id/signed-url` | S03 |
| DELETE | `/api/v1/files/:id` | S03 |
| POST | `/api/v1/projects` | S02 |
| GET | `/api/v1/projects` | S02 |
| GET | `/api/v1/projects/:id` | S02 |
| PATCH | `/api/v1/projects/:id` | S02 |
| GET | `/api/v1/projects/:id/stats` | S02/S06 |
| POST | `/api/v1/projects/:id/api-keys` | S02 |
| GET | `/api/v1/projects/:id/api-keys` | S02 |
| DELETE | `/api/v1/projects/:id/api-keys/:keyId` | S02 |
| GET | `/api/v1/storage/stats` | S02/S06 |
| GET | `/api/v1/storage/usage` | S02/S06 |
| GET | `/api/v1/profiles` | S04 |
| POST | `/api/v1/profiles` | S04 |
| PATCH | `/api/v1/profiles/:id` | S04 |
