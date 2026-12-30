# API — UNYX Storage

Documentación interactiva: `GET /docs` y `GET /docs/json` **solo cuando `SWAGGER_ENABLED=true`** (por defecto `true` fuera de producción y `false` en `NODE_ENV=production`; no se registran rutas en producción si está deshabilitado). Fase S08: **sin cambios de contrato** respecto a S06/S07; añade configuración de producción (`TRUST_PROXY`, `SWAGGER_ENABLED`, `PREVIEW_STORE_*`, rechazo de bucket dev en producción), CLI de bootstrap compilado y endurecimiento de arranque/migraciones. El panel consume la API a través de su BFF.

## Convenciones

- JSON; multipart para carga. Éxito habitual `{ "success": true, "data": ... }` (excepción histórica: `GET /api/v1/info` devuelve el objeto de información directamente); error `{ "success": false, "error": { "code", "message", "request_id", "details?" } }`.
- Paginación `page`/`limit` (1–100, default 20). Tamaños BigInt como string decimal.
- **Dos modos de autenticación:**
  - **API Key (ERP/integraciones):** `X-API-Key: unyx_dev_…` + scopes; el proyecto se deriva de la clave (el header `X-Project-Id` no se usa en este modo).
  - **JWT administrativo (panel/administración):** `Authorization: Bearer <access>`; en rutas de archivos y laboratorio se exige `X-Project-Id` y rol de proyecto `READER`/`MANAGER`/`OWNER`; `GET /projects/:id` devuelve `project_role`.
- `X-API-Key` nunca en query; `project_id` cliente rechazado en multipart.

## Carga: `POST /api/v1/files` (`files:upload` vía API Key; `MANAGER`/`OWNER` con proyecto activo vía JWT + `X-Project-Id`)

`multipart/form-data`: `file` (JPEG/PNG/WebP/PDF), `category`, `external_module`, `external_entity_type`, `external_entity_id`, `metadata` (JSON ≤16 KB), header opcional `Idempotency-Key`.

La categoría selecciona automáticamente el perfil de optimización (S05); no existe endpoint separado para imágenes/PDF.

Respuesta `201` (campos S04 + S05):

```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "original_filename": "entrega.jpg",
    "original_mime_type": "image/jpeg",
    "original_extension": "jpg",
    "mime_type": "image/webp",
    "extension": "webp",
    "original_size_bytes": "258985",
    "stored_size_bytes": "107414",
    "stored_physical_bytes": "366399",
    "original_sha256": "…",
    "stored_sha256": "…",
    "original_width": 900,
    "original_height": 1200,
    "stored_width": 900,
    "stored_height": 1200,
    "original_retained": true,
    "optimization_profile": "delivery_photo",
    "retention_policy": "KEEP_ORIGINAL",
    "primary_representation": "OPTIMIZED",
    "optimization_status": "OPTIMIZED",
    "optimization_error": null,
    "processing_time_ms": 42,
    "compression_percent": 58.52,
    "category": "delivery_photo",
    "external_module": "logistics",
    "external_entity_type": "delivery",
    "external_entity_id": "ENT-000123",
    "metadata": { "warehouse": "GYE", "order_id": "PED-000456" },
    "status": "READY",
    "visibility": "PRIVATE",
    "created_at": "…",
    "updated_at": "…",
    "deleted_at": null,
    "variants": [
      {
        "id": "uuid",
        "variant_type": "ORIGINAL",
        "mime_type": "image/jpeg",
        "size_bytes": "258985",
        "sha256": "…",
        "width": 900,
        "height": 1200,
        "quality": null,
        "created_at": "…"
      }
    ]
  }
}
```

