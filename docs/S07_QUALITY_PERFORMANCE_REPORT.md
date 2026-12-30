# S07 — Validación de calidad, compresión y rendimiento para ALTOSA

**Fecha:** 2026-12-29  
**Estado:** S07 funcionalmente aprobada con evidencia reproducible. **Recomendación de perfiles preliminar** sujeta a revisión humana con fotografías reales autorizadas. Los perfiles productivos **no fueron modificados**.

Artefactos de la corrida final (`run_id = s07-20261229-151422-a82482`):

- Notebook ejecutado: [`notebooks/UNYX_Storage_Quality_Benchmark.ipynb`](../notebooks/UNYX_Storage_Quality_Benchmark.ipynb)
- Resultados sanitizados: [`notebooks/results/s07/`](../notebooks/results/s07/) (`summary.json`, CSV, gráficos)
- Librería de soporte: [`notebooks/s07_benchmark_lib.py`](../notebooks/s07_benchmark_lib.py)
- Dataset local (no versionado): [`notebooks/datasets/`](../notebooks/datasets/README.md)
- Comparaciones visuales y entradas de benchmark (locales, ignoradas por Git): `notebooks/results/s07/visuals/`, `notebooks/results/s07/benchmark_inputs/`

---

## 1. Resumen ejecutivo

- **API real utilizada:** Fastify 5 + PostgreSQL 16.16 + Cloudflare R2 (`unyx-storage-dev`) + Sharp 0.35.6. Ninguna transformación de optimización fue producida con Pillow; las únicas herramientas Python fueron generación de fixtures sintéticos, inspección/cálculo de métricas, QR y visualizaciones.
- **Matriz ejecutada:** 5 fotografías normales × 24 combinaciones (resoluciones 1280/1600/1920/2400 px × calidad WebP 70/75/80/85/90/95) = **120/120 combinaciones OK**, sin errores de API ni rate limiting.
- **Calidad observada (fixtures sintéticos):** SSIM medio **0.9559**, SSIM mínimo **0.9024**, reducción mediana **78.65 %**, rango de reducción **2.24 %–97.29 %**, tiempo Sharp de matriz **87–973 ms** (mediana 318.5 ms).
- **Etiquetas/QR:** 3 imágenes con QR, **72 combinaciones**, **70 lecturas correctas**; 2 fallos no monotónicos en producto a 1600 px/q75 y q80; todos los originales legibles. Sin OCR: la revisión visual de texto/etiquetas queda pendiente (121 filas en `visual_review.csv`, 0 calificaciones automáticas).
- **Firma lossless:** píxeles decodificados RGBA **idénticos** (`max_abs_channel_diff=0`), alfa preservado, 12,090 B → 4,338 B (−64.12 %).
- **Orientación EXIF:** imagen EXIF 6 normalizada correctamente (1200×1600 mostrado → 900×1200); imagen 900×700 no se amplía.
- **Almacenamiento real:** **10/10 cargas OK**, políticas de retención cumplidas 10/10, integridad SHA-256 local/API/descargas verificada. En `OPTIMIZED_ONLY` el ahorro físico fue 77.79 % (producto) y 63.70 % (bodega). En `KEEP_ORIGINAL` el almacenamiento físico **aumenta** (se conserva original + optimizado) pero la descarga principal se reduce 11.67 %–64.12 % según categoría. PDF `ORIGINAL_ONLY` sin transformación (0 %).
- **Procesamiento:** 500 KB → 10 MB con 3 repeticiones: mediana de solicitud 439.6–1,145.0 ms; mediana Sharp 395–958 ms; descarga de preview 9.1–29.1 ms. P95 omitido por muestra < 20.
- **Concurrencia:** niveles 1, 2, 5, 10 y 15 con imagen de 5 MB; 15 concurrentes: **12 éxitos y 3 rechazos `503 OPTIMIZATION_BUSY`**; 0 `429`; recuperación correcta tras cada nivel; pico RSS API **161.86 MB**, retorno idle **103.72 MB**.
- **PreviewStore:** **13/13 checks aprobados** (20 entradas con desalojo, 128 MB/TTL 10 min internos, aislamiento usuario/proyecto, borrado idempotente, sin R2, sin persistencia tras reinicio, temporales limpios).
- **Estabilidad:** corruptos 422, píxeles excesivos 413, HEIC/PDF 415 controlados, cancelación de cliente con limpieza y recuperación, cola ocupada 503, idempotencia concurrente correcta (1 archivo único), reconciliación dry-run sin cambios.
- **Defecto corregido:** fallo intermitente `500 STORAGE_PERSISTENCE_FAILED` observado una vez al persistir metadatos tras subir la firma; se añadió logging del error real, timeout de transacción más amplio y reintentos acotados para errores Prisma transitorios, con 3 pruebas de regresión. La corrida final completó 10/10 cargas; S05 (160 assertions) y S06 (176 assertions) volvieron a aprobar.
- **Recomendación:** **mantener los perfiles productivos actuales** de forma preliminar hasta revisión humana con fotografías reales autorizadas. Se documentan alternativas experimentales con mayor reducción, no adoptadas por el sesgo sintético y riesgos de legibilidad perceptual. **No se aplicó ningún cambio de perfil.**

