# Changelog — UNYX Storage

## S08 — 2026-12-29 — Preparación para despliegue manual (PREPARADA, no desplegada)

### Añadido

- `infrastructure/docker/api.Dockerfile` de producción (Node 24 Alpine multi-stage, prod deps filtradas, Prisma CLI para migraciones manuales, `USER node`, `/app/tmp`, healthcheck `/health`, CMD sin migraciones) y `infrastructure/docker/web.Dockerfile` (Next standalone, `USER node`, healthcheck `/login`).
- `docker-compose.prod.yml` (API + web; Modalidad A PostgreSQL existente; redes internas + Traefik externo; labels exclusivos; middlewares de seguridad; límites de recursos y logs rotados; sin puertos publicados) y `docker-compose.prod.db.yml` (override Modalidad B con PostgreSQL 16 dedicado y volumen exclusivo).
- `.env.production.example` con todas las variables reales, dominios, R2 `unyx-storage-prod`, Modalidades A/B, Traefik, límites, PreviewStore, recursos; sin secretos reales. `.gitignore`/`.dockerignore` actualizados.
- Bootstrap seguro compilado: `src/modules/auth/admin-bootstrap.ts` + `src/cli/bootstrap-admin.ts` (`dist/cli/bootstrap-admin.js`); requiere `--confirm`, funciona en producción, prompt oculto, advisory lock PostgreSQL, sin sobrescritura, auditoría `ADMIN_BOOTSTRAPPED`; script dev delega. `prisma` movido a dependencies de la API.
- API configurable S08: `TRUST_PROXY` (default false; true o IP/CIDR validada), `SWAGGER_ENABLED` (default `false` en producción), `PREVIEW_STORE_TTL_SECONDS`/`MAX_ENTRIES`/`MAX_TOTAL_BYTES`; rechazo de bucket dev en producción; `app.ts` aplica `trustProxy` y condiciona Swagger.
- Next config: `output:"standalone"` condicional con `NEXT_STANDALONE=true` + cabeceras de seguridad base (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- Documentación: `docs/DEPLOYMENT.md`, `docs/PRODUCTION_RUNBOOK.md`, `docs/S08_BARBOSA_REFERENCE.md`; actualización de MASTER, ARCHITECTURE, SECURITY, DEVELOPMENT, API, OPTIMIZATION_LAB, IMAGE_OPTIMIZATION, README.
- Pruebas S08: +7 (env/trustProxy/Swagger/PreviewStore/bucket prod; Swagger deshabilitado; bootstrap confirmación/validación) → **113/113** unitarias en 17 archivos; se preservan las 106 previas.

### Validación local realizada

- `pnpm typecheck`, `pnpm build` y `pnpm test` correctos; build web estándar local correcto.
- Validación estática de Compose (YAML, servicios, redes, labels Traefik exclusivos, límites, logs, sin puertos/Redis/Traefik duplicado), Dockerfiles, `.dockerignore` y `.env.production.example` contra `loadConfig` (production, Swagger off, bucket prod, preview store, temp `/app/tmp`).
- PostgreSQL 16 temporal: 4 migraciones aplicadas con comando de producción; CLI de bootstrap en `NODE_ENV=production` con `--confirm` creó SUPER_ADMIN + auditoría Argon2id; segunda ejecución rechazada; dos procesos concurrentes → 1 éxito + 1 rechazo y un solo SUPER_ADMIN/auditoría.
- Layout de producción API simulado localmente (`pnpm install --prod --filter @unyx/api...` + `prisma generate` + import de `dist/app.js`); smoke API producción: `/health` 200, `/api/v1/info` 200, `/docs`/`/docs/json`/`/api/v1/test/*` 404, CORS restrictivo, Helmet activo.
- **No validado:** Docker build/run real (Docker ausente), Linux Alpine Sharp/Argon2/Prisma/Next standalone (standalone Windows falla por `EPERM` de symlinks sin privilegios), Traefik/TLS/DNS/R2 productivo/volumen persistente/checklist VPS.

### Pendiente

- Ejecutar `docs/DEPLOYMENT.md` y checklist de `docs/PRODUCTION_RUNBOOK.md` en el VPS; S08 permanece **PREPARADA PARA DESPLIEGUE MANUAL**, no desplegada/validada.
- Revisión humana S07 con fotos reales y lector QR ALTOSA; S09 integración ERP ALTOSA.

## S07 — 2026-12-29 — Validación de calidad, compresión y rendimiento para ALTOSA

### Añadido

- Notebook reproducible `notebooks/UNYX_Storage_Quality_Benchmark.ipynb` (43 celdas, ejecutado contra API real/PostgreSQL/R2) + librería `notebooks/s07_benchmark_lib.py` + `notebooks/requirements.txt` actualizado.
- Dataset local documentado `notebooks/datasets/README.md` y `altosa/README.md` (medios ignorados por Git); fixtures sintéticos reproducibles y manifiesto; resultados sanitizados en `notebooks/results/s07/` (`summary.json`, CSVs, 6 gráficos; visuales/benchmark_inputs ignorados por Git).
- Matriz 5 fotos × 24 combinaciones (120/120 OK), SSIM/PSNR, QR con OpenCV, comparaciones visuales/crops 1:1 y `visual_review.csv` con 121 filas pendientes de calificación humana.
- Benchmarks de procesamiento (500 KB–10 MB), almacenamiento real en `unyx-storage-dev` (`ALTOSA-DEV-S07`, 10/10 cargas), transferencias (69 filas), concurrencia (1/2/5/10/15), consumo RSS/CPU/temporales, auditoría PreviewStore (13/13), reinicio de API, estabilidad, HEIC e idempotencia concurrente.
- Documento `docs/S07_QUALITY_PERFORMANCE_REPORT.md` y `docs/OPTIMIZATION_LAB.md`.
- Pruebas de regresión `apps/api/tests/prisma-errors.test.ts` (3) y helper `isRetryablePrismaTransactionError`.

### Corregido

- Fallo intermitente `500 STORAGE_PERSISTENCE_FAILED` al persistir metadatos tras subir la firma en una corrida S07: logging del error Prisma real vía `app.log`, transacción con `maxWait=5000 ms`/`timeout=10000 ms` y hasta 3 reintentos con backoff para códigos transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`); limpieza R2/estado FAILED/auditoría conservados en fallo final. Corrida final 10/10 cargas; sin recurrencia.
- Auditoría PreviewStore del notebook corregida (`client.add_member`); recomendaciones ajustadas a postura conservadora (mantener perfiles vigentes) sin modificar perfiles productivos.

### Resultados

- `pnpm typecheck`, `pnpm build`, `pnpm test` (**106/106** unitarias, 16 archivos) correctos.
- `test:s06:integration` (176 assertions) y `test:s05:integration` (160 assertions) re-aprobadas; limpieza R2 confirmada, bucket final 0.
- Notebook final sin errores de celda ni excepciones; escaneo de secretos: 0 coincidencias; bucket final 0 objetos; temporales API vacíos.
- Calidad (sintética): SSIM medio 0.9559, reducción mediana 78.65 %; firma lossless píxeles idénticos; QR 70/72 con 2 fallos no monotónicos; almacenamiento `OPTIMIZED_ONLY` 77.79 %/63.70 % físico; `KEEP_ORIGINAL` físico aumenta pero descarga baja 11.67–64.12 %.
- Concurrencia 15: 12 éxitos + 3×`503 OPTIMIZATION_BUSY`, 0×429, recuperación OK; RSS pico 161.86 MB → idle 103.72 MB; temporales pico 15/79.84 MB y 0 final.
- Idempotencia concurrente: 1×201 + 3×409 en curso → 1 archivo; replay con mismo ID y `Idempotency-Replayed: true`.

### Pendiente

- Revisión humana con fotografías/comprobantes reales autorizados y lector QR real de ALTOSA (recomendación preliminar).
- S08: VPS/HTTPS/`COOKIE_SECURE=true`, Docker/panel, proxy inverso, benchmarks Linux con P95 (n≥20), fallos R2/TLS reales, multi-instancia; S09 integración ERP ALTOSA y decisión de compresión previa/HEIC en dispositivo.
- Docker S01/S05/S06/S07 sigue pendiente (host sin Docker).

## S06 — 2026-12-29 — Panel administrativo básico y laboratorio desde el panel

### Añadido

- Panel Next.js 15.5.31 + React 19 en `apps/web`: login, dashboard, archivos, detalle, subida, laboratorio, proyectos, API Keys y configuración; UI Tailwind/Radix/TanStack Query/Recharts/Sonner.
- BFF `/api/bff/auth/login|logout`, `/api/bff/status` y `/api/bff/[...path]` con cookies HttpOnly, defensa CSRF por `Origin` (Host/X-Forwarded), refresh rotativo single-flight + ventana de gracia, bloqueo de rutas internas de auth y streaming de binarios.
- Acceso a archivos con JWT + `X-Project-Id` y roles `READER`/`MANAGER`/`OWNER` (`file-auth.ts`, `requireProjectHeaderRole`); `project_role` en `GET /api/v1/projects/:id`.
- Filtro `search` en `GET /api/v1/files`; stats ampliadas (`ready_file_count`, `optimized_file_count`, `original_bytes`, `primary_bytes`, `variant_bytes`, `net_savings_bytes`).
- `/api/v1/info` ampliado con `limits`, `supported_formats` y `optimization_profiles`.
- Laboratorio: `POST /api/v1/optimization/preview`, `GET …/:id/result?kind=optimized|thumbnail`, `DELETE …/:id`; `PreviewStore` en memoria (TTL 10 min, 20 entradas, 128 MB); `optimizeExperimental`; `optimized.has_alpha` real; rechazo de animados; sin persistencia en R2/BD.
- Variables de panel `API_INTERNAL_URL`, `COOKIE_SECURE` documentadas en `apps/web/.env.example` (y como referencia en `.env.example` raíz); `docker-compose.yml` con variables S03/S05 de API (validación Docker pendiente).
- Pruebas: 3 unitarias nuevas (animado, timeout, cola llena) → **103/103**; script `test:s06:integration` (**176 assertions** reales HTTP + PostgreSQL + R2); validación BFF por HTTP y E2E Chrome headless (**25 verificaciones**, 16 capturas).
- Documentación: `docs/IMAGE_OPTIMIZATION.md`, capturas en `docs/screenshots/s06/`, actualización de MASTER/ARCHITECTURE/API/DEVELOPMENT/SECURITY/README/ALTOSA_INTEGRATION.

### Cambiado

- `FileThumbnail` solo solicita miniatura cuando existe variante `THUMBNAIL` (evita 404 evitables).
- CORS de API permite `X-Project-Id` e `Idempotency-Key`.
- Root `pnpm build` y `pnpm typecheck` incluyen `@unyx/web`.
- `rejectCrossOrigin` del BFF usa `Host`/`X-Forwarded-*` en lugar del origen interno de `request.url`.
- `OptimizedRepresentation` incluye `hasAlpha` real de la salida Sharp.

### Resultados

- `pnpm --filter @unyx/shared build`, typechecks y build de API/web correctos.
- Integración S06: 176 assertions; bucket final 0 tras limpieza confirmada (`ELIMINAR`); 0 objetos nuevos durante todo el flujo de laboratorio; temporales vacíos.
- E2E: 25 verificaciones; 0 errores de consola, 0 excepciones, 0 fallos de red; únicos logs de error esperados: `401 /api/bff/auth/me` sin sesión y `415` del animado rechazado.
- BFF: refresh concurrente (4 peticiones) exitoso; rotación de refresh; logout y protección de rutas verificados.

### Pendiente

- Validación Docker S01/S05/S06 (host sin Docker); servicio Docker del panel y Traefik en S08.
- S07 calidad perceptual/rendimiento/carga; S08 VPS/HTTPS/`COOKIE_SECURE=true`; S09 integración ERP ALTOSA.

## S05 — 2026-12-29 — Compresión y optimización de imágenes para ALTOSA

### Añadido

- Dependencia `sharp@0.35.6` (win32-x64, linux-x64, linuxmusl-x64 en lockfile).
- Módulo `apps/api/src/modules/optimization/` (tipos, perfiles, servicio, procesador Sharp, validación de calidad, métricas, índice).
- Perfiles ALTOSA: `product_image`, `warehouse_evidence`, `damage_evidence`, `delivery_photo`, `payment_receipt`, `delivery_signature`, `thumbnail`, `general_document`, `invoice`, `credit_document`, `technical_sheet`, `catalog`, `original`.
- Migración `20261229173000_s05_image_optimization`: campos de optimización, dimensiones, `stored_physical_bytes`, `original_retained`, `primary_representation`, `optimization_status`, `retention_policy`, `processing_time_ms`, `optimization_error`; backfill S04 verificado.
- Estados de optimización `NOT_REQUIRED`, `OPTIMIZED`, `SKIPPED_NO_BENEFIT`, `FALLBACK_ORIGINAL`, `FAILED`.
- Descarga por representación (`?representation=primary|original|optimized|thumbnail`), endpoint `GET /api/v1/files/:id/thumbnail`, y `representation` opcional en signed-url.
- Contratos S05 actualizados en `packages/shared/src/optimization.ts`.
- 12 pruebas unitarias nuevas (`optimization-engine.test.ts`), total 100/100.
- Script `test:s05:integration` (160 assertions reales HTTP + R2 + PostgreSQL 16).

### Cambiado

- `StoredFile` representa la representación principal (ORIGINAL u OPTIMIZED); `FileVariant` contiene solo original retenido y miniatura.
- `POST /api/v1/files` integra Sharp según categoría; PDF/categorías desconocidas ORIGINAL_ONLY.
- Cuota y estadísticas usan `stored_physical_bytes` (principal + original retenido + miniatura).
- Eliminación y reconciliación borran principal + variantes.
- `sharp.cache({ files: 0 })` y reintentos de borrado para limpieza de temporales en Windows.
- `test:s04:integration` usa umbral 100 para preservar el contrato histórico sin transformación; sigue pasando (206 assertions).
- `OPTIMIZATION_MIN_SAVING_PERCENT=5` en configuración; documentación actualizada conservando historial S00–S04.

### Resultados

- `pnpm build`, `pnpm typecheck`, `pnpm test`: 100/100 pruebas.
- Integración S05: product_image 419,668→178,094 B WebP + thumbnail 19,046 B; delivery_photo 258,985→107,414 B (EXIF corregido 900×1200) + original retenido; warehouse 4,829,838→142,302 B; signature 751,771→2,732 B lossless con alpha; PDF original 329 B; desconocida ORIGINAL_ONLY; SKIPPED_NO_BENEFIT; fallo R2 FAILED sin huérfanos; idempotencia; cuota física; stats; aislamiento; delete de variantes; auditoría sin secretos; 12 objetos/2,497,149 B limpiados; bucket final 0.
- Regresión S04: 206 assertions; bucket final 0.
- Migración S05 aplicada con backfill de fila S04 verificada.

### Pendiente

- Validación Docker S01/S05 (build Alpine Sharp).
- S06 panel básico, S07 laboratorio de calidad, S08 VPS/seguridad, S09 integración ALTOSA.

## S04 — 2026-12-29 — API de almacenamiento enfocada en ALTOSA

- StoredFile/FileVariant, multipart, validación MIME/tamaño/cuota, idempotencia, SHA-256, streaming, signed-url, metadata, delete recuperable, stats; 88/88 unitarias; 206 assertions; bucket final vacío; `docs/ALTOSA_INTEGRATION.md`.

## S03 — 2026-12-29 — Proyectos, autenticación y API Keys

- User/Project/ProjectMember/ApiKey/RefreshSession/AuditLog; Argon2id, JWT, refresh rotativo, API Keys HMAC con scopes, aislamiento y auditoría; 76/76 unitarias; 287 assertions.

## S02 — 2026-12-29 — Integración Cloudflare R2 mediante Node.js

- AWS SDK v3; R2StorageProvider; errores; SHA-256; readiness con caché; 57/57 unitarias; integración real y benchmark; bucket final vacío.

## S01 — 2026-12-29 — Infraestructura local y backend base

- Fastify modular, Zod, Pino, Prisma 6.19.3, Compose API + PostgreSQL 16, Swagger, 21 pruebas; PostgreSQL 16 nativo validado; Docker pendiente.

## S00 — 2026-12-29 — Validación de Cloudflare R2

- Notebook `UNYX_R2_Connection_Test.ipynb`, `requirements.txt`; conexión, texto, PNG, PDF, SHA-256, URL firmada, inventario, benchmark y limpieza controlada.
