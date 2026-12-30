# Optimización de imágenes y laboratorio — UNYX Storage

Documento de referencia de S05 (motor de optimización) y S06 (laboratorio experimental desde el panel administrativo). La fuente principal de verdad del proyecto es [`MASTER.md`](MASTER.md).

## 1. Alcance

- Procesar **JPEG, PNG y WebP** con Sharp 0.35.6 antes de almacenar en Cloudflare R2, según la categoría ALTOSA del archivo.
- **PDF, HEIC/HEIF, animados, SVG, HTML, ejecutables y comprimidos no se procesan** en esta fase.
- Mantener el contrato de `POST /api/v1/files` para el ERP: el cliente envía `file` + `category` y el servidor decide perfil, política, representación principal y variantes.
- Ofrecer un **laboratorio interno** (solo JWT administrativo) para comparar parámetros de Sharp sin persistir archivos ni consumir cuota.

## 2. Perfiles vigentes

| Categoría / perfil | Lado mayor | Salida | Calidad | Miniatura | Política |
|---|---:|---|---:|---|---|
| `product_image` | 1920 px | WebP | 85 | Sí (400 px, WebP 80) | `OPTIMIZED_ONLY` |
| `warehouse_evidence` | 1600 px | WebP | 85 | No | `OPTIMIZED_ONLY` |
| `damage_evidence` | 2400 px | WebP | 90 | No | `KEEP_ORIGINAL` |
| `delivery_photo` | 1920 px | WebP | 90 | No | `KEEP_ORIGINAL` |
| `payment_receipt` | 2400 px | WebP | 95 | No | `KEEP_ORIGINAL` |
| `delivery_signature` | Sin redimensionar | WebP lossless | Sin pérdida | No | `KEEP_ORIGINAL` (preserva alfa) |
| `thumbnail` | 400 px | WebP | 80 | No | `OPTIMIZED_ONLY` |
| `general_document`, `invoice`, `credit_document` | — | Original | — | No | `ORIGINAL_ONLY` |
| `technical_sheet` | Imagen: 2400 px | WebP | 90 | No | Imagen: `KEEP_ORIGINAL`; PDF: `ORIGINAL_ONLY` |
| `catalog` | Imagen: 1920 px | WebP | 85 | No | Imagen: `KEEP_ORIGINAL`; PDF: `ORIGINAL_ONLY` |
| Categoría desconocida (`original`) | — | Original | — | No | `ORIGINAL_ONLY` |
| Cualquier PDF | — | Original | — | No | `ORIGINAL_ONLY` |

- Contratos en `packages/shared/src/optimization.ts` y `apps/api/src/modules/optimization/optimization.profiles.ts`.
- El cliente **no** puede enviar política, calidad ni dimensión máxima en `POST /api/v1/files`; solo el laboratorio interno permite overrides experimentales.
- Los perfiles son iniciales y están sujetos a validación visual con fotografías reales en S07.

## 3. Pipeline y reglas de transformación

1. Validación de carga: MIME real (`file-type` + firma PDF), MIME declarado, extensión, allow-list global y del proyecto, tamaño, píxeles y cuota.
2. `optimize()` resuelve el perfil por categoría y MIME. PDF o `ORIGINAL_ONLY` no pasan por Sharp para imágenes (`NOT_REQUIRED`); las imágenes `ORIGINAL_ONLY` solo se inspeccionan para guardar dimensiones.
3. Sharp: `limitInputPixels = MAX_IMAGE_PIXELS`, `sequentialRead`, `.rotate()` (orientación EXIF), `.toColourspace("srgb")`, `.resize({ fit: "inside", withoutEnlargement: true })` solo con límite, `.webp({ quality, lossless, effort: 4 })`.
4. Miniaturas: 400 px WebP 80, sin ampliación; se omiten si el original no supera 400 px o si no aportan reducción frente al optimizado.
5. Validación de salida: WebP decodificable, no vacío, dimensiones esperadas ±1 px, sin ampliación, ≤ máximo del perfil, aspecto dentro de 2 %, transparencia preservada si el original tenía alfa.
6. Ahorro: `OPTIMIZATION_MIN_SAVING_PERCENT` (5 % por defecto). Si el ahorro es menor, estado `SKIPPED_NO_BENEFIT` y el original queda como principal. En el laboratorio no se aplica este umbral (se muestra el ahorro real, aunque sea negativo).
7. Metadatos: las versiones optimizadas no llaman `withMetadata()`; EXIF/GPS no se copian. El original retenido conserva sus bytes exactos.