---

## 2. Metodología y entorno

- **Host:** Windows 11 (`Windows-11-10.0.26100-SP0`), 12 CPU lógicos, 15.63 GB RAM, Node v26.15.1, Python 3.14.11, pnpm 12.30.1. Resultados **no extrapolables** directamente al VPS Linux de S08.
- **PostgreSQL:** instancia temporal 16.16 en `%TEMP%` (puerto 5433), 4 migraciones Prisma aplicadas, eliminada al finalizar. No se usó Docker (ausente en el host).
- **R2:** bucket privado `unyx-storage-dev`; inventario inicial 0 objetos; bucket final 0 tras limpieza confirmada.
- **Autenticación:** JWT administrativo + `X-Project-Id` para laboratorio/gestión; API Key con scopes mínimos (`files:upload`, `files:read`, `files:list`, `files:signed-url`, `storage:stats`) para almacenamiento real. Sin credenciales de producción.
- **Notebook:** 18 secciones + auditorías (43 celdas: 21 código, 22 markdown), flags por variable de entorno para ejecución selectiva; ejecutado con `nbclient`/`ipykernel`. Sin errores de celda ni salidas de excepción. `summary.json`, CSV y gráficos se regeneran desde cero en cada ejecución.
- **Métricas de calidad:** SSIM y PSNR con `scikit-image` sobre RGB uint8 (`data_range=255`, `channel_axis=2`). Orientación normalizada con `ImageOps.exif_transpose`. Cuando hubo redimensionamiento, la referencia es el original reducido con **Lanczos** a las dimensiones optimizadas (`original_resized_lanczos_to_optimized_dims`), lo que mezcla efecto del remuestreo y del códec; cuando no hubo redimensionamiento se compara contra píxeles originales exactos. Limitación documentada: SSIM/PSNR no son criterio único de aprobación.
- **QR:** `opencv-python-headless` 5.1.0.95 `QRCodeDetector` sobre imagen normalizada; sin OCR. Detección sensible a reescalado/compresión (no monotónica).
- **Visuales:** comparaciones lado a lado (original vs optimizado real descargado del laboratorio) y recortes **1:1 píxel nativo** para región/centro. 122 JPG de comparación completa y 11 hojas PNG de recortes; tabla `visual_review.csv` con 121 filas y calificación manual en blanco (`PENDING_HUMAN_REVIEW`).
- **Privacidad:** escaneo de secretos en notebook y resultados: **0 coincidencias** de API Keys, tokens Bearer, contraseñas, URLs firmadas (`X-Amz-`, `Signature=`, host R2) o `secret` en artefactos.

---

## 3. Dataset utilizado

Inventario (`dataset_inventory.csv`): **18 archivos**, **13 imágenes válidas** (9,484,240 B), 2 PDF ficticios, 3 archivos inválidos sintéticos.

| Origen | Archivos | Nota |
|---|---:|---|
| `synthetic_photo` | 7 | Productos, bodega, daños, entregas, comprobante, orientación EXIF |
| `synthetic_document_image` | 4 | Recibo ficticio, ficha técnica, catálogo, documento general |
| `synthetic_signature` | 2 | PNG RGBA con transparencia |
| `fictitious_document` | 2 | PDF mínimos con leyenda "DOCUMENTO FICTICIO S07" |
| `synthetic_invalid` | 3 | JPEG corrupto, cabecera HEIC falsa, JPEG 45 MP sobre límite |

- **Solo fixtures sintéticos:** no hubo fotografías reales ni datos de clientes/ALTOSA real. La aprobación definitiva de calidad visual requiere incorporar fotografías representativas autorizadas (`notebooks/datasets/altosa/`) y revisar `visual_review.csv`.
- Fixtures reproducibles vía `s07_benchmark_lib.ensure_dataset`; manifiesto en `notebooks/datasets/altosa/dataset_manifest.json` (ignorado por Git salvo READMEs). El dataset local no se elimina en la limpieza.

---

## 4. Resultados de compresión y calidad (matriz)

**Configuración:** 5 imágenes normales (producto 3200×2400, bodega 2000×1500, daño 3000×2000, entrega 2400×1800, comprobante 1600×2400) × 24 combinaciones = 120 filas `status=OK`.

- Rango de reducción: **2.24 %–97.29 %**; mediana **78.65 %**.
- SSIM: medio **0.9559**, mínimo **0.9024**, máximo **0.9930**.
- Tiempo Sharp (`processing_time_ms`): mín **87 ms**, mediana **318.5 ms**, máx **973 ms**.
- `sha_match=true` en todas las filas; `persisted=false` en todos los previews; temporales vacíos al finalizar.

