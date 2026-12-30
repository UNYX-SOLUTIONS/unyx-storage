# Integración con ERP ALTOSA — UNYX Storage (S05)

Guía práctica para consumir la API de almacenamiento y optimización de imágenes desde el backend del ERP ALTOSA, n8n u otros servicios autorizados. **No** requiere acceso directo a la base de datos de ALTOSA, a Cloudflare R2 ni a credenciales de infraestructura. El endpoint de carga es el mismo de S04: **la categoría selecciona automáticamente el perfil de optimización**.

## 1. Casos de uso cubiertos

| Área | Caso de uso | Categoría sugerida | `external_module` / `external_entity_type` |
|---|---|---|---|
| Pedidos | Comprobante de transferencia/depósito | `payment_receipt` | `orders` / `order` |
| Pedidos | Documento de crédito | `credit_document` | `orders` / `credit` |
| Pedidos | PDF de pedido / factura | `invoice` | `orders` / `order` |
| Bodega | Fotografía de producto | `product_image` | `warehouse` / `product` |
| Bodega | Evidencia de movimiento | `warehouse_evidence` | `warehouse` / `movement` |
| Bodega | Fotografía de daños | `damage_evidence` | `warehouse` / `incident` |
| Logística | Foto de despacho/entrega | `delivery_photo` | `logistics` / `delivery` |
| Logística | Firma de recepción | `delivery_signature` | `logistics` / `delivery` |
| Logística | Evidencia de novedad | `damage_evidence` | `logistics` / `delivery` |
| Catálogo | Imagen de producto/variante | `product_image` | `catalog` / `product` |
| Catálogo | Ficha técnica / catálogo PDF | `technical_sheet`, `catalog` | `catalog` / `product` |

Las categorías son extensibles: cualquier valor que cumpla `^[a-z][a-z0-9_]{1,63}$`. No requiere migración. Las categorías desconocidas se almacenan como `ORIGINAL_ONLY`.

### Optimización automática (S05)

| Categoría | Optimización | Original |
|---|---|---|
| `product_image` | WebP 85, máx. 1920 px, miniatura 400 px | No se conserva (`OPTIMIZED_ONLY`) |
| `warehouse_evidence` | WebP 85, máx. 1600 px | No se conserva (`OPTIMIZED_ONLY`) |
| `damage_evidence` | WebP 90, máx. 2400 px | Se conserva (`KEEP_ORIGINAL`) |
| `delivery_photo` | WebP 90, máx. 1920 px | Se conserva (`KEEP_ORIGINAL`) |
| `payment_receipt` | WebP 95, máx. 2400 px | Se conserva (`KEEP_ORIGINAL`) |
| `delivery_signature` | WebP lossless, sin redimensionar, conserva transparencia | Se conserva (`KEEP_ORIGINAL`) |
| `thumbnail` | WebP 80, máx. 400 px | No se conserva (`OPTIMIZED_ONLY`) |
| `general_document`, `invoice`, `credit_document` | Sin cambios | Original (`ORIGINAL_ONLY`) |
| `technical_sheet`, `catalog` | Imagen: WebP conservador 2400/1920; PDF: original | Imagen: `KEEP_ORIGINAL`; PDF: `ORIGINAL_ONLY` |
| Cualquier PDF / desconocida | Sin cambios | Original (`ORIGINAL_ONLY`) |

- La corrección de orientación EXIF, el redimensionado proporcional sin ampliación y la eliminación de EXIF/GPS en las versiones optimizadas son automáticas.
- Si la optimización no logra al menos 5% de ahorro, el original queda como representación principal y no se crean objetos redundantes (`SKIPPED_NO_BENEFIT`). Si la optimización falla, el original se conserva y se informa `FALLBACK_ORIGINAL` con `optimization_error`.
- El cliente no puede cambiar la política desde la carga. Las fotografías de entrega, firmas y comprobantes conservan su original; puede descargarlo con `?representation=original`.

## 2. Autenticación

- Cada proyecto tiene sus propias **API Keys**.
- Enviar siempre en el header `X-API-Key` (nunca en query parameters).
- El proyecto se deriva de la API Key; **no envíe `project_id`** en formularios, query ni JSON.
- La API Key se crea desde la API administrativa (JWT) y el valor completo solo se muestra una vez. Guárdelo en el gestor de secretos del ERP/n8n.
- Scopes necesarios:

| Operación | Scope |
|---|---|
| Subir archivo | `files:upload` |
| Listar archivos | `files:list` |
| Consultar metadatos / descargar | `files:read` |
| Generar URL firmada | `files:signed-url` |
| Actualizar metadatos | `files:metadata` |
| Eliminar archivo | `files:delete` |
| Estadísticas | `storage:stats` |

Ejemplo de creación administrativa (desde backend con JWT, nunca desde el navegador):

```bash
curl -X POST "$UNYX_API_URL/api/v1/projects/$PROJECT_ID/api-keys" \
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "altosa-erp-prod",
    "scopes": ["files:upload","files:read","files:list","files:metadata","files:signed-url","storage:stats"]
  }'
```

La respuesta contiene `data.api_key` (metadatos, incluido `id` y `key_prefix`) y `data.secret` (clave completa). **`secret` no vuelve a mostrarse.** No incluya `files:delete` salvo que el caso de uso lo requiera.

## 3. Carga de archivos

`POST /api/v1/files` con `multipart/form-data`.

Campos:

- `file`: archivo (JPEG, PNG, WebP o PDF).
- `category`: categoría (por defecto `general_document`).
- `external_module`, `external_entity_type`, `external_entity_id`: referencias genéricas del ERP (opcionales).
- `metadata`: objeto JSON serializado como string (opcional, máximo 16 KB; no incluir datos personales innecesarios).
- Header opcional `Idempotency-Key` (8–128 caracteres `[A-Za-z0-9._:-]`).

### cURL

```bash
curl -X POST "$UNYX_API_URL/api/v1/files" \
  -H "X-API-Key: $UNYX_API_KEY" \
  -H "Idempotency-Key: order-PED-000456-delivery-photo" \
  -F "file=@entrega.jpg;type=image/jpeg" \
  -F "category=delivery_photo" \
  -F "external_module=logistics" \
  -F "external_entity_type=delivery" \
  -F "external_entity_id=ENT-000123" \
  -F 'metadata={"warehouse":"GYE","order_id":"PED-000456"}'
```

Respuesta `201` (el `id` es el identificador estable que debe conservar el ERP):

```json
{
  "success": true,
  "data": {
    "id": "0f6b3a4e-9f0c-4a0e-8f94-5c3d2b1a7e11",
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
    "created_at": "2026-12-29T17:01:15.835Z",
    "updated_at": "2026-12-29T17:01:15.835Z",
    "deleted_at": null,
    "variants": [
      {
        "id": "uuid-variant",
        "variant_type": "ORIGINAL",
        "mime_type": "image/jpeg",
        "size_bytes": "258985",
        "sha256": "…",
        "width": 900,
        "height": 1200,
        "quality": null,
        "created_at": "2026-12-29T17:01:15.835Z"
      }
    ]
  }
}
```

Notas:

- La respuesta **no** expone `object_key`, `bucket` ni proveedor físico. No dependa de ellos.
- El nombre original se conserva en PostgreSQL; el Object Key se genera internamente con UUID.
- `stored_size_bytes` es el tamaño de la representación principal (WebP si fue optimizada); `stored_physical_bytes` incluye principal + original retenido + miniatura y es lo que consume la cuota.
- `original_sha256` es el SHA-256 del archivo recibido; `stored_sha256` es el SHA-256 de la representación principal. En `KEEP_ORIGINAL`, la variante `ORIGINAL` conserva el archivo original byte por byte.
- `compression_percent` es el ahorro de la representación principal optimizada; es `null` si la principal es el original (`ORIGINAL_ONLY`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`).
- PDFs y `general_document`/`invoice`/`credit_document` no se transforman: `mime_type == original_mime_type` y `original_size_bytes == stored_size_bytes`.

## 4. Consulta por referencia externa

```bash
# Archivos de una entrega
curl "$UNYX_API_URL/api/v1/files?external_module=logistics&external_entity_type=delivery&external_entity_id=ENT-000123" \
  -H "X-API-Key: $UNYX_API_KEY"

# Filtros disponibles: category, external_module, external_entity_type,
# external_entity_id, mime_type, status, from, to, page, limit
curl "$UNYX_API_URL/api/v1/files?external_module=orders&external_entity_type=order&external_entity_id=PED-000456&limit=20&page=1" \
  -H "X-API-Key: $UNYX_API_KEY"

# Metadatos de un archivo
curl "$UNYX_API_URL/api/v1/files/$FILE_ID" -H "X-API-Key: $UNYX_API_KEY"
```

Respuesta de listado: `data.items[]` y `data.pagination = { page, limit, total, total_pages }`. Por defecto se excluyen archivos `DELETED`; use `status=DELETED` para consultarlos.

## 5. Descarga e imágenes optimizadas

```bash
# Representación principal (WebP optimizado si existe; si no, original)
curl -L "$UNYX_API_URL/api/v1/files/$FILE_ID/download" \
  -H "X-API-Key: $UNYX_API_KEY" -o archivo.webp

# Original retenido (KEEP_ORIGINAL; byte-idéntico al archivo subido)
curl -L "$UNYX_API_URL/api/v1/files/$FILE_ID/download?representation=original" \
  -H "X-API-Key: $UNYX_API_KEY" -o original.jpg

# Miniatura WebP (si el perfil la generó)
curl -L "$UNYX_API_URL/api/v1/files/$FILE_ID/thumbnail" \
  -H "X-API-Key: $UNYX_API_KEY" -o miniatura.webp
```

- `representation`: `primary` (por defecto), `original`, `optimized`, `thumbnail`.
- Devuelve streaming con `Content-Type`, `Content-Length`, `Content-Disposition` y `Cache-Control: private, no-store`.
- Si la representación solicitada no existe (p. ej. `original` en `OPTIMIZED_ONLY`, o miniatura en `warehouse_evidence`) responde `404 REPRESENTATION_NOT_FOUND`.
- Verifique integridad con `stored_sha256` para la principal y con `variants[].sha256` / `original_sha256` para variantes/original.

## 6. URL temporal firmada

```bash
# URL firmada de la representación principal
curl -X POST "$UNYX_API_URL/api/v1/files/$FILE_ID/signed-url" \
  -H "X-API-Key: $UNYX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"expires_in_seconds":300}'

# URL firmada del original retenido (evidencias/comprobantes)
curl -X POST "$UNYX_API_URL/api/v1/files/$FILE_ID/signed-url" \
  -H "X-API-Key: $UNYX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"expires_in_seconds":300,"representation":"original"}'
```

- Por defecto 300 segundos; máximo 604800 (límite del proveedor).
- Devuelve `file_id`, `representation`, `url`, `expires_at`, `expires_in_seconds`, `method: "GET"`.
- La URL no se almacena ni se registra; expira pronto. **No la guarde en el ERP**; solicítela cuando la necesite.
- El bucket es privado; la URL firmada es el único acceso temporal sin API Key.

## 7. Actualización de metadatos

```bash
curl -X PATCH "$UNYX_API_URL/api/v1/files/$FILE_ID/metadata" \
  -H "X-API-Key: $UNYX_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "category": "warehouse_evidence",
    "external_entity_id": "ENT-000999",
    "metadata": {"warehouse":"UIO","order_id":"PED-000777"}
  }'
```

Solo se permiten `category`, `external_module`, `external_entity_type`, `external_entity_id` y `metadata`. Campos como `object_key`, `status`, `mime_type` o tamaños se rechazan con `400 VALIDATION_ERROR`.

## 8. Eliminación

```bash
curl -X DELETE "$UNYX_API_URL/api/v1/files/$FILE_ID" \
  -H "X-API-Key: $UNYX_API_KEY"
