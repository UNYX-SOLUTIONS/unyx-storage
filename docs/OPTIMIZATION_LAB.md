# Laboratorio de optimización — UNYX Storage

Guía operativa del laboratorio interno (S06) y de su validación S07. El detalle del motor y perfiles está en [`IMAGE_OPTIMIZATION.md`](IMAGE_OPTIMIZATION.md); la evidencia completa de rendimiento/calidad en [`S07_QUALITY_PERFORMANCE_REPORT.md`](S07_QUALITY_PERFORMANCE_REPORT.md).

## Propósito

Permitir que un administrador pruebe perfiles y parámetros reales de Sharp sin persistir archivos en PostgreSQL ni R2, sin consumir cuota y sin crear variantes. El resultado se compara visualmente y se descarta; también es la base del benchmark S07.

## Acceso

- Solo **JWT administrativo** + `X-Project-Id` (S06); nunca API Key (`401 AUTH_REQUIRED`).
- Crear preview: rol de proyecto `MANAGER` u `OWNER` en proyecto `ACTIVE` (rate limit admin).
- Leer/borrar preview: `READER` o superior del mismo proyecto, y **solo el usuario creador** (`404 PREVIEW_NOT_FOUND` en otro caso).
- Un preview de otro proyecto devuelve `404 PREVIEW_NOT_FOUND` aunque el usuario sea miembro del otro proyecto.

## Endpoints

| Método | Ruta | Rol | Uso |
|---|---|---|---|
| `POST` | `/api/v1/optimization/preview` | MANAGER/OWNER activo | Multipart: un `file` JPEG/PNG/WebP + `profile`, `quality` (40–100), `max_dimension` (64–4096), `lossless`, `generate_thumbnail` opcionales. Responde `persisted:false` y métricas reales. |
| `GET` | `/api/v1/optimization/preview/:id/result?kind=optimized\|thumbnail` | READER+ creador | Binario WebP `no-store`, `X-UNYX-SHA256`; `404` si expiró/desalojado o falta miniatura. |
| `DELETE` | `/api/v1/optimization/preview/:id` | READER+ creador | Idempotente: `{ removed: true\|false }`. |

- El laboratorio comparte el semáforo/cola (`MAX_PROCESSING_CONCURRENCY=2`, `MAX_PROCESSING_QUEUE=10`), timeout de 30 s, límite de 40 MP, rechazo de animados/PDF/HEIC, limpieza de temporales y validación de transparencia del motor S05.
- `optimized.has_alpha` es el valor real de la salida Sharp (corregido en S06).
- Errores propios: `FILE_REQUIRED`, `UNKNOWN_FORM_FIELD`, `DUPLICATE_FORM_FIELD`, `INVALID_PROFILE`, `INVALID_MULTIPART`, `IMAGE_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `ANIMATED_IMAGE_UNSUPPORTED` (415), `INVALID_IMAGE` (422), `OPTIMIZATION_FAILED` (422), `OPTIMIZATION_BUSY` (503), `PREVIEW_CAPACITY_EXCEEDED` (503), `OPTIMIZATION_TIMEOUT` (504). `PROJECT_ID_REQUIRED`/`INSUFFICIENT_PROJECT_ROLE`/`PROJECT_ACCESS_DENIED` según guard.

## PreviewStore

- Implementación en memoria del proceso API (`apps/api/src/modules/optimization/preview-store.ts`).
- Límites por defecto: **TTL 10 min**, **20 entradas**, **128 MB** de buffers combinados (optimizado + miniatura); desde S08 son configurables con `PREVIEW_STORE_TTL_SECONDS`, `PREVIEW_STORE_MAX_ENTRIES`, `PREVIEW_STORE_MAX_TOTAL_BYTES` (validados en `env.ts`). Desaloja las entradas más antiguas al superar cupo; rechaza un registro individual mayor al cupo total (`PREVIEW_CAPACITY_EXCEEDED`).
- Ligado a `userId` + `projectId`; limpieza perezosa de expirados al crear/leer/borrar.
- Sin disco, PostgreSQL, R2 ni auditoría de archivos. Al reiniciar la API el almacén se vacía (verificado en S07).
- Limitaciones: es por proceso (no se comparte entre réplicas); no hay purga en segundo plano sin actividad; una cancelación de cliente puede dejar un preview huérfano hasta TTL/desalojo; ambos casos están acotados. No se introdujo Redis ni almacenamiento distribuido en S07.

## Interfaz del panel (`/lab`)

- Carga de imagen, selección de perfil base WebP (carga valores por defecto), overrides de calidad/dimensión/lossless/miniatura, comparación original local vs optimizado descargado vía BFF, miniatura, métricas (tamaños, ahorro, dimensiones, tiempo, SHA-256, alfa) y descarga del preview.
- El botón "Descartar preview" y el desmontaje de la vista llaman `DELETE`; los blobs se revocan en el cliente.
- Restricciones por rol/estado del proyecto y avisos de "no persistido en R2".

## Hallazgos S07 relevantes para el laboratorio

- **Matriz real:** 120 combinaciones (5 fotos sintéticas × 24) sin fallos; SSIM medio 0.9559, reducción mediana 78.65 %, Sharp mediano 318.5 ms.
- **QR:** 70/72 legibles; fallos no monotónicos en producto 1600/q75 y q80 → validar con lector real; el detector OpenCV no reemplaza inspección humana.
- **Concurrencia:** niveles 1/2/5/10/15; al 15 se saturó la cola (3×`503 OPTIMIZATION_BUSY`), 0×`429`, recuperación correcta; pico RSS 161.86 MB y retorno idle 103.72 MB; temporales limpios (0).
- **Cancelación:** cliente cortó lectura a los 156 ms; temporal limpiado ~154 ms después; API recuperada; el handler puede continuar procesando (no se asume cancelación nativa por cierre HTTP).
- **Timeout:** configurado 30 s y cubierto por prueba unitaria; no se forzó un timeout real de 30 s.
- **Estabilidad:** corruptos 422, 45 MP 413, HEIC/PDF 415, temporales 0, reconciliación dry-run sin cambios.
- **Laboratorio vs producción:** el laboratorio no aplica retención ni política; en producción `KEEP_ORIGINAL` conserva el original y aumenta el almacenamiento físico, mientras `OPTIMIZED_ONLY` lo descarta (ahorro físico real). El laboratorio nunca debe usarse para persistir archivos de producción.

## Verificación

- `test:s06:integration` cubre preview producto/alfa/animado/PDF/errores/aislamiento/borrado y no persistencia (R2/BD), con limpieza confirmada.
- S07 añade `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` (matriz, benchmark, concurrencia, recursos, auditoría black-box de PreviewStore, reinicio) y el arnés interno sanitizado `preview_store_internal_audit.json`.
- Evidencia final S07: PreviewStore 13/13 checks aprobados; bucket final 0; temporales vacíos.