### Perfil vigente vs métricas observadas (combinación exacta del perfil)

| Categoría (imagen) | Perfil vigente | Dim. optimizadas | Reducción | SSIM | PSNR (dB) | Sharp (ms) | Política |
|---|---|---:|---:|---:|---:|---:|---|
| `product_image` (producto) | 1920 px / q85 | 1920×1440 | 78.73 % | 0.9454 | 33.95 | 319 | `OPTIMIZED_ONLY` |
| `warehouse_evidence` (bodega) | 1600 px / q85 | 1600×1200 | 63.70 % | 0.9589 | 36.39 | 408 | `OPTIMIZED_ONLY` |
| `damage_evidence` (daños) | 2400 px / q90 | 2400×1600 | 57.93 % | 0.9880 | 42.04 | 299 | `KEEP_ORIGINAL` |
| `delivery_photo` (entrega) | 1920 px / q90 | 1920×1440 | 55.44 % | 0.9790 | 38.36 | 351 | `KEEP_ORIGINAL` |
| `payment_receipt` (recibo) | 2400 px / q95 | 1600×2400 | 11.67 % | 0.9791 | 45.22 | 481 | `KEEP_ORIGINAL` |

- El comprobante sintético (fondo blanco, texto pequeño, ruido de papel) apenas se reduce a q95/2400; a 1280/q90 reduciría 90.84 % con SSIM 0.9647, pero **no se recomienda** sin revisar legibilidad de texto con comprobantes reales.
- **Firma lossless:** 12,090 B → 4,338 B (−64.12 %), `lossless=true`, `quality=null`, alfa original/salida `true/true`, píxeles decodificados RGBA idénticos (`max_abs_channel_diff=0`, `differing_pixel_percent=0.0`, `alpha_exact_equal=true`).
- **No ampliación:** 900×700 → 900×700 con `max_dimension=1280`.
- **EXIF:** `delivery_orientacion_1600x1200.jpg` (orientación 6) reportó original 1200×1600 y optimizado 900×1200.
- **Calidad de salida:** sin ampliación, desviación de aspecto ≤ 0.04 % en la muestra; transparencia preservada; SHA/header `X-UNYX-SHA256` verificados en el individual.

### Gráficos generados

`size_vs_quality.png`, `ssim_vs_reduction.png`, `time_vs_resolution.png`, `performance_vs_concurrency.png`, `memory_vs_concurrency.png`, `savings_by_category.png`.

---

## 5. Etiquetas, texto y QR

- Imágenes con QR: producto, bodega, comprobante. Originales legibles 3/3.
- Combinaciones optimizadas evaluadas: **72**; exitosas **70**; fallidas **2**:
  - `products/product_silla_3200x2400` a **1600 px / q75** y **1600 px / q80** (QR no decodificado). A 1280 px el QR fue legible en todas las calidades y a 1920/2400 también, evidenciando comportamiento **no monotónico** del detector frente a reescalado/compresión. Conclusión: validar QR con el lector real de ALTOSA y no asumir monotonía.
- **Sin OCR:** la legibilidad de SKU, números de serie, texto pequeño y comprobantes se evaluó mediante crops 1:1 y queda pendiente en `visual_review.csv` (121 filas, `rating=""`, `reviewer=""`, `status="PENDING_HUMAN_REVIEW"`). Regiones incluidas: etiqueta, QR, texto, textura, bordes, zona oscura, rayones, fisuras y transparencia.

---

## 6. Benchmark de procesamiento (laboratorio sin persistencia)

Entrada sintética calibrada por tamaño; perfil `product_image` 1920 px / q85; calentamiento previo; 3 repeticiones por tamaño; `fetch_thumbnail=false`; P95 **no reportado** (n=3 < 20; se indica `p95_note`).

| Tamaño | Bytes reales | Dim. | Solicitud mediana | Sharp mediana | Descarga preview mediana | E2E cliente mediana |
|---|---:|---|---:|---:|---:|---:|
| 500 KB | 522,754 | 1600×1200 | 439.6 ms | 395.0 ms | 9.1 ms | 448.7 ms |
| 1 MB | 998,235 | 2000×1400 | 684.7 ms | 647.0 ms | 29.1 ms | 713.8 ms |
| 3 MB | 2,949,194 | 3000×2000 | 855.5 ms | 734.0 ms | 11.6 ms | 867.0 ms |
| 5 MB | 5,432,278 | 3600×2400 | 956.6 ms | 888.0 ms | 14.5 ms | 973.1 ms |
| 10 MB | 10,468,991 | 4000×3000 | 1,145.0 ms | 958.0 ms | 24.0 ms | 1,169.0 ms |

