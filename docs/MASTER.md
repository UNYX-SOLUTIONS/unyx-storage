# UNYX Storage — Documento Maestro

**Fuente principal de verdad del proyecto.** Actualizar al finalizar cada fase.

- **Propietario:** UNYX SOLUTIONS
- **Fase actual:** S08 — Preparación para despliegue manual
- **Fecha:** 2026-12-29
- **Estado:** **S08 PREPARADA PARA DESPLIEGUE MANUAL — no desplegada ni validada en producción.** Dockerfiles de producción (API y web Next standalone), Compose de producción (Modalidad A PostgreSQL existente / Modalidad B dedicado), labels Traefik, `.env.production.example`, CLI de bootstrap compilado con `--confirm` + advisory lock + auditoría, protección de Swagger, `trustProxy` configurable, PreviewStore configurable y documentación de despliegue/runbook/referencia Barbosa implementados y validados localmente de forma estática/unitarias: **113/113 pruebas unitarias** (17 archivos; se preservan las 106 de S07 y se añaden 7 de S08), migraciones y bootstrap probados localmente con PostgreSQL temporal (incluida concurrencia), API en modo producción smoke-testeada (`/docs` 404, CORS restringido, cabeceras Helmet), `.env.production.example` validado contra el esquema. **Docker no está instalado en el host:** build/ejecución de contenedores y validación Linux/Alpine de Sharp/Argon2/Prisma/Next standalone quedan pendientes de ejecución en el VPS por el administrador.

> Nota de alcance: S08 no accede al VPS, no modifica Traefik ni `demos_unyx`/Barbosa, no crea buckets ni migra bases remotas y no despliega. La referencia Barbosa se encontró en `C:\Users\jhonston.benjumea\Documents\Jhonston\Unyx\demos_unyx\barbosa guayaca\barbosa_demo` (ver `docs/S08_BARBOSA_REFERENCE.md`). S07 se conserva como historial en la sección 3 bis, S06 en 3 ter y S05 en secciones 4–13.

---

## 1. Objetivo del proyecto y prioridad ALTOSA

UNYX Storage es el microservicio multiproyecto de UNYX SOLUTIONS para almacenar, consultar, descargar y gestionar imágenes y documentos en Cloudflare R2, consumible desde el ERP de ALTOSA, n8n y otros sistemas autorizados, con un panel administrativo interno para operación y diagnóstico.

El objetivo prioritario es atender al **ERP de ALTOSA** (pedidos, bodega, logística y catálogo), reduciendo el peso de las fotografías sin perder calidad visual adecuada ni el valor documental de evidencias y comprobantes.

**Fuera del alcance actual:** respaldos Ecuahosting, migraciones entre proveedores, facturación, planes comerciales, multitenant avanzado, integración real ALTOSA, acceso público a R2, VPS/HTTPS, qpdf/Ghostscript, procesamiento PDF, registro público, CRUD de usuarios/miembros desde el panel, pasarela de pagos o notificaciones.

## 2. Roadmap actualizado

| Fase | Alcance |
|---|---|
| S05 | Compresión y optimización de imágenes para ALTOSA (completada funcionalmente, detalle en secciones 4–13) |
| S06 | Panel administrativo básico (completado funcionalmente, historial en sección 3 ter) |
| S07 | Validación de calidad, compresión y rendimiento para ALTOSA (completada funcionalmente, historial en sección 3 bis) |
| S08 | **Preparación para despliegue manual** (actual: PREPARADA PARA DESPLIEGUE MANUAL; validación real de contenedores pendiente en VPS) |
| S09 | Integración ERP ALTOSA |

## 3. Alcance ejecutado en S08 (preparación, sin despliegue remoto)

### 3.1 Referencia Barbosa y convenciones

- Proyecto solicitado `demos_unyx/barbosa`; `D:\Trabajos\_UNYX\` no existe en el host; se localizó el único proyecto Barbosa en `C:\Users\jhonston.benjumea\Documents\Jhonston\Unyx\demos_unyx\barbosa guayaca\barbosa_demo` (inspección solo lectura; no modificado). Detalle de archivos/convenciones/diferencias en `docs/S08_BARBOSA_REFERENCE.md`.
- Reutilizado de Barbosa: red externa Traefik (`TRAEFIK_NETWORK`, `external: true`), entrypoint/certresolver configurables (`websecure`/`letsencrypt` como defaults a verificar), labels `traefik.enable`/`Host`/TLS, servicios sin puertos publicados, redes internas front/back, `restart: unless-stopped`, healthchecks, `depends_on` healthy, `TZ=America/Guayaquil`, `.env.production` manual y verificación previa de Traefik (incluido caso `network_mode: host`).
- Adaptaciones: Node 24 Alpine, Next standalone (sin Nginx), dos dominios/routers exclusivos, middlewares de cabeceras de seguridad, migraciones y bootstrap manuales (no automáticos al arrancar), Modalidades PostgreSQL A/B, sin Redis/MinIO/segundo Traefik, límites de recursos, rotación de logs, usuario no root, Prisma CLI en deps de producción, `SWAGGER_ENABLED=false` y `TRUST_PROXY` acotado.

### 3.2 Archivos de producción creados/actualizados

- `infrastructure/docker/api.Dockerfile`: multi-stage Node 24 Alpine; `openssl` para Prisma; pnpm 12.30.1; build shared+API; etapa `prod-deps` con `pnpm install --frozen-lockfile --prod --filter @unyx/api...`; genera Prisma Client con schema/migraciones copiadas; copia `dist`, `packages/shared/dist`, `apps/api/prisma`; `chown` a `node`; `/app/tmp`; stage runner `USER node`, `HEALTHCHECK` Node fetch `/health`, `CMD ["node","apps/api/dist/server.js"]` **sin migraciones automáticas**.
- `infrastructure/docker/web.Dockerfile`: multi-stage Node 24 Alpine; `libc6-compat`; build con `NEXT_STANDALONE=true`; runtime standalone `apps/web/.next/standalone` + static; `.next/cache` escribible por `node`; `USER node`; healthcheck `/login`; `CMD ["node","apps/web/server.js"]`.
- `apps/web/next.config.ts`: `output: "standalone"` **solo** con `NEXT_STANDALONE=true` (el build local Windows sin flag sigue funcionando; el build standalone Linux queda pendiente VPS por limitación de symlinks en Windows); cabeceras `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; sin HSTS en Next (se añade por Traefik).
- `docker-compose.prod.yml` (Modalidad A + base): servicios `unyx-storage-api` y `unyx-storage-web`; imágenes etiquetables (`UNYX_STORAGE_IMAGE_TAG`); `init: true`, `stop_grace_period`, `no-new-privileges`, `logging json-file` 10m×3, `deploy.resources.limits` configurables (API 768M/2 CPU, web 512M/1 CPU); sin puertos host; redes `unyx-storage-front`/`unyx-storage-back` + `traefik` externa; labels routers `unyx-storage-web`/`unyx-storage-api`, middlewares `unyx-storage-web-security`/`unyx-storage-api-security` (HSTS 1 año, nosniff, frameDeny, XSS, referrerPolicy); web `COOKIE_SECURE:"true"`, `API_INTERNAL_URL=http://unyx-storage-api:4000`, depende API healthy.
- `docker-compose.prod.db.yml` (Modalidad B): override que añade `unyx-storage-db` (postgres:16-alpine, volumen `unyx-storage-postgres-data`, solo red back, healthcheck, sin puertos, límites 512M/1 CPU) y ajusta `DATABASE_URL`/`depends_on` de la API.
- `.env.production.example`: todas las variables reales con placeholders `CHANGE_ME_*`, `NODE_ENV=production`, `COOKIE_SECURE=true`, R2 `unyx-storage-prod`, Modalidades A/B, Traefik, límites, PreviewStore, trustProxy/Swagger, recursos; sin `ADMIN_PASSWORD`; `.gitignore` permite solo el example; `.dockerignore` excluye `.env*`, notebooks, datasets, resultados, docs, tests y artefactos.
- Código API S08: `TRUST_PROXY` (`false`/IP/CIDR list/true; por defecto false; rechaza valores inválidos), `SWAGGER_ENABLED` (default `true` fuera de producción, `false` en producción), `PREVIEW_STORE_TTL_SECONDS`/`PREVIEW_STORE_MAX_ENTRIES`/`PREVIEW_STORE_MAX_TOTAL_BYTES` cableados a `PreviewStore`; `app.ts` usa `trustProxy` y condiciona Swagger; rechazo de bucket dev en producción; `prisma` movido a dependencies para migraciones manuales en imagen.
- Bootstrap: `apps/api/src/modules/auth/admin-bootstrap.ts` + CLI compilado `apps/api/src/cli/bootstrap-admin.ts` (`dist/cli/bootstrap-admin.js`), script dev delega; requiere `--confirm`, funciona en `NODE_ENV=production`, password por prompt oculto (o `ADMIN_PASSWORD` en entorno no interactivo), `passwordSchema` 12–128, sin sobrescritura, advisory lock PostgreSQL (`pg_advisory_xact_lock(hashtext(...))` vía `$executeRaw`), auditoría `ADMIN_BOOTSTRAPPED`, errores sin detalles sensibles.
- Pruebas S08: +7 tests (env: TRUST_PROXY/Swagger/PreviewStore/bucket prod; app: Swagger deshabilitado en producción; bootstrap: confirmación/validación) → **113/113** unitarias en 17 archivos; las 106 previas preservadas.
- Documentación: `docs/DEPLOYMENT.md`, `docs/PRODUCTION_RUNBOOK.md`, `docs/S08_BARBOSA_REFERENCE.md`; actualizados MASTER, ARCHITECTURE, SECURITY, DEVELOPMENT, CHANGELOG, README, API (nota Swagger/trustProxy) y OPTIMIZATION_LAB/IMAGE_OPTIMIZATION (PreviewStore configurable).