```

- Requiere scope `files:delete`.
- El estado pasa por `DELETING` y finalmente `DELETED`; el objeto de R2 se elimina y el registro/auditoría se conserva.
- Si R2 falla, el archivo queda en `DELETING` y puede reintentarse el mismo `DELETE`; es idempotente.
- No existe eliminación masiva.

## 9. Estadísticas reales del proyecto

```bash
curl "$UNYX_API_URL/api/v1/storage/stats" -H "X-API-Key: $UNYX_API_KEY"
```

Devuelve `file_count`, `stored_bytes` (string), `quota_bytes`, `remaining_bytes`, `by_category[]` y `by_mime_type[]` calculados desde PostgreSQL (archivos `READY`/`DELETING`). La aplicación de cuotas durante la carga usa bloqueo de fila del proyecto para evitar sobreasignación concurrente.

## 10. Idempotencia y reintentos

- Envíe `Idempotency-Key` único por operación lógica (por ejemplo, `order-PED-000456-delivery-photo`).
- La clave está limitada al proyecto autenticado.
- Mismos bytes + misma clave con archivo `READY` → `201` con el mismo `data.id` y header `Idempotency-Replayed: true`.
- Misma clave con contenido diferente → `409 IDEMPOTENCY_CONFLICT`.
- Misma clave mientras hay otra carga en curso → `409 IDEMPOTENCY_IN_PROGRESS` (reintentar más tarde con la misma clave).
- La vigencia está ligada al registro del archivo; no hay deduplicación global entre proyectos.
- **Recomendación de reintentos:** ante error de red/timeout/5xx, reintente con la misma `Idempotency-Key`; no genere una clave nueva para el mismo archivo. Ante 4xx de validación, corrija la solicitud antes de reintentar.

## 11. Ejemplo TypeScript

```ts
interface UnyxFile {
  id: string;
  original_filename: string;
  original_mime_type: string;
  original_extension: string;
  mime_type: string;
  extension: string;
  original_size_bytes: string;
  stored_size_bytes: string;
  stored_physical_bytes: string;
  original_sha256: string;
  stored_sha256: string | null;
  original_width: number | null;
  original_height: number | null;
  stored_width: number | null;
  stored_height: number | null;
  original_retained: boolean;
  optimization_profile: string;
  retention_policy: "OPTIMIZED_ONLY" | "KEEP_ORIGINAL" | "ORIGINAL_ONLY";
  primary_representation: "ORIGINAL" | "OPTIMIZED";
  optimization_status:
    | "NOT_REQUIRED"
    | "OPTIMIZED"
    | "SKIPPED_NO_BENEFIT"
    | "FALLBACK_ORIGINAL"
    | "FAILED";
  optimization_error: string | null;
  processing_time_ms: number | null;
  compression_percent: number | null;
  category: string;
  external_module: string | null;
  external_entity_type: string | null;
  external_entity_id: string | null;
  metadata: Record<string, unknown> | null;
  status: "PENDING" | "READY" | "FAILED" | "DELETING" | "DELETED";
  visibility: "PRIVATE" | "PUBLIC";
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  variants: Array<{
    id: string;
    variant_type: "ORIGINAL" | "OPTIMIZED" | "THUMBNAIL" | "PREVIEW";
    mime_type: string;
    size_bytes: string;
    sha256: string;
    width: number | null;
    height: number | null;
    quality: number | null;
    created_at: string;
  }>;
}

class UnyxStorageClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { "X-API-Key": this.apiKey, ...extra };
  }

  async upload(input: {
    file: Blob;
    filename: string;
    category: string;
    externalModule?: string;
    externalEntityType?: string;
    externalEntityId?: string;
    metadata?: Record<string, unknown>;
    idempotencyKey?: string;
  }): Promise<{ file: UnyxFile; replayed: boolean }> {
    const form = new FormData();
    form.append("file", input.file, input.filename);
    form.append("category", input.category);
    if (input.externalModule) form.append("external_module", input.externalModule);
    if (input.externalEntityType) form.append("external_entity_type", input.externalEntityType);
    if (input.externalEntityId) form.append("external_entity_id", input.externalEntityId);
    if (input.metadata) form.append("metadata", JSON.stringify(input.metadata));

    const response = await fetch(`${this.baseUrl}/api/v1/files`, {
      method: "POST",
      headers: this.headers(
        input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {},
      ),
      body: form,
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(`UNYX upload failed: ${body?.error?.code ?? response.status}`);
    }
    return { file: body.data, replayed: response.headers.get("idempotency-replayed") === "true" };
  }

  async findByExternal(entityType: string, entityId: string): Promise<UnyxFile[]> {
    const url = new URL(`${this.baseUrl}/api/v1/files`);
    url.searchParams.set("external_entity_type", entityType);
    url.searchParams.set("external_entity_id", entityId);
    url.searchParams.set("limit", "100");
    const response = await fetch(url, { headers: this.headers() });
    if (!response.ok) throw new Error(`UNYX list failed: ${response.status}`);
    const body = await response.json();
    return body.data.items;
  }

  async download(
    fileId: string,
    representation: "primary" | "original" | "optimized" | "thumbnail" = "primary",
  ): Promise<Buffer> {
    const url = new URL(`${this.baseUrl}/api/v1/files/${fileId}/download`);
    if (representation !== "primary") url.searchParams.set("representation", representation);
    const response = await fetch(url, { headers: this.headers() });
    if (!response.ok) throw new Error(`UNYX download failed: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async createSignedUrl(
    fileId: string,
    expiresInSeconds = 300,
    representation: "primary" | "original" | "optimized" | "thumbnail" = "primary",
  ): Promise<string> {
    const response = await fetch(`${this.baseUrl}/api/v1/files/${fileId}/signed-url`, {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ expires_in_seconds: expiresInSeconds, representation }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(`UNYX signed-url failed: ${body?.error?.code}`);
    return body.data.url;
  }
}
```

## 12. Integración desde n8n

Flujo recomendado para guardar una evidencia de entrega:

1. Nodo **HTTP Request** (Upload):
   - Method: `POST`
   - URL: `{{$env.UNYX_API_URL}}/api/v1/files`
   - Authentication: None (usar header manual)
   - Header: `X-API-Key: {{$env.UNYX_API_KEY}}` (configurar como credencial/entorno, no en el JSON exportado)
   - Header: `Idempotency-Key: {{$json.order_id}}-delivery-photo`
   - Body: `Form-Data`
     - `file`: campo binario de la foto
     - `category`: `delivery_photo`
     - `external_module`: `logistics`
     - `external_entity_type`: `delivery`
     - `external_entity_id`: `{{$json.delivery_id}}`
     - `metadata`: `{"warehouse":"{{$json.warehouse}}","order_id":"{{$json.order_id}}"}`
   - Retry on Fail: activado (misma Idempotency-Key).
2. Guardar `data.id` en el ERP (no guardar URL firmada).
3. Para consultar evidencias de una entrega: **HTTP Request** GET:
   `{{$env.UNYX_API_URL}}/api/v1/files?external_entity_type=delivery&external_entity_id={{$json.delivery_id}}`
   con header `X-API-Key`.
4. Para descargar: **HTTP Request** GET `.../files/{{$json.file_id}}/download`, Response Format: File, header `X-API-Key`.
5. Para entrega a un tercero temporal: POST `.../files/{{$json.file_id}}/signed-url` y usar `data.url` sin almacenarla.

Notas n8n:

- En HTTP Request con `Form-Data`, seleccione `Binary` para el campo `file` y `String` para los demás.
- No configure reintentos con una Idempotency-Key distinta en cada intento.
- Trate `429 RATE_LIMITED` con backoff; `409 IDEMPOTENCY_IN_PROGRESS` reintentando más tarde con la misma clave.
- Nunca registre en logs de n8n el header `X-API-Key` ni el valor de `data.url` de signed-url.

## 13. Manejo de errores

Formato uniforme:

```json
{
  "success": false,
  "error": {
    "code": "FILE_TOO_LARGE",
    "message": "File exceeds the maximum allowed size.",
    "request_id": "uuid",
    "details": []
  }
}
```

| Código | HTTP | Causa típica |
|---|---:|---|
| `API_KEY_REQUIRED` / `API_KEY_INVALID` | 401 | Falta header o clave incorrecta |
| `API_KEY_REVOKED` / `API_KEY_EXPIRED` | 401 | Clave revocada o expirada |
| `INSUFFICIENT_SCOPE` | 403 | Scope insuficiente para la operación |
| `PROJECT_SUSPENDED` / `PROJECT_ARCHIVED` | 403 | Proyecto no operativo |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Contenido no detectado como JPEG/PNG/WebP/PDF (incluye SVG/HTML/HEIC) |
| `MIME_MISMATCH` | 415 | MIME declarado no coincide con el contenido |
| `MIME_TYPE_NOT_ALLOWED` | 415 | MIME no permitido en el proyecto |
| `INVALID_FILE_EXTENSION` | 400 | Extensión no coincide con el contenido |
| `INVALID_FILENAME`, `EMPTY_FILE`, `INVALID_METADATA`, `INVALID_CATEGORY`, `UNKNOWN_FORM_FIELD` | 400 | Validación de entrada |
| `FILE_TOO_LARGE` | 413 | Excede límite global o del proyecto |
| `IMAGE_TOO_LARGE` | 413 | La imagen excede `MAX_IMAGE_PIXELS` |
| `STORAGE_QUOTA_EXCEEDED` | 413 | Cuota física del proyecto agotada (incluye originales retenidos y miniaturas) |
| `INVALID_IMAGE` | 422 | Imagen no decodificable o no soportada por el procesador |
| `OPTIMIZATION_INVALID_STATE` | 500 | Estado interno de optimización inconsistente |
| `IDEMPOTENCY_CONFLICT` / `IDEMPOTENCY_IN_PROGRESS` | 409 | Clave usada con otro contenido o carga en curso |
| `FILE_NOT_FOUND` | 404 | No existe en el proyecto autenticado |
| `REPRESENTATION_NOT_FOUND` | 404 | La representación solicitada (original/optimizada/miniatura) no existe |
| `FILE_NOT_READY` | 409 | Archivo no está `READY` |
| `STORAGE_UPLOAD_FAILED` / `STORAGE_DOWNLOAD_FAILED` / `STORAGE_DELETE_FAILED` | 502 | Fallo temporal de R2 |
| `RATE_LIMITED` | 429 | Límite de solicitudes excedido |

## 14. Identificadores que debe conservar el ERP

- **Obligatorio:** `data.id` (UUID estable del archivo).
- **Recomendado:** `category`, `external_module`, `external_entity_type`, `external_entity_id`, `metadata` propia del negocio, `original_mime_type`, `mime_type`, `original_size_bytes`, `stored_size_bytes`, `original_sha256`, `stored_sha256`, `original_retained`.
- Para evidencias con valor documental, conservar también `primary_representation`, `retention_policy` y los `variants[]` (tipos `ORIGINAL`/`THUMBNAIL` y sus `sha256`) si necesita auditar la representación original.
- **No conservar como referencia:** URLs firmadas (expiran), `object_key`/`bucket` (no se exponen y son internos), `key_prefix` de API Keys (solo para identificación administrativa).
- El nombre original (`original_filename`) es informativo; no identifica físicamente el objeto.

## 15. Límites de S05

- Formatos aceptados: JPEG, PNG, WebP, PDF. HEIC/HEIF no habilitado; SVG, HTML, ejecutables y archivos comprimidos rechazados.
- Tamaño máximo global `MAX_UPLOAD_SIZE_MB` (25 MB por defecto) y por proyecto `max_file_size_bytes`; se aplica el menor.
- Límite de píxeles `MAX_IMAGE_PIXELS` (40,000,000) y concurrencia de procesamiento `MAX_PROCESSING_CONCURRENCY` (2) para evitar descompresión excesiva.
- La cuota cuenta el espacio físico total: versión principal + original retenido + miniatura.
- La detección de tipo por contenido y Sharp **no** sustituyen un análisis antimalware; se recomienda antivirus en el flujo del ERP que recibe archivos externos.
- S05 optimiza imágenes; **no** modifica PDFs (sin qpdf/Ghostscript). La calidad perceptual de los perfiles se validará con fotografías representativas en S07.
- El bucket permanece privado; no se permite acceso público ni PUT directo público.

## 16. Notas S06 para la integración ALTOSA

El contrato del ERP (API Key + scopes) **no cambia** en S06. Las novedades S06 son internas del panel administrativo y del endurecimiento del motor:

- **Animados rechazados:** un WebP/GIF animado enviado por el ERP a `POST /api/v1/files` se rechaza con `415 ANIMATED_IMAGE_UNSUPPORTED` (antes el flujo no lo soportaba explícitamente). Enviar solo imágenes estáticas.
- **Capacidad de procesamiento:** si la cola de Sharp está llena, `POST /api/v1/files` responde `503 OPTIMIZATION_BUSY`; reintentar con backoff y la misma `Idempotency-Key`.
- **Timeout de optimización:** en la carga normal, un timeout de Sharp se resuelve como archivo `READY` con `optimization_status="FALLBACK_ORIGINAL"` y `optimization_error` que empieza con `OPTIMIZATION_TIMEOUT`; la representación principal es el original. El ERP debe aceptar `FALLBACK_ORIGINAL` como éxito válido (igual que en S05).
- **Acceso administrativo:** el panel usa JWT + `X-Project-Id` y roles `READER`/`MANAGER`/`OWNER`; esto no afecta a las API Keys del ERP. Los endpoints del laboratorio (`/api/v1/optimization/preview*`) son solo para JWT administrativo y no deben usarse desde ALTOSA.
- **Búsqueda y estadísticas:** `GET /api/v1/files?search=` y los campos ampliados de `/api/v1/storage/stats` (`ready_file_count`, `optimized_file_count`, `original_bytes`, `primary_bytes`, `variant_bytes`, `net_savings_bytes`) están disponibles también para API Keys con los scopes correspondientes (`files:list`, `storage:stats`).
- **Panel interno:** el panel permite a OWNER/MANAGER cargar, editar metadatos y probar optimizaciones; solo OWNER puede eliminar archivos. Las acciones de panel con JWT se auditan con el usuario actor igual que las de API Key.

## 17. Hallazgos S07 para la integración ALTOSA

El contrato de la API para el ERP **no cambia** en S07. Hallazgos de la validación (dataset sintético, detalle en [`S07_QUALITY_PERFORMANCE_REPORT.md`](S07_QUALITY_PERFORMANCE_REPORT.md)):

- **Perfiles:** recomendación preliminar **mantener** los perfiles actuales (producto 1920/q85, bodega 1600/q85, daño 2400/q90, entrega 1920/q90, comprobante 2400/q95, firma lossless, PDF/ORIGINAL_ONLY). No se modificó ningún perfil. Cualquier cambio requiere fotos reales autorizadas y aprobación expresa.
- **Almacenamiento vs descarga:** en `KEEP_ORIGINAL` (evidencias, comprobantes, firmas, catálogo/ficha) el espacio físico **aumenta** porque se conserva el original; el ahorro se obtiene en descarga (p. ej. daño 57.9 %, entrega 55.4 %, comprobante 11.7 %, firma 64.1 %). En `OPTIMIZED_ONLY` (producto 77.8 %, bodega 63.7 %) el ahorro físico es real porque el original se descarta.
- **Subida inicial:** la optimización backend no reduce los bytes que el teléfono/ERP envía al VPS; el ahorro aplica después del procesamiento. La compresión previa en navegador/móvil se analizó pero **no se implementa** en S07; cualquier política futura debe excluir comprobantes, firmas, evidencias sensibles y documentos sin autorización, conservar el original cuando corresponda y dejar la optimización definitiva a Sharp (S09).
- **QR y etiquetas:** en la matriz sintética hubo 2 fallos de lectura QR (producto 1600 px/q75 y q80) con comportamiento no monotónico; los originales fueron legibles y 70/72 combinaciones pasaron. El ERP debe validar sus códigos QR/etiquetas con el lector real y evitar asumir que más resolución/calidad siempre implica lectura (probar el perfil elegido con imágenes reales).
- **HEIC:** no se decodifica; rechazo controlado `415 UNSUPPORTED_MEDIA_TYPE`. Para iPhone usar cámara configurada en "Más compatible" (JPEG) o convertir a JPEG antes de enviar; no se añadió infraestructura HEIC.
- **Idempotencia concurrente:** probada con 4 solicitudes simultáneas de la misma clave: una crea el archivo (201) y las demás reciben `409 IDEMPOTENCY_IN_PROGRESS`; el reintento posterior devuelve el mismo archivo con `Idempotency-Replayed: true`. El ERP debe reintentar con backoff usando la misma `Idempotency-Key` y el mismo contenido.
- **Estabilidad/errores:** corruptos `422 INVALID_IMAGE`, 45 MP `413 IMAGE_TOO_LARGE`, PDF en laboratorio `415`; cola llena `503 OPTIMIZATION_BUSY`; fallos de persistencia R2/DB se compensan y se registran; los originales retenidos/ORIGINAL_ONLY se conservan byte a byte (SHA-256 verificado).