- `request_total_ms` incluye subida multipart + procesamiento + respuesta; `server_processing_ms` lo reporta Sharp; `overhead_estimate = request - server_processing` es una estimación (no una medición separada del tiempo de recepción).
- Reducción mediana del benchmark: 19.6 % (500 KB, imagen ruidosa) a 97.68 % (10 MB); el contenido sintético de alta frecuencia no representa fotografías reales.

---

## 7. Benchmark de almacenamiento real (`unyx-storage-dev`)

Proyecto ficticio `ALTOSA-DEV-S07`, API Key con scopes mínimos, 10 cargas reales; 69 mediciones de transferencia (2–3 repeticiones en representativos; 1 en el resto). Todas las políticas coincidieron con `/api/v1/info` y la integridad SHA-256 fue correcta en cargas y descargas.

| Etiqueta | Categoría | Política | Orig. (B) | Principal (B) | Físico (B) | Ahorro físico | Ahorro descarga | Sharp (ms) | Subida total (ms) | Descarga principal mediana (ms) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| product_current | product_image | OPTIMIZED_ONLY | 2,943,335 | 626,056 | 653,790 | **77.79 %** | **78.73 %** | 797 | 4,651.5 | 439.3 |
| product_original_only | general_document | ORIGINAL_ONLY | 2,943,335 | 2,943,335 | 2,943,335 | 0 % | 0 % | — | 13,465.8 | 1,240.9 |
| warehouse | warehouse_evidence | OPTIMIZED_ONLY | 1,013,547 | 367,966 | 367,966 | **63.70 %** | **63.70 %** | 745 | 2,351.1 | 720.2 |
| damage | damage_evidence | KEEP_ORIGINAL | 1,179,738 | 496,274 | 1,676,012 | **−42.07 %** | **57.93 %** | 1,049 | 5,638.2 | 454.4 |
| delivery | delivery_photo | KEEP_ORIGINAL | 1,167,315 | 520,120 | 1,687,435 | **−44.56 %** | **55.44 %** | 654 | 4,991.1 | 811.8 |
| receipt | payment_receipt | KEEP_ORIGINAL | 690,633 | 610,054 | 1,300,687 | **−88.33 %** | **11.67 %** | 939 | 7,662.5 | 489.8 |
| signature | delivery_signature | KEEP_ORIGINAL | 12,090 | 4,338 | 16,428 | **−35.88 %** | **64.12 %** | 63 | 2,366.2 | 301.2 |
| invoice_pdf | invoice | ORIGINAL_ONLY | 976 | 976 | 976 | 0 % | 0 % | — | 1,126.1 | 307.6 |
| catalog | catalog | KEEP_ORIGINAL | 204,038 | 79,058 | 283,096 | **−38.75 %** | **61.25 %** | 206 | 3,251.9 | 764.4 |
| technical_sheet | technical_sheet | KEEP_ORIGINAL | 233,506 | 129,826 | 363,332 | **−55.60 %** | **44.40 %** | 286 | 2,857.0 | 747.2 |

- **Hallazgo clave:** en `KEEP_ORIGINAL` el **almacenamiento físico aumenta** porque se conserva el original íntegro además del optimizado; el beneficio es de **descarga/visualización** (y conservación documental). En `OPTIMIZED_ONLY` el original se descarta y el ahorro físico es real (77.79 % / 63.70 %).
- `product_original_only` vs `product_current` (mismo archivo): la optimización backend no reduce los bytes enviados por el cliente; solo reduce el objeto almacenado y las descargas. La subida mostró 13.5 s vs 4.65 s (una sola repetición, alta variabilidad de red R2; no concluir causalidad).
- Descargas (medianas globales): principal **510.5 ms** (n=20), original retenido **608.9 ms** (n=16), miniatura **304.1 ms** (n=3), generación de URL firmada **41.4 ms** (n=15), descarga vía URL firmada **757.9 ms** (n=15). La red R2 añade cientos de ms y domina frente al tiempo Sharp en archivos pequeños.
- Miniaturas: solo `product_current` generó `THUMBNAIL` (27,734 B); firma, evidencias y documentos no generan miniatura por perfil. Integridad de originales retenidos/ORIGINAL_ONLY y principales verificada por SHA-256; todas las variantes descargadas coincidieron.
- La URL firmada nunca se guardó en resultados; solo tiempos, estado, bytes y SHA.

---

## 8. Concurrencia

Imagen de 5 MB (`bench_5MB.jpg`) procesada a 1920 px/q85 con `generate_thumbnail=false`; ráfaga sincronizada mediante barrera; cada nivel verificado con `health`/`ready` y una operación secuencial de recuperación.