### Representación y variantes

- `StoredFile` es la representación **principal**: `OPTIMIZED` (WebP) u `ORIGINAL`.
- `FileVariant` solo contiene adicionales:
  - `ORIGINAL`: cuando la principal es optimizada y la política es `KEEP_ORIGINAL`.
  - `THUMBNAIL`: cuando aplica y aporta reducción.
  - `OPTIMIZED`/`PREVIEW`: reservados; no se crean en S05/S06.
- `stored_physical_bytes = principal + original retenido + miniatura`; cuota y estadísticas usan este total físico.
- `optimization_status`: `NOT_REQUIRED`, `OPTIMIZED`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`, `FAILED` (reservado para fallos de almacenamiento; independiente de `StoredFile.status`).
- `primary_representation`: `ORIGINAL` u `OPTIMIZED`; `compression_percent` es `null` cuando la principal es el original.

### Representaciones descargables

`GET /api/v1/files/:id/download?representation=primary|original|optimized|thumbnail`

- `original`: original retenido o principal original; si fue descartado en `OPTIMIZED_ONLY` → `404 REPRESENTATION_NOT_FOUND`.
- `optimized`: principal optimizado (o variante futura); si no existe → `404 REPRESENTATION_NOT_FOUND`.
- `thumbnail`: miniatura WebP; si no existe → `404 REPRESENTATION_NOT_FOUND`.
- `primary`: por defecto; sirve la representación principal.

## 4. Endurecimiento y límites (S05/S06)

- **Píxeles:** `MAX_IMAGE_PIXELS=40000000` por defecto (`limitInputPixels` + verificación explícita). Exceso → `413 IMAGE_TOO_LARGE`.
- **Sharp:** `sharp.cache({ files: 0, items: 0, memory: 64 })` y `sharp.concurrency(1)`; la concurrencia se controla con semáforo propio (`MAX_PROCESSING_CONCURRENCY=2`).
- **Cola acotada:** `MAX_PROCESSING_QUEUE=10`; al superar concurrencia + cola → `503 OPTIMIZATION_BUSY`. El error se propaga tanto en `POST /api/v1/files` como en el laboratorio (no hay fallback silencioso a original cuando falta capacidad).
- **Timeout:** `OPTIMIZATION_TIMEOUT_SECONDS=30`; Sharp `.timeout({ seconds })` en inspección, generación y validación.
  - Laboratorio (`optimizeExperimental`): se propaga `504 OPTIMIZATION_TIMEOUT`.
  - Carga normal (`POST /api/v1/files`): un timeout de Sharp durante inspección/generación se resuelve como `FALLBACK_ORIGINAL` (`READY`, original principal, `optimization_error="OPTIMIZATION_TIMEOUT: …"`) para no perder la carga; `files.service` conserva el mapeo defensivo a `504 OPTIMIZATION_TIMEOUT` si el error escapara.
- **Animados:** `meta.pages > 1` → rechazo `415 ANIMATED_IMAGE_UNSUPPORTED` (no se procesa solo el primer frame).
- **HEIC/HEIF:** no habilitado; rechazo `415 UNSUPPORTED_MEDIA_TYPE` en validación de archivo.
- **Temporales:** directorio `UPLOAD_TEMP_DIR`; `finally` limpia el temporal de carga y de laboratorio (éxito o error). Verificado directorio vacío tras S05/S06.
- **Fallos parciales:** si la optimización falla tras inspeccionar el original, el archivo de carga queda `READY` con `FALLBACK_ORIGINAL` y `optimization_error` visible, sin subir objetos redundantes. Si falla R2, el flujo de compensación de S04/S05 deja el archivo `FAILED` y sin huérfanos.
- **Reconciliación:** `storage:reconcile` usa el conjunto de claves de principal + variantes (`keySet`) para detectar/eliminar objetos huérfanos.
- **Idempotencia:** cubierta funcionalmente en S04 (`Idempotency-Key` por proyecto). **No se ha medido** todavía el comportamiento bajo solicitudes concurrentes con la misma clave; queda para pruebas de carga S07/S08.
- **Laboratorio sin persistencia:** `optimizeExperimental` no crea `StoredFile`, `FileVariant`, auditoría de archivo ni objetos R2. Evidencia S06: recuentos de BD y claves R2 sin cambios antes/después de crear y descartar previews.

## 5. Laboratorio de optimización (S06)

Solo JWT administrativo con `X-Project-Id` y rol de proyecto `MANAGER` u `OWNER` en proyecto `ACTIVE`.

### `POST /api/v1/optimization/preview`

`multipart/form-data`; un único `file` (JPEG/PNG/WebP) y campos opcionales:

| Campo | Rango / valores | Default |
|---|---|---|
| `profile` | perfil de salida WebP (p. ej. `product_image`, `delivery_signature`) | `product_image` |
| `quality` | entero 40–100 | calidad del perfil o 85 |
| `max_dimension` | entero 64–4096 | dimensión del perfil (o sin redimensionar) |
| `lossless` | booleano (`true/false`, `1/0`, `yes/no`, `on/off`) | del perfil |
| `generate_thumbnail` | booleano | del perfil |

Respuesta `200` (`Cache-Control: no-store`):

```json
{
  "success": true,
  "data": {
    "preview_id": "uuid",
    "expires_at": "2026-…Z",
    "persisted": false,
    "profile": {
      "name": "product_image",
      "max_dimension_px": 800,
      "output_format": "webp",
      "quality": 82,
      "lossless": false,
      "generate_thumbnail": true
    },
    "original": {
      "filename": "lab-product.jpg",
      "mime_type": "image/jpeg",
      "size_bytes": "123456",
      "width": 1600,
      "height": 1000,
      "has_alpha": false
    },
    "optimized": {
      "mime_type": "image/webp",
      "size_bytes": "45678",
      "width": 800,
      "height": 500,
      "has_alpha": false,
      "sha256": "…",
      "quality": 82,
      "lossless": false,
      "compression_percent": 63,
      "saving_bytes": "77778"
    },
    "thumbnail": {
      "mime_type": "image/webp",
      "size_bytes": "12345",
      "width": 400,
      "height": 250,
      "sha256": "…"
    },
    "processing_time_ms": 41,
    "resized": { "max_dimension_px": 800 }
  }
}
```

- `optimized.has_alpha` y `original.has_alpha` reflejan metadatos reales de Sharp (corregido en S06; el laboratorio verifica transparencia real con PNG alfa lossless).
- `saving_bytes` puede ser negativo si el resultado pesa más (p. ej. lossless sobre original pequeño); el laboratorio lo muestra sin bloquear.
- Errores: `400 VALIDATION_ERROR`, `400 FILE_REQUIRED`, `400 UNKNOWN_FORM_FIELD`, `400 DUPLICATE_FORM_FIELD`, `400 INVALID_PROFILE`, `400 INVALID_MULTIPART` (p. ej. múltiples archivos por límite de Fastify), `401 AUTH_REQUIRED` (API Key no sirve aquí), `403 INSUFFICIENT_PROJECT_ROLE`, `400 PROJECT_ID_REQUIRED`, `413 FILE_TOO_LARGE`, `413 IMAGE_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE` (PDF), `415 ANIMATED_IMAGE_UNSUPPORTED`, `422 INVALID_IMAGE`, `422 OPTIMIZATION_FAILED`, `503 OPTIMIZATION_BUSY`, `503 PREVIEW_CAPACITY_EXCEEDED`, `504 OPTIMIZATION_TIMEOUT`.

### `GET /api/v1/optimization/preview/:previewId/result?kind=optimized|thumbnail`

- JWT + `X-Project-Id`, rol `READER` o superior. Solo el usuario creador y el mismo proyecto pueden leerlo (`404 PREVIEW_NOT_FOUND` en otro caso; API Key → `401 AUTH_REQUIRED`).
- Binario `image/webp`, `Cache-Control: no-store`, `Content-Disposition: inline`, `X-UNYX-SHA256`.
- Si no existe miniatura → `404 REPRESENTATION_NOT_FOUND`.

### `DELETE /api/v1/optimization/preview/:previewId`

- JWT + `X-Project-Id`; idempotente: `{ "removed": true | false }`. El frontend lo invoca al descartar el preview y al desmontar la vista.

### Almacén de previews

`PreviewStore` en memoria del proceso API (límites configurables desde S08 con `PREVIEW_STORE_TTL_SECONDS`, `PREVIEW_STORE_MAX_ENTRIES`, `PREVIEW_STORE_MAX_TOTAL_BYTES`; defaults siguientes):

- TTL 10 minutos por entrada (`PREVIEW_STORE_TTL_SECONDS=600`).
- Máximo 20 entradas (`PREVIEW_STORE_MAX_ENTRIES=20`).
- Máximo 128 MB de buffers combinados (optimizado + miniatura; `PREVIEW_STORE_MAX_TOTAL_BYTES=134217728`); se desalojan entradas más antiguas al superar cupo.
- `previewId` UUID; `userId` + `projectId` validados en cada lectura/borrado.
- Sin persistencia en disco, PostgreSQL ni R2. Al reiniciar la API los previews desaparecen.
- `PREVIEW_CAPACITY_EXCEEDED` si un único resultado supera 128 MB (poco probable por `MAX_IMAGE_PIXELS` y salida WebP, pero está acotado).

## 6. Consumo de recursos y límites conocidos

- La concurrencia de Sharp está limitada a 1 hilo libvips por tarea y 2 tareas simultáneas por defecto; la memoria de caché Sharp está acotada a 64 MB. La memoria de decodificación depende de `MAX_IMAGE_PIXELS` y del tamaño de la imagen (40 M píxeles × 4 canales ≈ 160 MB por imagen en el peor caso).
- **No se han ejecutado benchmarks de CPU/RSS sostenidos ni pruebas de carga** en S05/S06; se recomienda hacerlos en S07/S08 antes de producción.
- La cola acotada evita acumulación ilimitada, pero bajo saturación las cargas pueden recibir `503 OPTIMIZATION_BUSY` (laboratorio) o fallback según corresponda.
- `PreviewStore` es local al proceso; con múltiples réplicas de API los previews no se comparten.
- La validación visual de calidad (SSIM/percepción) está pendiente en S07.

## 7. Evidencia de pruebas

- **Unitarias:** 106/106 (`pnpm test`, 16 archivos): se preservan las 103 previas (incluido `optimization-engine.test.ts` con 15 pruebas: perfiles, EXIF, transparencia, fallback, validación de calidad, concurrencia, rechazo de WebP animado, timeout laboratorio vs. carga normal, cola llena y métricas de ahorro) y se añaden 3 de regresión Prisma (`prisma-errors.test.ts`, S07).
- **Integración S05:** 160 assertions HTTP + R2 real + PostgreSQL 16; regresión S04 206 assertions; bucket final vacío.
- **Integración S06:** 176 assertions (script `test:s06:integration`) con R2 real:
  - Preview producto 1600×1000 → WebP 800×500 calidad 82 + miniatura 400×250; SHA-256 verificado; `persisted=false`.
  - PNG alfa lossless: `original.has_alpha=true`, `optimized.has_alpha=true`, binario WebP con `hasAlpha=true`.
  - Rechazos: PDF `415 UNSUPPORTED_MEDIA_TYPE`, WebP animado `415 ANIMATED_IMAGE_UNSUPPORTED`, parámetros fuera de rango `400 VALIDATION_ERROR`, campo desconocido, múltiples archivos.
  - Sin persistencia: 0 filas nuevas en `stored_files`/`file_variants` y 0 objetos nuevos en R2 durante el flujo completo del laboratorio.
  - Aislamiento: otro usuario del mismo proyecto recibe `404 PREVIEW_NOT_FOUND`; API Key recibe `401 AUTH_REQUIRED`; proyecto distinto `403 PROJECT_ACCESS_DENIED`.
  - `DELETE` idempotente y expiración lógica de preview borrado.
  - Limpieza R2 confirmada (`ELIMINAR`): 7 objetos de la sesión eliminados; bucket final 0; objetos preexistentes intactos.
- **E2E del panel:** 25 verificaciones en Chrome headless (login, dashboard, archivos, búsqueda, detalle, preview, URL firmada, metadatos, subida, eliminación, laboratorio con producto/animado/alfa, proyectos, API Keys, configuración, móvil, logout); 0 errores de consola, 0 excepciones, 0 fallos de red.

## 8. Resultados S07 (validación con fixtures sintéticos)

Evidencia completa: [`S07_QUALITY_PERFORMANCE_REPORT.md`](S07_QUALITY_PERFORMANCE_REPORT.md), notebook `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` y `notebooks/results/s07/`.

- **Matriz:** 5 fotos normales × 24 combinaciones (1280–2400 px × q70–q95) = 120/120 OK; SSIM medio 0.9559, mínimo 0.9024, reducción mediana 78.65 %; Sharp 87–973 ms (mediana 318.5 ms). Datos **sintéticos**: no constituyen aprobación visual definitiva.
- **Perfiles vigentes observados:** producto 1920/q85 → 78.73 %, SSIM 0.9454; bodega 1600/q85 → 63.70 %, SSIM 0.9589; daño 2400/q90 → 57.93 %, SSIM 0.9880; entrega 1920/q90 → 55.44 %, SSIM 0.9790; comprobante 2400/q95 → 11.67 %, SSIM 0.9791.
- **Firma lossless:** píxeles RGBA decodificados idénticos, alfa preservado, 12,090 → 4,338 B. **No ampliación** y **EXIF 6** correctos.
- **QR:** 70/72 lecturas correctas con OpenCV; 2 fallos no monotónicos en producto 1600/q75 y q80; sin OCR; revisión visual humana pendiente (121 filas en `visual_review.csv`).
- **Almacenamiento real:** 10/10 cargas e integridad SHA correctas. `OPTIMIZED_ONLY` ahorra 77.79 % (producto) y 63.70 % (bodega) físico; `KEEP_ORIGINAL` aumenta el físico (daño −42.07 %, entrega −44.56 %, comprobante −88.33 %, firma −35.88 %, catálogo −38.75 %, ficha −55.60 %) pero reduce la descarga principal (57.93 %, 55.44 %, 11.67 %, 64.12 %, 61.25 %, 44.40 %). PDF/ORIGINAL_ONLY 0 %.
- **Procesamiento:** 500 KB–10 MB (3 repeticiones): solicitud mediana 439.6–1,145.0 ms, Sharp 395–958 ms, descarga preview 9.1–29.1 ms; P95 no reportado (n<20).
- **Concurrencia:** 1/2/5/10/15 → 15 concurrentes: 12 éxitos + 3×`503 OPTIMIZATION_BUSY`, 0×429, recuperación OK; RSS pico 161.86 MB, idle 103.72 MB, temporales 0 tras cada escenario.
- **Recomendación preliminar:** mantener todos los perfiles actuales sin cambios hasta revisión humana con fotos reales; alternativas experimentales documentadas en el reporte. **No se modificó ningún perfil productivo.**
- **Estabilidad:** idempotencia concurrente 1×201 + 3×409 en curso → 1 archivo, replay secuencial mismo ID; PreviewStore 13/13 checks; HEIC falso/PDF/corruptos/45 MP rechazados controladamente; reconciliación dry-run sin cambios.
- **Defecto corregido:** fallo intermitente `500 STORAGE_PERSISTENCE_FAILED` en la transacción de metadatos post-subida; añadido logging del error real, `maxWait=5000 ms`/`timeout=10000 ms` y 3 reintentos con backoff para errores Prisma transitorios (`P1001/P1002/P1008/P1017/P2024/P2028/P2034`), con 3 pruebas de regresión.

## 9. Pendientes

- **Revisión humana con fotografías y comprobantes reales autorizados** para aprobación definitiva; validar QR con el lector real de ALTOSA y legibilidad de texto pequeño.
- S08: VPS Linux/HTTPS (`COOKIE_SECURE=true`), proxy inverso, Docker (Alpine/Sharp), benchmarks con muestras ≥20 (P95), fallos R2/TLS reales, revisión multi-réplica de PreviewStore/single-flight.
- S09: integración ALTOSA real, política de compresión previa en navegador (no aplicar a evidencias/documentos sin autorización), alternativa HEIC en dispositivo.
- Procesamiento PDF (qpdf/Ghostscript) solo si se autoriza.