### 3.3 Validación local S08 (sin Docker)

- `pnpm typecheck`, `pnpm build`, `pnpm test` (113/113) correctos; build web estándar local correcto (el build `NEXT_STANDALONE=true` falla en Windows por `EPERM` de symlinks sin privilegios; pendiente validar en Linux/VPS).
- Validación estática con script: YAML Compose parseado; servicios/redes/volúmenes/labels/healthchecks/límites/logs; sin puertos publicados; sin Redis/MinIO/Cloudinary/Traefik duplicado; Dockerfiles multi-stage Node 24 Alpine, `USER node`, healthchecks, sin migraciones en CMD, standalone web, `openssl`/`libc6-compat`; `.dockerignore`/`.gitignore`; `.env.production.example` vs esquema.
- `loadConfig` con valores de `.env.production.example`: `nodeEnv=production`, `swaggerEnabled=false`, `trustProxy=false`, bucket `unyx-storage-prod`, preview `600s/20/128MB`, CORS restringido, `UPLOAD_TEMP_DIR=/app/tmp`.
- PostgreSQL 16.16 temporal local: migraciones aplicadas con comando de producción (`node apps/api/node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma`, 4 migraciones, exit 0); CLI compilado en `NODE_ENV=production`: sin `--confirm` exit 2 sin cambios; con `--confirm` crea SUPER_ADMIN + auditoría + hash Argon2id; segunda ejecución rechazada sin sobrescribir; dos procesos concurrentes → 1 éxito + 1 rechazo `Ya existe un SUPER_ADMIN`, 1 SUPER_ADMIN y 1 auditoría.
- Layout de imagen API simulado localmente en temp con instalación `pnpm install --prod --filter @unyx/api...`: `prisma generate` y carga de `dist/app.js` correctas (validación Linux pendiente).
- Smoke API compilada en `NODE_ENV=production` (puerto 4010, PostgreSQL temporal): `/health` 200, `/api/v1/info` 200, `/docs` y `/docs/json` 404, `/api/v1/test/*` 404, CORS rechaza `https://evil.example` y permite `https://storage.unyxsolutions.com`, Helmet activo (nosniff, HSTS), login con credenciales inválidas 401.
- **No validado:** build Linux/Alpine de Sharp/Argon2/Prisma/Next standalone, arranque/healthchecks reales de contenedores, Traefik real, TLS/certificados, R2 productivo, volumen persistente, `docker compose config` real y checklist funcional del VPS. **Pendiente de ejecución por el administrador en el VPS.**

### 3.4 Procedimientos documentados

- `docs/DEPLOYMENT.md`: pasos 1–15 (transferencia, DNS, R2 prod, Modalidad A/B, verificación Traefik/host network/trustProxy, `.env.production`, validación Compose, build, migraciones manuales one-off, arranque, bootstrap, HTTPS/salud, panel/ALTOSA/API Key, smoke).
- `docs/PRODUCTION_RUNBOOK.md`: operación diaria, importancia PostgreSQL/R2, actualización con etiquetas de imagen y migraciones manuales, rollback de aplicación vs rollback de BD, checklist de 22 puntos pendiente VPS, benchmarks S07 en Linux (sin usar bucket prod para uploads), diagnóstico y seguridad operativa.
- Restricciones respetadas: sin acceso SSH/VPS, sin modificar Barbosa/demos_unyx/Traefik, sin crear buckets reales, sin migraciones remotas, sin respaldos Ecuahosting, sin ALTOSA, sin cambios de perfiles, sin commit/push.

## 3 bis. Historial — S07 (validación de calidad, compresión y rendimiento)

### 3.1 Notebook y dataset reproducible

- Notebook ejecutado: `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` (43 celdas: 21 código, 22 markdown) + librería `notebooks/s07_benchmark_lib.py`; ejecutado con `nbclient`/`ipykernel`, 0 errores de celda, flags selectivos por entorno.
- Consume **API real** (Fastify/Sharp/R2); Pillow/scikit-image/OpenCV solo para fixtures sintéticos, inspección, métricas y visualización. Ninguna optimización se simuló con Pillow.
- Resultados sanitizados en `notebooks/results/s07/` (`summary.json`, `dataset_inventory.csv`, `optimization_matrix.csv`, `quality_metrics.csv`, `qr_validation.csv`, `processing_benchmark.csv`, `storage_benchmark.csv`, `storage_transfer_benchmark.csv`, `concurrency_benchmark.csv`, `resource_usage.csv`, `visual_review.csv`, `preview_store_audit.csv`, `stability_tests.csv`, `heic_evaluation.csv`, `idempotency_concurrent.csv`, `profile_recommendations.csv`, 6 gráficos). Escaneo de secretos: **0 coincidencias**.
- Dataset local `notebooks/datasets/altosa/` (ignorado por Git salvo READMEs): 18 archivos inventariados = 13 imágenes válidas (9.48 MB), 2 PDF ficticios, 3 inválidos sintéticos; **solo fixtures sintéticos/ficticios**, sin datos reales de clientes ni ALTOSA. READMEs documentan cómo incorporar fotos reales autorizadas y manifiesto.
- `notebooks/requirements.txt` actualizado con dependencias S07 (`requests`, `scikit-image`, `scipy`, `qrcode`, `opencv-python-headless`, `psutil`, `numpy`, `nbclient/nbformat`).

### 3.2 Resultados de calidad, compresión y legibilidad

- Matriz: 5 fotos normales × 24 combinaciones (1280/1600/1920/2400 × q70/75/80/85/90/95) = **120/120 OK**, sin rate limiting. SSIM medio 0.9559, mínimo 0.9024, reducción mediana 78.65 % (rango 2.24–97.29 %), Sharp 87–973 ms (mediana 318.5 ms).
- Perfiles vigentes observados: producto 1920/q85 → 78.73 % reducción, SSIM 0.9454; bodega 1600/q85 → 63.70 %, SSIM 0.9589; daño 2400/q90 → 57.93 %, SSIM 0.9880; entrega 1920/q90 → 55.44 %, SSIM 0.9790; comprobante 2400/q95 → 11.67 %, SSIM 0.9791.
- Firma lossless: 12,090 B → 4,338 B (−64.12 %), píxeles decodificados RGBA idénticos (`max_abs_channel_diff=0`), alfa preservado. 900×700 no se amplía; EXIF 6 1200×1600 → 900×1200.
- QR (OpenCV, sin OCR): 3 imágenes × 24 = 72 combinaciones, 70 legibles; 2 fallos en producto a 1600/q75 y q80 (comportamiento no monotónico); originales 3/3 legibles. 121 filas de revisión visual pendientes, 0 calificaciones automáticas; 122 comparaciones JPG y 11 hojas de crops 1:1 locales (ignoradas por Git).
- Recomendación **preliminar**: mantener todos los perfiles actuales; alternativas experimentales documentadas (p. ej. producto 1280/q80 con SSIM 0.9284, +13.31 p.p. reducción; bodega 1280/q70 SSIM 0.9283, +21.27 p.p.) no se adoptan por dataset sintético y riesgo perceptual/QR; categorías `KEEP_ORIGINAL` sensibles se mantienen. **Perfiles productivos no modificados.**