| Nivel | Éxitos | Rechazos | `429` | `503 OPTIMIZATION_BUSY` | Latencia mediana | Latencia máx. | Sharp mediana | RSS pico | Recuperación |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 1 | 0 | 0 | 0 | 690.6 ms | 690.6 ms | 623 ms | 126.0 MB | OK |
| 2 | 2 | 0 | 0 | 0 | 767.9 ms | 1,510 ms | 645.5 ms | 144.3 MB | OK |
| 5 | 5 | 0 | 0 | 0 | 3,008.8 ms | 3,833 ms | 669 ms | 151.2 MB | OK |
| 10 | 10 | 0 | 0 | 0 | 2,158.4 ms | 3,639 ms | 1,833.5 ms | 158.4 MB | OK |
| 15 | 12 | 3 | 0 | **3** | 2,412.8 ms | 4,573 ms | 2,172 ms | 161.9 MB | OK |

- La cola acotada (`MAX_PROCESSING_CONCURRENCY=2`, `MAX_PROCESSING_QUEUE=10`) rechazó 3 solicitudes con `503 OPTIMIZATION_BUSY` al nivel 15; el servicio se recuperó y no hubo `429` (rate limit admin 300/min no alcanzado).
- En una corrida exploratoria previa con las mismas condiciones el nivel 15 también rechazó (2×503); la saturación exacta depende del entramado de tiempos de subida/procesamiento. La ruta de cola llena está cubierta por prueba unitaria (`OPTIMIZATION_QUEUE_FULL`).
- No se realizaron pruebas ilimitadas; se respetó el umbral de seguridad de RSS (1024 MB) y recuperación.

---

## 9. Consumo de recursos (proceso API real)

Muestreo con `psutil` del proceso Node que escucha el puerto 4000 (no el kernel del notebook); intervalos 0.2–0.35 s. **Heap/external de V8 no están expuestos** por la API y no se fabricaron valores. CPU es porcentaje de proceso (puede superar 100 % al usar varios hilos/cores).

| Escenario | RSS inicial | RSS pico | RSS posterior | Δ pico | Working set pico | CPU pico muestreada | Temp. pico |
|---|---:|---:|---:|---:|---:|---:|---|
| Línea base idle | 103.72 MB | 103.72 MB | 103.72 MB | 0 | 103.72 MB | 0 % | 0 archivos |
| Matriz 120 combinaciones | 126.72 MB | 147.78 MB | 112.82 MB | +21.06 MB | 147.78 MB | 112.4 % | 1 archivo / 2.94 MB |
| Benchmark procesamiento | 112.82 MB | 132.85 MB | 108.97 MB | +20.03 MB | 132.85 MB | 126.2 % | 1 archivo / 10.47 MB |
| Concurrencia 1 | 109.85 MB | 126.03 MB | 110.46 MB | +16.18 MB | 126.03 MB | 83.1 % | 1 / 5.43 MB |
| Concurrencia 2 | 110.46 MB | 144.32 MB | 114.21 MB | +33.86 MB | 144.32 MB | 175.1 % | 2 / 10.86 MB |
| Concurrencia 5 | 114.21 MB | 151.21 MB | 117.76 MB | +37.00 MB | 151.21 MB | 243.3 % | 3 / 16.30 MB |
| Concurrencia 10 | 117.76 MB | 158.37 MB | 108.96 MB | +40.61 MB | 158.37 MB | 252.9 % | 10 / 54.32 MB |
| Concurrencia 15 | 108.96 MB | 161.86 MB | 103.72 MB | +52.90 MB | 161.86 MB | 233.5 % | 15 / 79.84 MB |
| Idle posterior | 103.72 MB | 103.72 MB | 103.72 MB | 0 | 103.72 MB | 0 % | 0 archivos |

- La memoria RSS vuelve al nivel inicial tras las solicitudes; no se observó crecimiento sostenido en la ventana de prueba. El directorio temporal quedó vacío tras cada escenario y al final (`temp_dir_state.files=0`).
- El pico de temporales (15 archivos/79.8 MB) corresponde a 15 solicitudes concurrentes de 5 MB en vuelo; está acotado por rate/cola y se limpia en `finally`.

---

## 10. Auditoría de PreviewStore

Evidencia: `preview_store_audit.csv`, `preview_store_internal_audit.json`, `summary.json`. **13/13 checks aprobados.**