Estados de optimización: `NOT_REQUIRED`, `OPTIMIZED`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`, `FAILED`. Políticas: `OPTIMIZED_ONLY`, `KEEP_ORIGINAL`, `ORIGINAL_ONLY`. En `SKIPPED_NO_BENEFIT`/`FALLBACK_ORIGINAL` la representación principal es el original y `compression_percent` es `null`; en fallback se expone `optimization_error` (no se oculta el error). Un timeout de Sharp en la carga normal se resuelve como `FALLBACK_ORIGINAL`; cola llena → `503 OPTIMIZATION_BUSY`.

Idempotencia: misma clave + mismos bytes + READY → `201` mismo `id` + `Idempotency-Replayed: true`; contenido distinto → `409 IDEMPOTENCY_CONFLICT`; en curso → `409 IDEMPOTENCY_IN_PROGRESS`. S07 verificó concurrencia real: 4 solicitudes simultáneas → 1×201 + 3×409 en curso; reintento posterior → mismo `id` con replay; un solo archivo creado.

Persistencia post-subida (S07): tras subir los objetos a R2, la transacción Prisma que marca `READY` y crea variantes usa `maxWait=5000 ms`, `timeout=10000 ms` y hasta 3 intentos con backoff ante errores transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`). Si falla definitivamente: limpia objetos R2, marca el registro `FAILED`, audita `POST_UPLOAD_PERSISTENCE_FAILED` con código/nombre de error y responde `500 STORAGE_PERSISTENCE_FAILED`; el error real queda en logs de la API sin secretos.

## Consulta y descarga

- `GET /api/v1/files` (`files:list` vía API Key; `READER`+ vía JWT + `X-Project-Id`): filtros `search` (nombre, parcial, case-insensitive), `category`, external refs, `mime_type`, `status`, `from`, `to`; paginación. Incluye `variants[]` y campos S05.
- `GET /api/v1/files/:id` (`files:read`): metadatos; otro proyecto → `404 FILE_NOT_FOUND` (API Key) o `403 PROJECT_ACCESS_DENIED` si el header de proyecto no corresponde a una membresía.
- `GET /api/v1/files/:id/download?representation=primary|original|optimized|thumbnail` (`files:read`): streaming. Por defecto `primary`.
  - `original`: original retenido (byte-idéntico) si la principal es `ORIGINAL` o existe variante `ORIGINAL`; si se descartó → `404 REPRESENTATION_NOT_FOUND`.
  - `optimized`: principal optimizado; si no existe → `404 REPRESENTATION_NOT_FOUND`.
  - `thumbnail`: miniatura WebP; si no existe → `404 REPRESENTATION_NOT_FOUND`.
- `GET /api/v1/files/:id/thumbnail` (`files:read`): miniatura con `Content-Disposition: inline`.
- `POST /api/v1/files/:id/signed-url` (`files:signed-url` vía API Key; `READER`+ vía JWT): body opcional `{ expires_in_seconds?: 30..604800, representation?: "primary"|"original"|"optimized"|"thumbnail" }`; por defecto 300 s; devuelve `{ file_id, representation, url, expires_at, expires_in_seconds, method:"GET" }`; `Cache-Control: no-store`; URL no almacenada ni auditada.
- `PATCH /api/v1/files/:id/metadata` (`files:metadata` vía API Key; `MANAGER`/`OWNER` con proyecto activo vía JWT): solo `category`, external refs, `metadata` (strict).
- `DELETE /api/v1/files/:id` (`files:delete` vía API Key; solo `OWNER` con proyecto activo vía JWT): elimina principal **y variantes**; `READY→DELETING→DELETED`; reintentable; conserva metadatos/auditoría; idempotente.
- `GET /api/v1/storage/stats` (`storage:stats` vía API Key; `READER`+ vía JWT + `X-Project-Id`):

```json
{
  "project_id": "uuid",
  "file_count": 4,
  "ready_file_count": 4,
  "optimized_file_count": 3,
  "stored_bytes": "123456",
  "original_bytes": "234567",
  "primary_bytes": "100000",
  "variant_bytes": "23456",
  "net_savings_bytes": "111111",
  "quota_bytes": "209715200",
  "remaining_bytes": "209591744",
  "by_category": [{ "category": "product_image", "file_count": 2, "stored_bytes": "…" }],
  "by_mime_type": [{ "mime_type": "image/webp", "file_count": 3, "stored_bytes": "…" }]
}
```