### 3.3 Benchmarks de procesamiento, almacenamiento, concurrencia y recursos

- Procesamiento (500 KB–10 MB, 3 repeticiones, calentamiento): mediana de solicitud 439.6–1,145.0 ms, Sharp 395–958 ms, descarga preview 9.1–29.1 ms; P95 omitido (n=3 < 20).
- Almacenamiento real `unyx-storage-dev`, proyecto ficticio `ALTOSA-DEV-S07`, API Key con scopes mínimos: **10/10 cargas OK**, políticas 10/10 correctas, integridad SHA-256 local/API/descargas 10/10, 69 filas de transferencia. `OPTIMIZED_ONLY`: producto ahorro físico 77.79 %, bodega 63.70 %. `KEEP_ORIGINAL`: físico **aumenta** (daño −42.07 %, entrega −44.56 %, comprobante −88.33 %, firma −35.88 %, catálogo −38.75 %, ficha −55.60 %) pero descarga principal ahorra 57.93 %, 55.44 %, 11.67 %, 64.12 %, 61.25 %, 44.40 % respectivamente. PDF/ORIGINAL_ONLY 0 %. Descargas medianas: principal 510.5 ms, original 608.9 ms, miniatura 304.1 ms, generación URL firmada 41.4 ms, descarga firmada 757.9 ms. La optimización no reduce bytes de subida inicial del cliente.
- Concurrencia (imagen 5 MB, niveles 1/2/5/10/15): 1→1, 2→2, 5→5, 10→10, 15→**12 éxitos + 3×503 OPTIMIZATION_BUSY**; 0×429; recuperación OK en todos los niveles. Latencia mediana 0.69 s (nivel 1) a 3.01 s (nivel 5); pico RSS API 161.86 MB y retorno idle 103.72 MB; temporales pico 15 archivos/79.84 MB y 0 al final; CPU pico muestreada 252.9 % del proceso (multihilo).
- Recursos: RSS línea base 103.72 MB; pico global 161.86 MB; estado post-idle 103.72 MB; sin crecimiento sostenido en la ventana. Heap/external V8 no expuestos por la API (no se fabricaron valores). Host Windows 11, 12 CPU lógicos, 15.63 GB RAM; no extrapolable a VPS Linux.

### 3.4 PreviewStore, estabilidad, HEIC e idempotencia

- PreviewStore: **13/13 checks OK** (20 entradas, desalojo, 128 MB/TTL 10 min en arnés interno, aislamiento usuario/proyecto 404, borrado idempotente, sin persistencia R2 17→17 objetos, reinicio pierde preview y nuevo preview funciona, temporales 0). Limitaciones: memoria por proceso, limpieza perezosa de TTL, preview huérfano tras cancelación acotado por TTL/desalojo.
- Estabilidad: corrupto `422 INVALID_IMAGE`; 45 MP `413 IMAGE_TOO_LARGE`; HEIC falso lab/upload `415 UNSUPPORTED_MEDIA_TYPE`; PDF en lab `415`; cancelación cliente (timeout lectura 156 ms) temporal limpiado en ~154 ms y servicio recuperado; timeout configurado 30 s + unit test (sin timeout real de 30 s); fallo R2 cubierto por test S05/S04 (no inyectado en vivo); reconciliación dry-run examinó 1 registro histórico, 0 cambios/0 huérfanos; temporales 0.
- HEIC: sin foto HEIC real autorizada; rechazo controlado verificado con cabecera sintética; alternativa iPhone (cámara "Más compatible"/convertir a JPEG); sin infraestructura HEIC.
- Idempotencia concurrente: 4 solicitudes simultáneas con misma clave → 1×201 + 3×`409 IDEMPOTENCY_IN_PROGRESS`, 1 solo archivo en listado; reintento secuencial → 201 mismo ID + `Idempotency-Replayed: true`.
- Compresión previa desde cliente: solo análisis; no implementada (reservada S09); no aplicable a comprobantes/firmas/evidencias/documentos sin política; Sharp sigue siendo la optimización definitiva.

### 3.5 Defecto corregido en S07 y verificación