- **Límite de 20 entradas:** 21 previews creados vía API real; el primero fue desalojado (`404 PREVIEW_NOT_FOUND`) y el último siguió disponible; el arnés interno confirmó entradas=20.
- **Límite de 128 MB:** verificado en el arnés interno (desaloja el más antiguo al superar cupo y rechaza un registro individual > cupo); black-box no puede enviar >128 MB con los límites actuales de píxeles.
- **TTL 10 min / expiración:** constantes por defecto y comportamiento de expiración/limpieza verificados en el arnés interno con TTL inyectado (visible antes del límite, eliminado al alcanzarlo, `entries=0` tras limpieza); en la API el TTL usa `Date.now()` y limpieza perezosa en accesos.
- **Aislamiento por usuario:** usuario `READER` del mismo proyecto pero no creador recibe `404 PREVIEW_NOT_FOUND`; el creador sí accede.
- **Aislamiento por proyecto:** petición del mismo admin con `X-Project-Id` de otro proyecto propio recibe `404 PREVIEW_NOT_FOUND`.
- **Eliminación idempotente:** primer `DELETE` → `removed=true`; segundo → `removed=false`; lectura posterior → `404`.
- **Limpieza ante errores/eliminación:** temporales vacíos; los previews de prueba fueron liberados.
- **Ausencia de persistencia en R2:** 17 objetos del prefijo del proyecto antes y después de crear 21 previews (sin cambios); `persisted=false`; sin filas nuevas de archivos/variantes por el laboratorio.
- **Reinicio del backend:** se creó un preview, se reinició la API (PID anterior → nuevo PID; comando de reinicio local), el preview devolvió `404 PREVIEW_NOT_FOUND`; un nuevo preview tras el reinicio funcionó; el inventario en memoria se perdió como se esperaba.
- **Crecimiento indefinido:** acotado por 20 entradas y 128 MB; limpieza perezosa de expirados; sin almacenamiento distribuido ni Redis. Limitación: es por proceso (múltiples réplicas no comparten previews; TTL no se purga en segundo plano si no hay actividad). Una cancelación de cliente puede dejar un preview en memoria hasta TTL/desalojo (acotado).

---

## 11. Estabilidad, HEIC e idempotencia concurrente

Resultados en `stability_tests.csv`, `heic_evaluation.csv`, `idempotency_concurrent.csv`.

| Prueba | Resultado | Evidencia |
|---|---|---|
| Imagen corrupta | **OK** | `422 INVALID_IMAGE`; temporales 0 |
| Píxeles excesivos (9000×5000 = 45 MP) | **OK** | `413 IMAGE_TOO_LARGE`; sin crash |
| HEIC/HEIF falso | **OK** | Laboratorio `415 UNSUPPORTED_MEDIA_TYPE`; upload API `415 UNSUPPORTED_MEDIA_TYPE`; rechazo controlado |
| PDF en laboratorio | **OK** | `415 UNSUPPORTED_MEDIA_TYPE` |
| Cancelación de cliente | **OK** | Cliente cortó lectura a los 156 ms; se observó 1 temporal y se limpió ~154 ms después; API recuperada y siguiente preview OK. El procesamiento en curso no se asume cancelado por el socket; un preview huérfano expira/desaloja acotado |
| Timeout Sharp | **Config + unit test** | `optimization_timeout_seconds=30`; prueba unitaria `OPTIMIZATION_TIMEOUT`; no se forzó timeout real de 30 s |
| Cola/saturación | **OK** | Nivel 15: 3×`503 OPTIMIZATION_BUSY`; recuperación total; 0×429; prueba unitaria `OPTIMIZATION_QUEUE_FULL` |
| Fallo R2 | **Evidencia referenciada** | No se inyectó fallo en vivo sobre el bucket de desarrollo; cubierto por `test:s05:integration` (proveedor fallido → `502 STORAGE_UPLOAD_FAILED`, registro `FAILED`, sin huérfanos) y `test:s04:integration` |
| Integridad y políticas | **OK** | 10/10 cargas: SHA original local vs API, principales/originales descargados, políticas `OPTIMIZED_ONLY`/`KEEP_ORIGINAL`/`ORIGINAL_ONLY` correctas |
| Temporales | **OK** | 0 archivos tras estabilidad y al final |
| Idempotencia concurrente | **OK** | 4 solicitudes simultáneas misma `Idempotency-Key`: 1×201 + 3×`409 IDEMPOTENCY_IN_PROGRESS`; 1 solo archivo (`5acaa4...`), listado con 1 coincidencia; reintento secuencial: 201 mismo ID + `Idempotency-Replayed: true` |
| Reconciliación variantes | **OK** | `storage:reconcile --dry-run`: examinó 1 registro histórico FAILED, 0 marcados, 0 huérfanos, 0 errores, sin cambios (`dryRun=true`) |

### HEIC/HEIF

- No hubo fotografías HEIC reales autorizadas; se usó una cabecera `ftyp heic` sintética para comprobar detección/rechazo controlado (inventario, laboratorio y upload → 415). No se decodificó ni convirtió HEIC.
- **Alternativa operativa iPhone:** configurar cámara en "Más compatible" (JPEG) o convertir a JPEG antes de enviar. No se instala infraestructura HEIC en S07.

---

## 12. Defectos corregidos y endurecimiento