`stored_bytes` = espacio físico total (principal + original retenido + miniatura); `net_savings_bytes = original_bytes - stored_bytes` (puede ser negativo); `variant_bytes = stored_bytes - primary_bytes`. Solo cuenta archivos `READY`/`DELETING` operativos (excluye `DELETED`).

## Laboratorio de optimización (S06, solo JWT)

Requiere `Authorization: Bearer` + `X-Project-Id`; nunca API Key (`401 AUTH_REQUIRED`).

- `POST /api/v1/optimization/preview` — `MANAGER`/`OWNER` en proyecto activo; multipart con un único `file` (JPEG/PNG/WebP) y campos opcionales `profile` (perfil WebP, default `product_image`), `quality` (40–100), `max_dimension` (64–4096), `lossless` (booleano), `generate_thumbnail` (booleano). Respuesta `200` `Cache-Control: no-store`:
  - `preview_id` (UUID), `expires_at`, `persisted: false`.
  - `profile { name, max_dimension_px, output_format, quality, lossless, generate_thumbnail }`.
  - `original { filename, mime_type, size_bytes, width, height, has_alpha }`.
  - `optimized { mime_type, size_bytes, width, height, has_alpha, sha256, quality, lossless, compression_percent, saving_bytes }` (`saving_bytes` puede ser negativo; `has_alpha` es el real de la salida).
  - `thumbnail { mime_type, size_bytes, width, height, sha256 } | null`.
  - `processing_time_ms`, `resized { max_dimension_px }`.
- `GET /api/v1/optimization/preview/:previewId/result?kind=optimized|thumbnail` — `READER`+; solo el usuario creador y el mismo proyecto (`404 PREVIEW_NOT_FOUND` en otro caso). Devuelve binario `image/webp` inline, `Cache-Control: no-store`, `X-UNYX-SHA256`; sin miniatura → `404 REPRESENTATION_NOT_FOUND`.
- `DELETE /api/v1/optimization/preview/:previewId` — `READER`+; idempotente `{ removed: true|false }`.

`PreviewStore` en memoria por proceso: TTL 10 min, máx. 20 entradas, máx. 128 MB de buffers, sin persistencia en disco/PostgreSQL/R2. Errores propios: `400 VALIDATION_ERROR`, `400 FILE_REQUIRED`, `400 UNKNOWN_FORM_FIELD`, `400 DUPLICATE_FORM_FIELD`, `400 INVALID_PROFILE`, `400 INVALID_MULTIPART`, `415 UNSUPPORTED_MEDIA_TYPE` (PDF), `415 ANIMATED_IMAGE_UNSUPPORTED`, `413 IMAGE_TOO_LARGE`, `422 INVALID_IMAGE`, `422 OPTIMIZATION_FAILED`, `503 OPTIMIZATION_BUSY`, `503 PREVIEW_CAPACITY_EXCEEDED`, `504 OPTIMIZATION_TIMEOUT`. Detalle completo en [`IMAGE_OPTIMIZATION.md`](IMAGE_OPTIMIZATION.md).

## Perfiles por categoría (S05)

| Categoría | Máx. | Salida | Calidad | Miniatura | Política |
|---|---:|---|---:|---|---|
| `product_image` | 1920 | WebP | 85 | 400 px WebP 80 | `OPTIMIZED_ONLY` |
| `warehouse_evidence` | 1600 | WebP | 85 | No | `OPTIMIZED_ONLY` |
| `damage_evidence` | 2400 | WebP | 90 | No | `KEEP_ORIGINAL` |
| `delivery_photo` | 1920 | WebP | 90 | No | `KEEP_ORIGINAL` |
| `payment_receipt` | 2400 | WebP | 95 | No | `KEEP_ORIGINAL` |
| `delivery_signature` | Sin resize | WebP lossless | — | No | `KEEP_ORIGINAL` |
| `thumbnail` | 400 | WebP | 80 | No | `OPTIMIZED_ONLY` |
| `general_document`, `invoice`, `credit_document` | — | Original | — | No | `ORIGINAL_ONLY` |
| `technical_sheet`, `catalog` (imagen) | 2400 / 1920 | WebP | 90 / 85 | No | `KEEP_ORIGINAL` |
| `technical_sheet`, `catalog` (PDF) y cualquier PDF | — | Original | — | No | `ORIGINAL_ONLY` |
| Desconocida | — | Original | — | No | `ORIGINAL_ONLY` |