- **Fallo intermitente `500 STORAGE_PERSISTENCE_FAILED`** observado una vez al persistir metadatos de la firma tras subir a R2; el `catch` silenciaba el error original. Corregido en `files.service.ts`: logging del error real vía `app.log` sin secretos, transacción Prisma con `maxWait=5000 ms`/`timeout=10000 ms` y hasta 3 intentos con backoff solo para errores transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`/mensajes equivalentes). Nuevo helper `isRetryablePrismaTransactionError` + 3 pruebas de regresión (`prisma-errors.test.ts`) → **106/106** unitarias (16 archivos). Corrida final S07: 10/10 cargas; S06 176 y S05 160 assertions re-aprobadas; bucket final 0. Causa raíz original no reproducible determinísticamente; el logging permitirá diagnosticar recurrencias.
- Verificación final: `pnpm typecheck`, `pnpm build`, `pnpm test` (106/106), `test:s06:integration` (176), `test:s05:integration` (160), notebook S07 sin errores de celda, secret scan 0 hits. Docker continúa pendiente.

## 3 ter. Historial — S06 (panel administrativo y BFF)

### 3.1 Panel administrativo (`apps/web`)

- Next.js 15.5.31 (App Router) + React 19 + TypeScript estricto + Tailwind + Radix UI + TanStack Query + Recharts + Sonner; interfaz en español y diseño responsive.
- Páginas: `/login`, `/dashboard`, `/files`, `/files/[id]`, `/upload`, `/lab`, `/projects`, `/api-keys`, `/settings`.
- **Dashboard:** contadores reales (`file_count`, `ready_file_count`, `optimized_file_count`), almacenamiento físico vs cuota, ahorro neto y porcentaje, gráficas por categoría y MIME, salud de PostgreSQL/R2, archivos recientes con miniatura cuando existe variante.
- **Archivos:** búsqueda por nombre (debounce), filtros por categoría/estado, paginación server-side, descarga de representación principal y acceso al detalle.
- **Detalle:** vista previa de imagen/PDF vía BFF, información completa, descarga de representaciones, variantes, SHA-256 copiable, URL firmada temporal en diálogo, edición de metadatos JSON/referencias externas (MANAGER/OWNER) y eliminación con confirmación (solo OWNER en proyecto activo).
- **Subida:** drag & drop, validación de tamaño/límites, categoría, referencias externas, metadatos JSON, clave de idempotencia por archivo, resultado con enlaces al detalle.
- **Laboratorio:** perfiles WebP, overrides de calidad/dimensión/lossless/miniatura, comparación visual original vs. optimizado, miniatura, métricas, hash, descarga de preview y descarte; pruebas con WebP animado rechazado y PNG alfa lossless.
- **Proyectos:** tarjetas de proyectos, selección de proyecto activo persistida en localStorage, configuración, edición (OWNER), suspender/reactivar/archivar (OWNER), miembros de solo lectura y creación de proyectos para ADMIN/SUPER_ADMIN.
- **API Keys:** listado por estado, creación con scopes/expiración, secreto mostrado una sola vez con copia al portapapeles, rotación con opción de revocar la anterior y revocación permanente.
- **Configuración:** información del servicio, límites, formatos, perfiles, estado de dependencias, cuenta actual y cambio de contraseña (revoca sesiones y redirige al login).
- Estados de carga/error/vacío, restricciones por rol y proyecto inactivo, toasts y diálogos Radix.

### 3.2 BFF de sesión y proxy (`apps/web/src/app/api/bff`)

- `POST /api/bff/auth/login` y `POST /api/bff/auth/logout`: validan entrada con Zod, llaman a la API, guardan `unyx_access` (HttpOnly, `SameSite=Lax`, path `/`, maxAge=`expires_in`) y `unyx_refresh` (HttpOnly, path `/api/bff`, 7 días), y nunca devuelven tokens al cliente.
- `GET /api/bff/status`: requiere cookies de sesión y agrega `/health` + `/ready` en un payload acotado sin secretos.
- `[...path]` proxy hacia `/api/v1/*`: inyecta `Authorization: Bearer`, reenvía `X-Project-Id`, `Idempotency-Key`, `Content-Type`, `Accept`, `If-None-Match`; filtra encabezados de respuesta; reenvía binarios en streaming (descargas/miniaturas); bloquea `auth/login|logout|refresh`; en `401` rota refresh con **deduplicación single-flight por proceso** y ventana de gracia de 60 s para tokens recién rotados (máximo 100 entradas); si falla, limpia cookies y responde `SESSION_EXPIRED`.
- **CSRF:** en mutaciones con `Origin` se compara contra el origen público derivado de `X-Forwarded-Host`/`Host` + `X-Forwarded-Proto`/URL; detrás de proxy inverso debe preservarse `Host`/`X-Forwarded-*` (S08). Peticiones sin `Origin` (CLI/pruebas con cookies) siguen permitidas.
- `COOKIE_SECURE=true` obligatorio en producción HTTPS; `API_INTERNAL_URL` configurable para Docker/red interna.

### 3.3 Backend S06

- `file-auth.ts`: guard de acceso a archivos que acepta **API Key** (scopes, proyecto derivado de la clave) o **JWT + `X-Project-Id`** con rol de proyecto (`READER`/`MANAGER`/`OWNER`) y proyecto activo cuando corresponde; `projects.routes` expone `project_role` en `GET /api/v1/projects/:id`.
- Rutas de archivos (`/files`, detalle, descarga, miniatura, signed-url, metadata, delete) y `/storage/stats` migradas al guard combinado; JWT sin `X-Project-Id` → `400 PROJECT_ID_REQUIRED`; sin membresía → `403 PROJECT_ACCESS_DENIED`.
- Listado con filtro `search` por nombre (case-insensitive, parcial) combinable con filtros existentes y paginación.
- `/api/v1/storage/stats` ampliado: `ready_file_count`, `optimized_file_count`, `original_bytes`, `primary_bytes`, `variant_bytes`, `net_savings_bytes` (físico = `stored_bytes`; ahorro neto = `original - stored`).
- `/api/v1/info` ampliado con `limits` (incluye timeout, cola, concurrencia, píxeles, ahorro mínimo), `supported_formats` y `optimization_profiles`; sin secretos.
- Laboratorio: `POST /api/v1/optimization/preview` (JWT + `X-Project-Id`, MANAGER activo), `GET …/:previewId/result?kind=optimized|thumbnail` y `DELETE …/:previewId` (READER del mismo proyecto y mismo usuario creador); `PreviewStore` en memoria (TTL 10 min, 20 entradas, 128 MB); `optimized.has_alpha` real desde Sharp; sin persistencia en R2/PostgreSQL; temporales limpiados en `finally`.
- CORS de API permite `X-Project-Id` e `Idempotency-Key`; rate limit admin aplicado al laboratorio.

### 3.4 Verificación S06

- `pnpm --filter @unyx/shared build`, `pnpm --filter @unyx/api typecheck`, `pnpm --filter @unyx/web typecheck`, `pnpm --filter @unyx/web build` correctos.
- `pnpm test`: **103/103** pruebas unitarias (15 archivos), incluidas 3 nuevas en `optimization-engine.test.ts`: rechazo de WebP animado, timeout (laboratorio 504 vs. fallback en carga) y cola llena (`OPTIMIZATION_QUEUE_FULL`).
- `test:s06:integration`: **176 assertions** contra PostgreSQL 16.16 temporal y R2 real; verifica `/info`, JWT/roles/`X-Project-Id`, API Key ignorando header ajeno, búsqueda, stats ampliadas, subida/edición/eliminación JWT, laboratorio producto/alfa/animado/PDF/errores/aislamiento/idempotencia de `DELETE`, cero persistencia y limpieza confirmada (`ELIMINAR`) de 7 objetos; bucket final 0.
- Flujo BFF probado por HTTP: login/CSRF/credenciales inválidas/cookies HttpOnly/me/status/info/projects/files/search/stats/miniatura streaming, bloqueo de `auth/refresh`, refresh con access ausente, **4 refresh concurrentes exitosos** (single-flight), petición tardía con refresh anterior, logout y sesión cerrada.
- E2E navegador (Chrome headless, 1440×1000 y 390×844): 25 verificaciones funcionales y 16 capturas; 0 errores de consola, 0 excepciones no capturadas, 0 fallos de red; únicos logs de error del navegador: `401 /api/bff/auth/me` esperados en estados sin sesión y `415` del rechazo de animado. Capturas seleccionadas en `docs/screenshots/s06/`.
- **Hallazgos corregidos durante la validación:**
  1. `rejectCrossOrigin` comparaba contra `request.url` (origen interno de Next); corregido usando `Host`/`X-Forwarded-*` para funcionar con `next start` y proxy inverso.
  2. `optimized.has_alpha` del laboratorio usaba el alfa del original; corregido con `hasAlpha` real de la salida Sharp y verificado con PNG alfa lossless y metadatos del binario.
  3. `FileThumbnail` solicitaba miniaturas inexistentes para imágenes sin variante `THUMBNAIL`; ahora solo consulta cuando la variante existe.
  4. El refresco concurrente del BFF podía rotar el mismo refresh token varias veces y cerrar la sesión; resuelto con single-flight + ventana de gracia.
  5. El script de integración S06 necesitó `Connection`/ordenamiento de pruebas multipart para evitar resets de keep-alive de undici ante rechazos tempranos; no es un defecto funcional de la API.
- **Pendiente de medir (S07/S08):** consumo sostenido de CPU/RSS, idempotencia concurrente, carga con múltiples réplicas (single-flight del BFF y `PreviewStore` son por proceso), y validación visual SSIM.

## 4. Perfiles de optimización (S05, vigentes; sujetos a validación visual en S07)

| Categoría / perfil | Dim. máx. (lado mayor) | Formato | Calidad | Miniatura | Política |
|---|---:|---|---:|---|---|
| `product_image` | 1920 px | WebP | 85 | Sí (400 px, WebP 80) | `OPTIMIZED_ONLY` |
| `warehouse_evidence` | 1600 px | WebP | 85 | No | `OPTIMIZED_ONLY` |
| `damage_evidence` | 2400 px | WebP | 90 | No | `KEEP_ORIGINAL` |
| `delivery_photo` | 1920 px | WebP | 90 | No | `KEEP_ORIGINAL` |
| `payment_receipt` | 2400 px | WebP | 95 | No | `KEEP_ORIGINAL` |
| `delivery_signature` | Sin redimensionar | WebP lossless | Sin pérdida | No | `KEEP_ORIGINAL` (preserva transparencia) |
| `thumbnail` | 400 px | WebP | 80 | No | `OPTIMIZED_ONLY` |
| `general_document` | — | Original | — | No | `ORIGINAL_ONLY` |
| `invoice` | — | Original | — | No | `ORIGINAL_ONLY` |
| `credit_document` | — | Original | — | No | `ORIGINAL_ONLY` |
| `technical_sheet` | Imagen: 2400 px; PDF: original | Imagen: WebP 90; PDF: original | Imagen: 90 | No | Imagen: `KEEP_ORIGINAL`; PDF: `ORIGINAL_ONLY` |
| `catalog` | Imagen: 1920 px; PDF: original | Imagen: WebP 85; PDF: original | Imagen: 85 | No | Imagen: `KEEP_ORIGINAL`; PDF: `ORIGINAL_ONLY` |
| Categoría desconocida (`original`) | — | Original | — | No | `ORIGINAL_ONLY` |
| Cualquier PDF | — | Original | — | No | `ORIGINAL_ONLY` |

- La política la determina la categoría; el cliente no puede reducirla ni enviar `policy`.
- `product_image` genera miniatura cuando aporta reducción; si no hay ahorro útil o falla la optimización, no se generan objetos redundantes.
- Los parámetros son contratos en `packages/shared/src/optimization.ts` y `apps/api/src/modules/optimization/optimization.profiles.ts`; no hay CRUD administrativo en S05.

## 5. Motor de optimización y validación de calidad

```text
apps/api/src/modules/optimization/
├── optimization.types.ts
├── optimization.profiles.ts
├── optimization.service.ts
├── image-processor.ts
├── image-validation.ts
├── optimization-metrics.ts
└── index.ts
```

- **Independiente** de HTTP, autenticación, persistencia y `StorageProvider`/R2.
- **Sharp**: `limitInputPixels = MAX_IMAGE_PIXELS` (40M por defecto), `sequentialRead`, `failOn: "error"`, `.rotate()` para orientación EXIF, `.resize({ fit: "inside", withoutEnlargement: true })`, `.toColourspace("srgb")`, `.webp({ quality, lossless, effort: 4 })`.
- **Sin deformación, recorte, ampliación, filtros estéticos ni IA.** Imágenes pequeñas no se amplían.
- **Miniaturas**: `thumbnailMaxDimensionPx=400`, WebP calidad 80; no se amplía; se omite si no aporta reducción o si la imagen original no supera 400 px.
- **Metadatos**: las versiones optimizadas no llaman `withMetadata()`, por lo que EXIF/GPS no se copian; verificado con imagen EXIF orientation 6.
- **Validación de calidad** (`image-validation.ts`): imagen original decodificable y dentro del límite de píxeles; salida WebP decodificable, no vacía, dimensiones esperadas ±1 px, sin ampliación, ≤ máximo del perfil, relación de aspecto dentro de 2%, canal alfa preservado si el original lo tenía.
- **Umbral de ahorro**: `OPTIMIZATION_MIN_SAVING_PERCENT` (5% por defecto). Si la salida pesa igual/más o el ahorro es menor, no se usa la versión optimizada (`SKIPPED_NO_BENEFIT`), se conserva el original como principal y no se suben objetos redundantes.
- **Concurrencia**: semáforo interno con `MAX_PROCESSING_CONCURRENCY` (2 por defecto).
- **Tiempo**: se registra `processing_time_ms`; `compression_percent` se calcula para la representación principal optimizada (en `SKIPPED_NO_BENEFIT` el intento real queda en auditoría; la respuesta mantiene `compression_percent=null` porque la representación principal es el original).
- **Caché de archivos Sharp**: `sharp.cache({ files: 0 })` para evitar handles abiertos que impedían borrar temporales en Windows.
- **Errores**: imagen no decodificable → `422 INVALID_IMAGE`; exceso de píxeles → `413 IMAGE_TOO_LARGE`; fallo de procesamiento/calidad → `FALLBACK_ORIGINAL` con `optimization_error` visible (no se oculta el error) y archivo `READY` con original principal.

### Estados de optimización

`NOT_REQUIRED` (PDF/ORIGINAL_ONLY), `OPTIMIZED`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`, `FAILED` (reservado; un fallo de almacenamiento deja `StoredFile.status=FAILED` y conserva el estado de optimización resultante). El estado de optimización es independiente de `StoredFile.status` (`PENDING/READY/FAILED/DELETING/DELETED`).

## 6. Modelo de datos S05 (migración no destructiva)

Migración: `apps/api/prisma/migrations/20261229173000_s05_image_optimization/migration.sql` (cuarta migración).

`StoredFile` representa el **objeto principal** (`ORIGINAL` u `OPTIMIZED`). Campos añadidos/adaptados:

- `original_mime_type`, `original_extension` (obligatorios; backfill desde `mime_type`/`extension` para filas S04).
- `mime_type` y `extension` = MIME/extensión de la representación principal almacenada.
- `original_size_bytes`, `stored_size_bytes` (principal), **`stored_physical_bytes`** (total físico: principal + original retenido + miniatura; backfill = `stored_size_bytes` para S04).
- `original_sha256`, `stored_sha256` (principal), `original_width`, `original_height`, `stored_width`, `stored_height`.
- `original_retained` (boolean), `optimization_profile` (default `original`), `retention_policy` (`OPTIMIZED_ONLY|KEEP_ORIGINAL|ORIGINAL_ONLY`, default `ORIGINAL_ONLY`), `primary_representation` (`ORIGINAL|OPTIMIZED`), `optimization_status` (`NOT_REQUIRED|OPTIMIZED|SKIPPED_NO_BENEFIT|FALLBACK_ORIGINAL|FAILED`), `optimization_error`, `processing_time_ms`.
- Índice nuevo `(project_id, optimization_status)`.

`FileVariant` contiene solo representaciones **adicionales**:

- `ORIGINAL`: cuando la representación principal es `OPTIMIZED` y la política es `KEEP_ORIGINAL` (objeto `…/original.{ext}`; bytes idénticos al original).
- `THUMBNAIL`: cuando se genera miniatura (`…/thumbnail.webp`).
- `OPTIMIZED` y `PREVIEW`: reservados; en S05 no se crean porque la versión optimizada es principal cuando aplica. No se duplica físicamente ningún objeto.

Organización R2: `projects/{project_uuid}/files/{YYYY}/{MM}/{file_uuid}/optimized.webp`, `thumbnail.webp` y `original.{ext}` según representaciones. `StoredFile.object_key` apunta a la representación principal.

**Compatibilidad S04:** fila legacy insertada antes de la migración y verificada tras `prisma migrate deploy`: `original_mime_type=image/jpeg`, `original_extension=jpg`, `stored_physical_bytes=stored_size_bytes=903`, `optimization_profile=original`, `retention_policy=ORIGINAL_ONLY`, `primary_representation=ORIGINAL`, `optimization_status=NOT_REQUIRED`, `original_retained=true`.

## 7. Flujo de carga S05

1. Autenticar API Key + `files:upload`; proyecto derivado de la clave.
2. Multipart a temporal controlado con límite de tamaño.
3. Validar campos, MIME detectado/declarado, extensión, MIME permitido, nombre.
4. SHA-256 streaming del original.
5. Idempotencia por proyecto (`Idempotency-Key`) antes de procesar; replay devuelve el archivo y variantes existentes.
6. Seleccionar perfil por categoría y tipo real; procesar imagen con Sharp y validar calidad; PDF/`ORIGINAL_ONLY` no se procesan.
7. Determinar representaciones:
   - `OPTIMIZED`: principal `optimized.webp`; si `KEEP_ORIGINAL` se sube además `original.{ext}` y se registra variante `ORIGINAL`; miniatura opcional → variante `THUMBNAIL`.
   - `SKIPPED_NO_BENEFIT` / `FALLBACK_ORIGINAL` / `NOT_REQUIRED`: principal `original.{ext}`; sin variantes.
8. Calcular `stored_physical_bytes` (principal + original retenido + miniatura).
9. Reservar cuota en transacción corta con `SELECT ... FOR UPDATE` sobre el proyecto sumando `stored_physical_bytes` de `PENDING/READY/DELETING`; crear `StoredFile PENDING` con toda la metadata de optimización.
10. Subir objetos necesarios a R2; verificar tamaño con `getMetadata`; ante fallo borrar objetos ya subidos, marcar `FAILED` con tamaños 0 y auditar `FILE_UPLOAD_FAILED`.
11. Transacción READY + creación de `FileVariant`; si falla, compensar borrando todos los objetos subidos y marcar `FAILED` (reconciliable).
12. Auditar `FILE_UPLOADED` con métricas de optimización (sin secretos ni Object Keys); devolver el archivo con `variants[]`.

- Eliminación y reconciliación borran el objeto principal **y todos los objetos de `FileVariant`**. `FileVariant` rows se conservan para metadatos/auditoría; estado del archivo `DELETED`.
- Estadísticas (`GET /api/v1/storage/stats`) suman `stored_physical_bytes` de `READY/DELETING`.

## 8. API S05 (compatible con S04)

- `POST /api/v1/files` sin cambios de endpoint ni campos de entrada; la categoría decide el perfil. Respuesta 201 incluye campos S04 + `original_mime_type`, `original_extension`, `stored_physical_bytes`, `original_width/height`, `stored_width/height`, `original_retained`, `optimization_profile`, `retention_policy`, `primary_representation`, `optimization_status`, `optimization_error`, `processing_time_ms`, `compression_percent`, `variants[]` (metadatos sin Object Key).
- `GET /api/v1/files/:id/download?representation=primary|original|optimized|thumbnail` (por defecto `primary`). `original` en `KEEP_ORIGINAL` devuelve los bytes originales; en `OPTIMIZED_ONLY` devuelve `404 REPRESENTATION_NOT_FOUND`.
- `GET /api/v1/files/:id/thumbnail` devuelve la miniatura `inline`; `404 REPRESENTATION_NOT_FOUND` si no existe.
- `POST /api/v1/files/:id/signed-url` acepta body opcional `{ expires_in_seconds?, representation?: "primary"|"original"|"optimized"|"thumbnail" }`; mismo límite 30–604800 s; 300 s por defecto; no almacena URLs.
- `DELETE /api/v1/files/:id`, `PATCH /metadata`, `GET /files` y `GET /storage/stats` mantienen contrato; estadísticas y cuota usan espacio físico.
- Respuestas no exponen `object_key`, bucket, `storage_provider` ni claves internas de variantes.

## 9. Dependencias y configuración S05

- **Sharp 0.35.6** (requiere Node >=20.9). Lockfile incluye binarios `@img/sharp-win32-x64`, `@img/sharp-linux-x64` y `@img/sharp-linuxmusl-x64` (Alpine musl). Host Windows x64 probado con transformación real (WebP, EXIF, transparencia). **Compatibilidad de build Docker Alpine pendiente de validación** porque Docker no está instalado.
- Nueva variable opcional: `OPTIMIZATION_MIN_SAVING_PERCENT=5` (0–100).
- Sin Cloudinary, MinIO, Redis, Ghostscript, qpdf ni servicios externos.
- No se modificó R2StorageProvider ni autenticación.

## 10. Pruebas unitarias S05

| Comando / suite | Resultado real |
|---|---|
| `pnpm build` | Correcto |
| `pnpm typecheck` | Correcto (incluye scripts) |
| `pnpm test` | **100/100 al cerrar S05; 103/103 tras añadir 3 pruebas de endurecimiento en S06 (15 archivos)** |
| `pnpm --filter @unyx/web typecheck` | Correcto |

Nuevas 12 pruebas en `optimization-engine.test.ts`: perfiles y overrides PDF/desconocido; optimización real product_image (WebP 1920×1152, miniatura 400×240, sin EXIF, SHA, sin ampliación); KEEP_ORIGINAL; transparencia lossless; orientación EXIF 6 (900×1200); PDF/ORIGINAL_ONLY; SKIPPED_NO_BENEFIT; FALLBACK_ORIGINAL con error simulado; rechazo de imagen inválida/límite de píxeles; validaciones de calidad (dimensiones, corrupción, transparencia); métricas de ahorro; concurrencia máxima 2. Se actualizaron expectativas de contratos S05 y reconciliación; las 88 pruebas previas siguen aprobadas.

## 11. Pruebas reales S05 (HTTP + R2 + PostgreSQL 16)

Ejecutadas con `pnpm --filter @unyx/api test:s05:integration -- --confirm-cleanup=ELIMINAR` contra PostgreSQL 16.16 temporal y R2 real (`unyx-storage-dev`): **160 assertions**, 9 archivos creados, bucket inicial 0.

| Caso real | Resultado |
|---|---|
| `product_image` JPEG 2000×1200 | 419,668 B → WebP 178,094 B (1920×1152) + miniatura 400×240 19,046 B; `stored_physical_bytes=197,140`; `OPTIMIZED_ONLY`; `original_retained=false`; variantes solo `THUMBNAIL`; descarga primaria SHA = `stored_sha256`; sin EXIF; `?representation=original` → 404 `REPRESENTATION_NOT_FOUND` |
| `delivery_photo` JPEG EXIF orientation 6 | 258,985 B → WebP 107,414 B; dimensiones corregidas 900×1200; `KEEP_ORIGINAL`; variante `ORIGINAL` con SHA original; físico 366,399 B; descarga original byte-idéntica; URL firmada `representation=original` devolvió bytes originales; EXIF eliminado en optimizado |
| `warehouse_evidence` PNG 1800×1200 | 4,829,838 B → WebP 142,302 B (1600×1067); `OPTIMIZED_ONLY`; sin variantes; físico = optimizado |
| `delivery_signature` PNG RGBA 600×400 | 751,771 B → WebP lossless 2,732 B; sin redimensionar; `hasAlpha=true`; `KEEP_ORIGINAL`; variante `ORIGINAL`; físico 754,503 B |
| PDF `invoice` | 329 B; `NOT_REQUIRED`; `ORIGINAL_ONLY`; sin dimensiones ni variantes; descarga byte-idéntica |
| Categoría desconocida (imagen) | `NOT_REQUIRED`, perfil `original`, `ORIGINAL_ONLY`, dimensiones originales 2000×1200, sin variantes |
| `SKIPPED_NO_BENEFIT` (umbral 99% en app separada) | producto JPEG conserva original como principal (mime image/jpeg, tamaño 419,668 B), sin variantes, `processing_time_ms` presente, `compression_percent=null` |
| Fallo de almacenamiento en carga optimizada | `502 STORAGE_UPLOAD_FAILED`; registro `FAILED` con tamaños 0, sin variantes ni objeto huérfano |
| Idempotencia con optimización | Replay devuelve mismo id y mismas variantes; contenido distinto → `409 IDEMPOTENCY_CONFLICT` |
| Cuota con espacio físico total | Proyecto con cuota = original + 1 KB rechaza `KEEP_ORIGINAL` (físico = original + optimizado) con `413 STORAGE_QUOTA_EXCEEDED`; sin objetos creados |
| Estadísticas | `stored_bytes` = suma de `stored_physical_bytes` (mayor que suma de principales por originales/miniaturas); distribuciones por categoría/MIME coherentes; cuota y restante exactos |
| Aislamiento | Key B no lee/descarga archivos de A; listado/stats de B vacíos |
| Eliminación con variantes | DELETE borra objeto principal + variante ORIGINAL; `provider.exists=false` para ambos; metadatos retenidos; stats vuelven al total previo |
| Auditoría | `FILE_UPLOADED` incluye `optimization_status`, `optimization_profile`, `primary_representation`, tamaños físico/principal, `compression_percent`, `processing_time_ms`; sin secretos, URLs firmadas ni object keys |
| Temporales | Directorio temporal vacío tras todas las solicitudes |
| Limpieza R2 | 12 objetos de sesión (2,497,149 B) eliminados tras confirmación `ELIMINAR`; **bucket final 0 objetos / 0 bytes**; preexistentes intactos |
| Estado DB de la corrida | 10 filas (9 archivos exitosos + 1 FAILED): 3 variantes ORIGINAL (1,269,741 B) y 2 THUMBNAIL (38,092 B); 9 `FILE_UPLOADED`, 1 `FILE_UPLOAD_FAILED`, 1 `FILE_DELETED`, 1 `FILE_SIGNED_URL_CREATED` |

### Métricas reales de optimización

| Archivo | Original | Almacenado principal | Ahorro principal | Físico total | Variantes |
|---|---:|---:|---:|---:|---|
| `silla.jpg` (product_image) | 419,668 B | 178,094 B WebP | 57.56% | 197,140 B (incl. miniatura 19,046 B) | 1 THUMBNAIL |
| `entrega.jpg` (delivery_photo, EXIF 6) | 258,985 B | 107,414 B WebP | 58.52% | 366,399 B (incl. original 258,985 B) | 1 ORIGINAL |
| `movimiento.png` (warehouse_evidence) | 4,829,838 B | 142,302 B WebP | 97.05% | 142,302 B | 0 |
| `firma.png` (delivery_signature) | 751,771 B | 2,732 B WebP lossless | 99.64% | 754,503 B (incl. original 751,771 B) | 1 ORIGINAL |
| `factura.pdf` (invoice) | 329 B | 329 B PDF | — | 329 B | 0 |

### Regresión S04

`test:s04:integration` ejecutado de nuevo con el umbral de optimización en 100 (comportamiento sin transformación) para preservar el contrato histórico: **206 assertions**, bucket final 0 objetos; confirma compatibilidad de API, idempotencia, cuota y limpieza con el nuevo modelo.

### SHA-256 y originales

- `original_sha256` = SHA-256 del archivo recibido; `stored_sha256` = SHA-256 de la representación principal; todas las descargas verificadas coinciden.
- En `KEEP_ORIGINAL` el original se conserva byte por byte como variante `ORIGINAL` (descarga `representation=original` idéntica al archivo subido).
- En `OPTIMIZED_ONLY` el original no se sube a R2 (no se sube y se borra después).
- En fallback/skip se conserva el original como representación principal y no se generan objetos redundantes.

## 12. Problemas encontrados en S05

1. **Sharp y handles de archivos en Windows:** `sharp.cache` retenía archivos temporales abiertos (EBUSY) y dejaba `.part` sin borrar en pruebas S04/S05. Se corrigió con `sharp.cache({ files: 0 })` y reintentos de borrado; verificado (temporales vacíos).
2. **`@node-rs`/Sharp types con NodeNext:** se importó `Metadata` desde `sharp` en lugar del namespace global.
3. **Script S05:** una creación de proyecto lanzada sin await provocó timeout de transacción Prisma por bloqueo del event loop durante la generación síncrona de fixtures; se secuenció.
4. **Bucket con restos de corridas fallidas:** se limpiaron manualmente objetos de corridas S05 fallidas (prefijos de proyectos de prueba) antes de la corrida final; el script final dejó el bucket vacío.
5. **`compression_percent` en `SKIPPED_NO_BENEFIT`:** la representación principal es el original, por lo que la respuesta expone `compression_percent=null`; el porcentaje medido del intento queda en auditoría (`compression_percent` en metadata). Documentado.
6. **Spec S05 truncada:** se completó el flujo conforme a S04 (cuota física, variantes, endpoints de representación); validar posibles requisitos adicionales con negocio si aparecen.
7. **Docker ausente:** no se validó build Alpine de Sharp; lockfile contiene binario musl.

## 13. Decisiones técnicas S05

- Sharp 0.35.6 con binarios multiplataforma; sin dependencias nativas adicionales.
- Perfiles por categoría en código; PDF siempre `ORIGINAL_ONLY`; categorías desconocidas `ORIGINAL_ONLY`.
- Original único: `StoredFile` es la representación principal; `FileVariant` solo para adicionales (ORIGINAL retenido, THUMBNAIL). No se usa `FileVariant ORIGINAL` si el original es principal.
- `stored_physical_bytes` separado de `stored_size_bytes` para cuota/estadísticas; el espacio físico total cuenta principal + original retenido + miniatura.
- `OPTIMIZED_ONLY` procesa antes de R2; si no hay ahorro/falla, el original es principal (nunca se sube y borra el original).
- Umbral de ahorro configurable (5%); validaciones de calidad antes de aceptar optimizado.
- Transparencia verificada; lossless para firma; EXIF/GPS no se copian a versiones optimizadas.
- Sharp sin caché de archivos para permitir limpieza inmediata de temporales en Windows; semáforo de concurrencia.
- Descarga/URL firmada admiten representación explícita; miniaturas endpoint dedicado; respuestas no exponen Object Keys.
- Eliminación/reconciliación cubren todas las representaciones; auditoría con métricas sin secretos.

## 13 bis. Decisiones y hallazgos S06

- **BFF obligatorio:** el navegador nunca recibe access/refresh tokens; toda llamada pasa por `/api/bff/*` con cookies HttpOnly y `X-Project-Id` inyectado desde el estado del panel. El cliente no puede elegir un proyecto ajeno sin que la API lo valide de todos modos.
- **JWT + `X-Project-Id`:** las rutas de archivos aceptan API Key (comportamiento ERP sin cambios) o JWT con header de proyecto y rol; los roles de proyecto se resuelven en el guard combinado y `GET /projects/:id` expone `project_role`.
- **Refresh seguro:** rotación en backend + deduplicación single-flight en el BFF por proceso y ventana de gracia de 60 s. Limitación: con varias instancias de Next.js sin sticky sessions, cada instancia mantiene su propio mapa; resolver en S08 (instancia única o almacén compartido/sticky).
- **CSRF por Host/X-Forwarded:** el origen esperado se calcula con `Host`/`X-Forwarded-Host` y `X-Forwarded-Proto`; en S08 el proxy inverso debe preservar estos encabezados y `COOKIE_SECURE=true`.
- **Laboratorio sin persistencia:** `PreviewStore` en memoria (TTL 10 min, 20 entradas, 128 MB, por proceso), `persisted:false`; `optimizeExperimental` comparte semáforo/cola/validaciones del motor S05; no crea filas ni objetos R2.
- **Alfa real:** `OptimizedRepresentation.hasAlpha` proviene de la validación Sharp; el laboratorio reporta el alfa real de salida (verificado con PNG alfa lossless).
- **Búsqueda y stats:** `search` es un filtro `contains` case-insensitive sobre `original_filename`; stats usa montos BigInt serializados como string y `net_savings_bytes = original_bytes - stored_bytes` (puede ser negativo si los originales retenidos/miniaturas superan el ahorro).
- **UI sin 404 evitables:** miniaturas solo se solicitan si existe variante `THUMBNAIL`; los archivos sin miniatura muestran icono.
- **Configuración de panel:** `API_INTERNAL_URL` y `COOKIE_SECURE` en `apps/web/.env.example` (copia local `apps/web/.env.local`; Next.js no lee `.env` raíz) y referenciados en `.env.example`; compose actualizado con variables S03/S05 (sin servicio web todavía; Docker del panel en S08).

## 13 ter. Decisiones y hallazgos S07

- **Evidencia antes que cambio de perfiles:** con dataset sintético, la recomendación es conservadora (mantener perfiles vigentes); las alternativas de mayor reducción quedan como candidatos para revisión humana con fotos reales. No se tocó `packages/shared/src/optimization.ts`.
- **`KEEP_ORIGINAL` vs almacenamiento físico:** retener el original incrementa el espacio físico frente al original solo (daño/entrega/comprobante/firma/catálogo/ficha); el beneficio es de descarga/visualización y valor documental. Cualquier cambio de retención es decisión de política, no de compresión.
- **QR no monotónico:** dos fallos en producto a 1600/q75-q80 y lecturas correctas en 1280 y 1920/2400; la validación con el lector real de ALTOSA y la revisión humana son obligatorias.
- **P95:** no se reporta con muestras < 20 (benchmarks de 3 repeticiones y concurrencia ≤15); en S08/VPS repetir con muestras ≥20.
- **Persistencia robusta:** reintentos acotados + logging de errores Prisma transitorios en la transacción post-subida; el fallo original no fue reproducible, pero no volvió a aparecer en la corrida final (10/10) ni en S05/S06.
- **PreviewStore:** seguro y acotado en proceso único; TTL perezoso y previews huérfanos por cancelación permanecen hasta TTL/desalojo; con réplicas en S08 se requiere revisión (sin Redis en S07).
- **Human-in-the-loop:** `visual_review.csv` se genera con 121 filas sin calificación; ninguna métrica asigna automáticamente calidad visual humana.
- **Artefactos pesados fuera de Git:** `notebooks/datasets/**` (medios), `notebooks/results/s07/visuals/` y `benchmark_inputs/` están ignorados; READMEs, notebook, CSV/JSON y gráficos se conservan.

## 13 quater. Decisiones y preparación S08

- **Reutilizar sin copiar identificadores:** se siguen las convenciones de Barbosa (red Traefik externa, labels TLS/Host, sin puertos internos, healthchecks/restart/TZ, `.env.production`), pero con nombres exclusivos `unyx-storage-*`, dos routers y middlewares propios. No se copiaron scripts heredados con rutas `/docker/unyx-workspace-enterprise` ni identificadores/credenciales.
- **Sin auto-migración ni auto-seed:** a diferencia de Barbosa, la API arranca solo; migraciones con Prisma CLI en contenedor one-off y bootstrap CLI compilado, explícito, con advisory lock y auditoría. Prisma CLI queda en dependencias de producción de la API para permitir el procedimiento dentro de la imagen.
- **Dos modalidades PostgreSQL:** Modalidad A (existente, preferida) con `DATABASE_URL` y un solo compose; Modalidad B (dedicado) con override `docker-compose.prod.db.yml` y volumen exclusivo. Nunca simultáneas ni puertos publicados.
- **Redes:** `unyx-storage-front` (web+API), `unyx-storage-back` (API+DB dedicada), externa `traefik`. El BFF usa `http://unyx-storage-api:4000`; la API se publica por Traefik en `storage-api` y la web en `storage`.
- **Seguridad de producción:** `COOKIE_SECURE=true` forzado en compose; Swagger deshabilitado por defecto en producción; `TRUST_PROXY` default `false` y admite IP/CIDR de Traefik (no confiar en cabeceras indiscriminadamente); cabeceras de seguridad en Next (sin HSTS) y HSTS/nosniff/frame/referrer en middlewares Traefik; Helmet en API; CORS exacto; `no-new-privileges`, usuario `node`, `/app/tmp`, logs rotados y límites de recursos configurables.
- **Next standalone condicional:** `output:"standalone"` solo con `NEXT_STANDALONE=true` (Docker). El build local Windows sin flag se mantiene; el standalone Linux no pudo validarse localmente por `EPERM` de symlinks en Windows y queda pendiente en VPS.
- **PostgreSQL contiene referencias R2:** nunca eliminar volumen/base/R2 en rollback de aplicación; rollback de BD es separado y usa respaldo previo. Sin respaldos automáticos/Ecuahosting.
- **Benchmarks S07 en Linux:** no ejecutar el benchmark de almacenamiento contra `unyx-storage-prod`; usar staging/`unyx-storage-dev` o solo laboratorio/matriz autorizado con flags que deshabilitan escrituras R2/limpieza.

## 14. Pendientes

- **Validación real en VPS (siguiente paso del administrador):** ejecutar `DEPLOYMENT.md` y el checklist de 22 puntos de `PRODUCTION_RUNBOOK.md`: build Linux/Alpine (Sharp/Argon2/Prisma/Next standalone), `docker compose config`, Traefik/red/entrypoint/certresolver reales, DNS/TLS, R2 `unyx-storage-prod`, Modalidad A o B, migraciones one-off, bootstrap, HTTPS, cookies, carga/descarga/optimización/laboratorio/integridad, recursos y persistencia. **No declarar S08 desplegada hasta entonces.**
- **Docker S01/S05/S06/S07/S08:** `docker compose` real, healthchecks, volúmenes, build Alpine; pendiente por ausencia de Docker en el host local.
- **Revisión humana S07:** fotografías/comprobantes reales autorizados, lector QR de ALTOSA y completar `visual_review.csv`; recomendación de perfiles sigue preliminar.
- **S09:** integración ERP ALTOSA real, decisión de compresión previa en navegador (no aplicar a evidencias/comprobantes/firmas sin política), política HEIC en dispositivo, PDF solo si se autoriza.
- Futuras: qpdf/Ghostscript si se autoriza; previews persistentes/distribuidos; CRUD de usuarios/miembros en panel; monitoreo multi-réplica; no implementados.

## 15. Documentación

Actualizados en S08: `docs/MASTER.md`, `docs/DEPLOYMENT.md` (nuevo), `docs/PRODUCTION_RUNBOOK.md` (nuevo), `docs/S08_BARBOSA_REFERENCE.md` (nuevo), `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/DEVELOPMENT.md`, `docs/CHANGELOG.md`, `docs/API.md`, `docs/OPTIMIZATION_LAB.md`, `docs/IMAGE_OPTIMIZATION.md`, `README.md`, `.env.example`, `.env.production.example`, `.gitignore`, `.dockerignore`. Historial S00–S04 conservado, S05 en secciones 4–13, S06 en 3 ter y S07 en 3 bis; S08 vigente en sección 3. Sin modificar Barbosa, `demos_unyx`, Traefik, ALTOSA, perfiles productivos ni sistemas remotos.

---

# Historial — S04 (conservado)

**S04 — API de almacenamiento enfocada en ALTOSA (2026-12-29).** 88/88 unitarias; 206 assertions integración HTTP + R2 real.

- Modelos `StoredFile`/`FileVariant` (migración `20261229170000_s04_stored_files_variants`); endpoints `/api/v1/files` (upload multipart, list, get, download streaming, signed-url, PATCH metadata, DELETE) y `/api/v1/storage/stats`; API Key + scopes.
- Validación MIME (`file-type` + PDF), extensión, declarado, allow-list, tamaño global/proyecto, cuota con `SELECT ... FOR UPDATE`, idempotencia `Idempotency-Key`, temporales, compensación, reconciliación `storage:reconcile`.
- Integración real S04: JPEG 903 B, PNG 160,819 B, WebP 246 B, PDF 329 B; SHA origen=destino; filtros/paginación; scopes; idempotencia; cuota concurrente (201+413); fallos R2 simulados; aislamiento; auditoría sin secretos; limpieza 7 objetos/324,922 B; bucket final 0.
- Dependencias `@fastify/multipart@10.1.10`, `file-type@22.4.0`; `docs/ALTOSA_INTEGRATION.md`.
- Problema corregido: cierre de conexión en rechazo temprano multipart (drenaje de `request.raw` en error handler).

---

# Historial — S03 (conservado)

**S03 — Proyectos, autenticación y API Keys (2026-12-29).** 76/76 unitarias; 287 assertions HTTP real.

- Modelos User/Project/ProjectMember/ApiKey/RefreshSession/AuditLog (`20261229163000_s03_auth_projects_api_keys`); Argon2id, JWT HS256 15 min + refresh opaco 7 días rotativo con hash SHA-256, `token_version`, logout, cambio de contraseña.
- API Keys por proyecto con prefijo público + HMAC-SHA-256, scopes, expiración, revocación, rotación (`revoke_old`), `last_used_at`.
- Guards/aislamiento multitenant; rol SUPER_ADMIN/ADMIN/VIEWER + OWNER/MANAGER/READER; estados ACTIVE/SUSPENDED/ARCHIVED; auditoría 21 acciones; rate limiting por login/refresh/admin/API Key.
- `admin:bootstrap` verificado; 287 assertions; datos: 6 usuarios `$argon2id$`, 2 proyectos, 7 API Keys, 66 audit logs.
- Docker S01 pendiente.

---

# Historial — S02 (conservado)

**S02 — Integración Cloudflare R2 mediante Node.js (2026-12-29).** 57/57 unitarias; integración real y benchmark.

- AWS SDK v3 `client-s3`, `lib-storage`, `s3-request-presigner` 3.1198.0; `R2StorageProvider` (upload PutObject/multipart, download stream, delete idempotente, exists, metadata, list paginado, signed GET/PUT 30–604800 s), mapper de errores, SHA-256 buffer/stream, readiness con `ListObjectsV2` maxKeys=1 y caché 5 s.
- Integración real: texto 157 B, PNG 160,819 B, PDF 329 B, signed GET/PUT 200, paginación 2 páginas/4 objetos, inexistente `OBJECT_NOT_FOUND`, multipart 12 MiB (ETag `-3`), SHA coincidentes; limpieza 24 objetos/64,919,253 B; bucket final 0.
- Benchmark Node (medianas subida/descarga s): 100KB 1.0057/0.5893; 500KB 0.7925/1.0667; 1MB 1.3041/1.0017; 5MB 5.1780/2.0740; 10MB 10.4752/3.2117.
- Readiness PostgreSQL+R2 real 200/503/200.

---

# Historial — S01 (conservado)

**S01 — Infraestructura local y backend base (2026-12-29).** 21/21 unitarias; PostgreSQL 16.16 nativo validado; Docker pendiente.

- Fastify modular, Zod, Pino con redacción, Prisma 6.19.3, `SystemSetting` (`20261229154000_init`), `/health`, `/ready`, `/api/v1/info`, `/docs`; Compose API + PostgreSQL 16, volumen `pgdata`, red `unyx-storage-net`, puertos `127.0.0.1:4000/5433`.

---

# Historial — S00 (conservado)

**S00 — Validación Cloudflare R2 con Python/boto3 (2026-12-29).** Notebook `UNYX_R2_Connection_Test.ipynb`, `notebooks/.venv` (Python 3.14.11); bucket vacío al finalizar.

- Conexión 200/0 objetos; texto 165 B (SHA OK); PNG 1280×720 8,405 B; URL firmada 300 s HTTP 200; PDF 43,921 B; inventario 8 objetos/17,444,107 B; limpieza confirmada `ELIMINAR`.
- Benchmark S00 subida/descarga s: 100KB 0.5311/0.6948; 500KB 0.8037/0.7706; 1MB 3.1316/1.3293; 5MB 8.3809/1.5581; 10MB 19.4949/3.2385.