1. **Fallo intermitente de persistencia post-subida (`500 STORAGE_PERSISTENCE_FAILED`)**:
   - **Observado:** una vez al subir la firma PNG en una corrida previa de S07; el flujo compensó/eliminó objetos R2 y marcó el registro `FAILED`. Repeticiones posteriores de la misma carga funcionaron.
   - **Causa:** no registrada originalmente porque el `catch` de la transacción Prisma silenciaba el error (solo se auditaba un motivo genérico). No se pudo reproducir de forma determinista; compatible con error transitorio de transacción/conexión Prisma.
   - **Corrección:** en `apps/api/src/modules/files/files.service.ts` se añadió logger de la API (`app.log`) y se registra el error real (código/nombre/mensaje) sin secretos; la transacción de persistencia usa `maxWait=5000 ms`, `timeout=10000 ms` y hasta 3 intentos con backoff (150/300 ms) solo para códigos Prisma transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`) o mensajes equivalentes; el intento final fallido mantiene limpieza R2, estado `FAILED`, auditoría y `500 STORAGE_PERSISTENCE_FAILED`.
   - **Regresión:** nuevo helper `isRetryablePrismaTransactionError` y 3 pruebas unitarias (`prisma-errors.test.ts`); total **106/106** pruebas unitarias. Corrida final S07: **10/10** subidas; S06 (176 assertions) y S05 (160 assertions) re-aprobadas; bucket final 0.
2. **Corrección de la auditoría black-box de PreviewStore en el notebook:** el chequeo de aislamiento por usuario invocaba un helper inexistente del módulo; corregido a `client.add_member`; check ahora aprobado (sin cambio de código de producto).
3. **Recomendaciones conservadoras:** el primer borrador proponía reducciones agresivas para categorías sensibles basadas solo en fixtures sintéticos; se ajustó para **mantener los perfiles vigentes** de forma preliminar, documentar alternativas experimentales y exigir revisión humana. No se modificó ningún perfil productivo.
4. **Sin defectos críticos abiertos** tras la corrida final; persisten limitaciones y pendientes de S08 documentados abajo.

---

## 13. Compresión previa desde el cliente (análisis, no implementado)

- La optimización Sharp ocurre en el backend después de recibir el archivo: **no reduce los bytes subidos inicialmente** desde el teléfono al VPS. En el benchmark, el mismo producto (2,943,335 B) se envió completo tanto para `product_image` como para `ORIGINAL_ONLY`; el ahorro backend (78.73 % en descarga principal / 77.79 % físico) aplica después.
- **Compresión en navegador** (canvas/WebP/JPEG) podría reducir tiempo de subida en conexiones móviles lentas, pero introduce riesgos: pérdida irreversible antes de conservar evidencia, doble compresión, diferencias entre navegadores, gestión de orientación/color y dificultad para mantener el original recibido.
- **Política recomendada:** no aplicar compresión previa a comprobantes, firmas, evidencias sensibles ni documentos sin autorización expresa. Si se evalúa en S09, debe ser explícita por categoría, conservar original cuando la política lo exija y mantener Sharp como optimización definitiva y trazable. Implementación y medición real en navegador/móvil quedan para S09.

---

## 14. Recomendaciones de perfiles (preliminares)

**Los perfiles productivos actuales se mantienen sin cambios. La siguiente es una recomendación preliminar** porque el dataset es 100 % sintético; la aprobación definitiva requiere fotografías reales autorizadas y revisión humana de `visual_review.csv`.

| Categoría | Perfil vigente recomendado | Alternativa experimental observada | Decisión preliminar y justificación |
|---|---|---|---|
| `product_image` | 1920 px / WebP q85 / `OPTIMIZED_ONLY` / miniatura 400 px | 1280 px/q80: SSIM 0.9284, reducción 92.04 % (+13.31 p.p.) | **Mantener**. El vigente pasa QR y SSIM 0.945; el QR falló en 1600/q75–q80 (no monotónico) y bajar resolución/SSIM en un perfil que descarta el original requiere fotos reales. |
| `warehouse_evidence` | 1600 px / q85 / `OPTIMIZED_ONLY` | 1280 px/q70: SSIM 0.9283, reducción 84.97 % (+21.27 p.p.) | **Mantener**. Descarta el original; etiquetas SKU/ubicación pequeñas exigen revisión real antes de reducir resolución. |
| `damage_evidence` | 2400 px / q90 / `KEEP_ORIGINAL` | 1280 px/q70: SSIM 0.9692, reducción 92.46 % (+34.53 p.p.) | **Mantener**. Evidencia sensible: rayones/fisuras pueden perderse con reescalado; el original se conserva, pero la visualización/descarga principal no debe degradarse sin revisión. |
| `delivery_photo` | 1920 px / q90 / `KEEP_ORIGINAL` | 1280 px/q70: SSIM 0.9467, reducción 89.47 % (+34.03 p.p.) | **Mantener**. Evidencia de entrega; validar con fotos reales. |
| `payment_receipt` | 2400 px / q95 / `KEEP_ORIGINAL` | 1280 px/q90: SSIM 0.9647, reducción 90.84 % (+79.17 p.p.) | **Mantener**. Texto pequeño/QR y valor documental; el ahorro de descarga actual es solo 11.67 % y la alternativa exige revisión con comprobantes reales. |
| `delivery_signature` | Lossless WebP, sin redimensionar, `KEEP_ORIGINAL` | — | **Mantener**. Píxeles decodificados idénticos y alfa preservado. |
| `invoice`, `credit_document`, PDF en `technical_sheet`/`catalog` | `ORIGINAL_ONLY` (PDF no se procesa) | — | **Mantener**. Integridad SHA verificada; sin procesamiento PDF en S07. |
| `technical_sheet`, `catalog` (imagen) | Perfiles vigentes (`KEEP_ORIGINAL`) | Sin matriz completa en S07 | **Mantener**. Validar con documentos/catálogos reales autorizados; integridad y políticas correctas en almacenamiento. |
| `general_document` | `ORIGINAL_ONLY` | — | **Mantener**. Integridad verificada; no optimizar. |

**Riesgo transversal:** el almacenamiento físico de `KEEP_ORIGINAL` es mayor que el original solo; su justificación es documental/legal. Si se requiere reducir costo físico en esas categorías, debe ser una decisión de política explícita y no un cambio automático de calidad.

---

## 15. Pruebas automatizadas y verificación

- `pnpm typecheck`: correcto (shared + API/scripts + web).
- `pnpm build`: correcto (shared + API + Next.js web).
- `pnpm test`: **106/106** pruebas unitarias en **16 archivos** (se preservaron las 103 previas; se añadieron 3 de regresión de errores Prisma transitorios).
- `test:s06:integration`: **176 assertions** aprobadas; limpieza confirmada; bucket final 0.
- `test:s05:integration`: **160 assertions** aprobadas; limpieza confirmada; bucket final 0.
- Notebook S07 ejecutado con `nbclient`: 43 celdas, 0 salidas de error; 120/120 matriz; 13/13 PreviewStore; 0 checks de estabilidad fallidos; escaneo de secretos: 0 coincidencias.
- E2E S06 (25 verificaciones Chrome headless) se mantiene como evidencia previa; no fue necesario modificarlo para S07. Docker sigue pendiente (host sin Docker).
- Bucket `unyx-storage-dev` final: **0 objetos, 0 bytes**; dataset local conservado; temporales API vacíos; PostgreSQL temporal detenido y eliminado tras la verificación.

---

## 16. Limitaciones

- Dataset **sintético**; las métricas y recomendaciones son preliminares y no sustituyen inspección humana con fotos/comprobantes reales autorizados.
- SSIM/PSNR tienen limitaciones perceptuales; la referencia Lanczos en combinaciones redimensionadas mezcla remuestreo y códec. La separación exacta de pérdida por resampleo vs. compresión requiere una salida intermedia sin códec que el laboratorio no expone.
- QR: un solo decodificador (OpenCV), sin lector real de ALTOSA; comportamiento no monotónico observado; no se evaluó OCR ni legibilidad fina automática.
- Muestras pequeñas en benchmark (3 repeticiones por tamaño; 1–3 por descarga): **P95 no se reporta** como representativo; no hay percentiles de producción.
- Host Windows local, R2 por internet y PostgreSQL temporal: latencias de red/disco no extrapolables al VPS Linux; el tiempo de subida incluye variabilidad R2 (una sola repetición para `product_original_only`).
- Heap/external V8 no disponibles; el consumo se midió vía RSS/working set/CPU de proceso y temporales. CPU de proceso puede superar 100 % por hilos.
- No se inyectó un fallo real de R2 en vivo (se referencia la cobertura automatizada S04/S05); no se forzó timeout real de 30 s (cobertura unitaria + configuración); HEIC real no disponible (solo rechazo de cabecera sintética).
- `PreviewStore`, rate limiting y single-flight del BFF son por proceso; múltiples réplicas requieren revisión en S08.
- Las capturas/comparaciones visuales y binarios de benchmark están en disco local e ignorados por Git; se regeneran con el notebook.

---

## 17. Pendientes para S08 (VPS y seguridad) y S09

- **S08:** desplegar en VPS Linux con HTTPS/Traefik, `COOKIE_SECURE=true`, proxy preservando `Host`/`X-Forwarded-*`, Docker del panel y API (validar build Alpine de Sharp), secretos gestionados, backups/operación, monitoreo de recursos, límites/rate limiting y single-flight/PreviewStore con múltiples réplicas; repetir benchmarks en Linux con muestras ≥ 20 para P95 y fotos reales autorizadas.
- **S09:** integrar ALTOSA real, decidir política de compresión previa en navegador para conexiones móviles, validar QR con el lector real, definir política de HEIC (conversión en dispositivo) y evaluación de procesamiento PDF solo si se autoriza.
- **Datos reales:** incorporar fotografías y comprobantes autorizados en `notebooks/datasets/altosa/`, actualizar manifiesto y completar calificación humana en `visual_review.csv`.