Reglas: sin ampliación ni recorte; orientación EXIF corregida; transparencia preservada; EXIF/GPS eliminados en versiones optimizadas; ahorro mínimo 5% (`OPTIMIZATION_MIN_SAVING_PERCENT`); si no hay beneficio o falla, original principal; PDF no se procesa en S05/S06; animados rechazados (`415 ANIMATED_IMAGE_UNSUPPORTED`); HEIC no habilitado.

## Errores añadidos S05/S06

- S05: `INVALID_IMAGE` / `OPTIMIZATION_INVALID_STATE` (422/500), `IMAGE_TOO_LARGE` (413), `REPRESENTATION_NOT_FOUND` (404).
- S06: `ANIMATED_IMAGE_UNSUPPORTED` (415), `OPTIMIZATION_TIMEOUT` (504), `OPTIMIZATION_BUSY` (503), `PREVIEW_NOT_FOUND` (404), `PREVIEW_CAPACITY_EXCEEDED` (503), `UNKNOWN_FORM_FIELD` / `DUPLICATE_FORM_FIELD` / `FILE_REQUIRED` / `INVALID_PROFILE` / `INVALID_MULTIPART` (400), `INVALID_PROJECT_LIMIT` (400).
- Permisos/proyecto: `PROJECT_ID_REQUIRED` (400), `PROJECT_ACCESS_DENIED` (403), `INSUFFICIENT_PROJECT_ROLE` (403), `PROJECT_SUSPENDED`/`PROJECT_ARCHIVED` (409/403 según servicio S03).
- Se mantienen códigos S04 (`MIME_*`, `INVALID_FILE_EXTENSION`, `FILE_TOO_LARGE`, `STORAGE_QUOTA_EXCEEDED`, `IDEMPOTENCY_*`, `FILE_*`, `STORAGE_*`, `RATE_LIMITED`).

## Endpoints administrativos y de sistema

- S03 (auth/usuarios/proyectos/miembros/API Keys/auditoría): `POST /api/v1/auth/login|refresh|logout|change-password`, `GET /api/v1/auth/me`, CRUD de proyectos (`GET /projects`, `POST /projects`, `GET /projects/:id` ahora con `project_role`, `PATCH /projects/:id`, `POST /projects/:id/suspend|reactivate|archive`), miembros (`GET/POST /projects/:id/members`, `PATCH/DELETE /projects/:id/members/:userId`), API Keys (`GET/POST /projects/:id/api-keys`, `POST …/:keyId/rotate|revoke`).
- S01/S02/S06/S08: `GET /health` (liveness), `GET /ready` (PostgreSQL + R2), `GET /api/v1/info` (límites, formatos, perfiles; sin secretos), `GET /docs` (condicional a `SWAGGER_ENABLED`; deshabilitado por defecto en producción).
- **Bootstrap administrativo (S08):** no existe endpoint HTTP. Se ejecuta el CLI compilado `node apps/api/dist/cli/bootstrap-admin.js --confirm` (en el contenedor `unyx-storage-api`, ver `DEPLOYMENT.md`), con contraseña por prompt oculto, advisory lock PostgreSQL, sin sobrescritura de usuarios y auditoría `ADMIN_BOOTSTRAPPED`.
- **Proxy confiable:** `TRUST_PROXY=false` por defecto; acepta `true`, una IP o lista IP/CIDR (validada) para confiar solo en Traefik tras verificar su dirección real. No usar `true` indiscriminadamente; afecta `request.ip` y rate limiting.
- **PreviewStore (S08):** límites configurables `PREVIEW_STORE_TTL_SECONDS` (default 600), `PREVIEW_STORE_MAX_ENTRIES` (default 20), `PREVIEW_STORE_MAX_TOTAL_BYTES` (default 128 MB); mismo comportamiento sin persistencia descrito en la sección de laboratorio.
- El panel usa un BFF propio (`/api/bff/*`) que no forma parte de la API pública y no acepta API Keys.
