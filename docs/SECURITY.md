# Seguridad — UNYX Storage

Documento vivo. Refleja controles implementados hasta S06 y riesgos/pendientes.

## Implementado en S06 (panel y laboratorio)

- **Sesión fuera del navegador:** el panel nunca guarda ni recibe access/refresh tokens en JavaScript; el login del BFF guarda cookies `HttpOnly`, `SameSite=Lax`, `path=/` (access) y `path=/api/bff` (refresh), con `Secure` cuando `COOKIE_SECURE=true` (obligatorio en HTTPS/S08).
- **BFF como único punto de acceso del navegador:** `/api/bff/[...path]` inyecta `Authorization`, reenvía solo encabezados permitidos (`X-Project-Id`, `Idempotency-Key`, `If-None-Match`, etc.), filtra encabezados de respuesta y bloquea `auth/login|logout|refresh` en el catch-all. No hay CORS abierto para la API desde el navegador.
- **CSRF:** mutaciones con `Origin` se rechazan (`403 CSRF_REJECTED`) si no coinciden con el origen esperado derivado de `X-Forwarded-Host`/`Host` + `X-Forwarded-Proto`/URL. En S08 el proxy inverso debe preservar `Host`/`X-Forwarded-*`; no se permite confiar en `Origin` ausente para navegadores (los clientes sin Origin son CLI/pruebas).
- **Refresh rotativo con deduplicación:** single-flight por proceso + ventana de gracia de 60 s (máx. 100 tokens recientes) evita que peticiones concurrentes con el mismo refresh invaliden la sesión. Si el refresh falla, se limpian cookies y se responde `401 SESSION_EXPIRED`. Limitación: el mapa es por proceso; con varias réplicas S08 requiere sticky sessions o almacén compartido.
- **Control de acceso a archivos:** API Key (scopes, proyecto derivado de la clave) o JWT + `X-Project-Id` con rol `READER`/`MANAGER`/`OWNER`; sin header → `400 PROJECT_ID_REQUIRED`; sin membresía → `403 PROJECT_ACCESS_DENIED`; el header `X-Project-Id` no altera el proyecto de una API Key. Escrituras exigen `MANAGER`/`OWNER` y proyecto activo; eliminación de archivos exige `OWNER` activo.
- **Laboratorio restringido:** solo JWT + `X-Project-Id` MANAGER/OWNER en proyecto activo (API Key → `401 AUTH_REQUIRED`); rate limit admin; preview ligado a `userId` + `projectId` del creador (`404 PREVIEW_NOT_FOUND` para otros usuarios del mismo proyecto; `403 PROJECT_ACCESS_DENIED` con proyecto sin membresía).
- **Laboratorio sin persistencia:** no crea `StoredFile`/`FileVariant`/objetos R2; `PreviewStore` en memoria (TTL 10 min, 20 entradas, 128 MB) con desalojo y borrado idempotente; sin disco.
- **Endurecimiento Sharp:** `MAX_IMAGE_PIXELS=40M`, `limitInputPixels`, timeout `OPTIMIZATION_TIMEOUT_SECONDS=30`, semáforo `MAX_PROCESSING_CONCURRENCY=2` con cola acotada `MAX_PROCESSING_QUEUE=10` (`503 OPTIMIZATION_BUSY`), `sharp.cache({ files: 0, items: 0, memory: 64 })`, `sharp.concurrency(1)`.
- **Rechazos:** WebP/GIF animados (`pages>1`) → `415 ANIMATED_IMAGE_UNSUPPORTED` (no se procesa el primer frame); PDF en laboratorio → `415 UNSUPPORTED_MEDIA_TYPE`; HEIC/HEIF no habilitado; salida validada (dimensiones, aspecto, transparencia real, no ampliación).
- **Metadatos y alfa:** `has_alpha` del laboratorio refleja la salida real de Sharp; las versiones optimizadas no copian EXIF/GPS.
- **Panel:** sin registro público; cambio de contraseña revoca sesiones y redirige a login; roles/estado del proyecto reflejados en UI y revalidados siempre en la API; secretos de API Keys se muestran una sola vez y no se incluyen en capturas.

## Implementado en S08 (preparación de producción; pendiente validación en VPS)

- **Cookies de producción:** `docker-compose.prod.yml` fuerza `COOKIE_SECURE:"true"` en el contenedor web y `.env.production.example` exige HTTPS; cookies del BFF siguen siendo `HttpOnly`/`SameSite=Lax` (access path `/`, refresh path `/api/bff`). El CSRF del BFF valida `Origin` contra `Host`/`X-Forwarded-Host` + `X-Forwarded-Proto`; Traefik debe preservar el host público (verificar en VPS).
- **Trust proxy acotado:** `TRUST_PROXY` por defecto `false`; acepta `true`, una IP o lista IP/CIDR (validada); no se confía indiscriminadamente en `X-Forwarded-*`. En el VPS configurar la IP/CIDR real de Traefik verificada o dejar `false` (el rate limit se agrupa por IP de Traefik, más seguro que confiar en cabeceras arbitrarias). Se rechazan valores inválidos al iniciar.
- **Swagger protegido:** `SWAGGER_ENABLED` es `false` por defecto en `NODE_ENV=production` (override explícito posible, no recomendado sin restricción en Traefik); `/docs`, `/docs/json` y rutas `/api/v1/test/*` responden 404 en producción (verificado en smoke local).
- **Bootstrap administrativo seguro:** CLI compilado (`apps/api/dist/cli/bootstrap-admin.js`) sin endpoint público; requiere `--confirm` explícito; funciona en producción; contraseña nunca por argumento ni impresa (prompt oculto; `ADMIN_PASSWORD` solo opcional en entorno no interactivo); valida correo y contraseña 12–128; `pg_advisory_xact_lock` serializa ejecuciones concurrentes; rechaza si ya existe `SUPER_ADMIN` o el correo; auditoría `ADMIN_BOOTSTRAPPED`; errores sin detalles sensibles. Probado localmente con ejecución concurrente (1 éxito, 1 rechazo) y sin sobrescritura.
- **Contenedores de producción:** Dockerfiles multi-stage Node 24 Alpine, usuarios `node` no root, `openssl` (Prisma) y `libc6-compat` (Next), healthchecks, `init: true`, `stop_grace_period`, `no-new-privileges`, límites de CPU/RAM configurables, logs `json-file` rotados, temporal `/app/tmp` con permisos de `node`; compose sin puertos publicados (solo Traefik), sin Redis/MinIO/Cloudinary/Traefik duplicado; una réplica de API y web. API no ejecuta migraciones ni seed al arrancar; Prisma CLI incluido para one-off manual.
- **Separación de entornos R2:** el código rechaza `R2_BUCKET_NAME=unyx-storage-dev` cuando `NODE_ENV=production`; `.env.production.example` usa `unyx-storage-prod`; R2 productivo debe ser bucket privado con credenciales S3 limitadas al bucket; no se reutilizan credenciales de desarrollo.
- **Cabeceras y CORS:** Next añade `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; Traefik añade HSTS (1 año, includeSubdomains, force), nosniff, frameDeny, XSS y referrerPolicy en routers exclusivos de UNYX Storage; Helmet en API; CORS limitado a `https://storage.unyxsolutions.com` (rechaza orígenes ajenos; verificado localmente). No se modifica configuración global de Traefik.
- **Secretos/archivos:** `.env.production` ignorado por Git y Docker; `.dockerignore` excluye `.env*`, notebooks, datasets, resultados, docs, tests, scripts, backups; `.env.production.example` sin credenciales reales ni `ADMIN_PASSWORD`. No se copiaron secretos de Barbosa.
- **PreviewStore configurable:** `PREVIEW_STORE_TTL_SECONDS` (10–3600, default 600), `PREVIEW_STORE_MAX_ENTRIES` (default 20), `PREVIEW_STORE_MAX_TOTAL_BYTES` (default 128 MB) con validación; sigue siendo memoria por proceso, sin Redis.
- **Dependencias de imagen:** lockfile contiene `@img/sharp-linuxmusl-x64` y `@node-rs/argon2-linux-x64-musl`; el layout de producción de la API se validó localmente (instalación prod filtrada + `prisma generate` + import de `dist/app.js`), pero **el build/ejecución Linux Alpine real está pendiente de validar en el VPS**.

## Implementado en S07 (validación y endurecimiento)

- **Persistencia post-subida robusta:** la transacción Prisma que marca `READY` y crea variantes ahora registra en logs estructurados el error real (nombre/código/mensaje, `request_id`, `file_id`) sin secretos, usa `maxWait=5000 ms`/`timeout=10000 ms` y reintenta hasta 3 veces con backoff solo errores transitorios (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, `P2028`, `P2034`/mensajes equivalentes). Cualquier fallo final mantiene limpieza de objetos R2, estado `FAILED`, auditoría y respuesta `500 STORAGE_PERSISTENCE_FAILED`. Corregido tras observar un fallo intermitente en S07; 3 pruebas de regresión.
- **Evidencia sanitizada:** notebook y resultados S07 escaneados: 0 coincidencias de API Keys, tokens Bearer, contraseñas, cookies, URLs firmadas u objetos R2. Las URLs firmadas solo se usan en memoria para medir descarga; nunca se persisten.
- **Datos de prueba:** dataset local 100 % sintético/ficticio en la corrida S07; sin fotos ni datos de clientes/ALTOSA real. `notebooks/datasets/**` (medios), `visuals/` y `benchmark_inputs/` están ignorados por Git; los READMEs explican el uso de fotografías reales autorizadas sin datos personales innecesarios.
- **Concurrencia y recursos controlados:** pruebas incrementales 1/2/5/10/15 con umbral de seguridad de RSS; sin pruebas ilimitadas; la cola acotada rechazó con `503 OPTIMIZATION_BUSY` al saturarse; temporales pico acotados (15 archivos/79.8 MB) y limpiados a 0; RSS pico 161.86 MB con retorno idle 103.72 MB. Resultados del host Windows no extrapolables al VPS.
- **PreviewStore auditado:** 13/13 checks (20 entradas con desalojo, 128 MB/TTL 10 min en arnés interno, aislamiento 404 por usuario/proyecto, borrado idempotente, sin R2, pérdida tras reinicio, temporales 0). Limitaciones aceptadas y acotadas: memoria por proceso, TTL con limpieza perezosa, preview huérfano por cancelación hasta TTL/desalojo. Sin Redis ni almacenamiento distribuido.
- **Estabilidad:** corruptos/HEIC/PDF/píxeles excesivos rechazados controladamente; cancelación de cliente con limpieza de temporales y recuperación observadas; idempotencia concurrente con 1 solo archivo (3×409 en curso, replay posterior con mismo ID). La cancelación HTTP del cliente **no** se asume como cancelación de Sharp; el handler puede continuar y el preview queda acotado.
- **Riesgo de compresión previa en cliente:** documentado, no implementado; no aplicar a comprobantes, firmas, evidencias sensibles ni documentos sin política expresa; Sharp sigue siendo la optimización definitiva y trazable.
- **Recomendaciones de perfiles:** no se modificó ningún perfil productivo; recomendación preliminar sujeta a revisión humana con fotos reales. La revisión humana no se sustituye por SSIM/PSNR ni por QR automático.

## Implementado en S05 (vigente)

- Sharp con límites de píxeles, `failOn: "error"` (vía `sequentialRead`/validaciones), sin transformaciones peligrosas (sin ampliación, recorte, filtros estéticos ni IA), orientación EXIF corregida, normalización sRGB, WebP con calidad controlada, lossless para firmas.
- Privacidad de metadatos: versiones optimizadas sin EXIF/GPS; original retenido solo cuando la política lo exige.
- Validación de calidad: salida decodificable, dimensiones esperadas ±1 px, sin ampliación, ≤ máximo del perfil, aspecto dentro de 2 %, transparencia preservada (`TRANSPARENCY_LOST`), ahorro mínimo 5 % configurable.
- Políticas no manipulables por el cliente: la categoría determina perfil y política; PDF/desconocido `ORIGINAL_ONLY`; sin objetos redundantes en skip/fallback.
- Temporales limpiados en `finally` (carga y laboratorio); Sharp sin caché de archivos; verificado directorio vacío.
- Cuota física real con `SELECT … FOR UPDATE`; eliminación/reconciliación cubren principal y variantes.
- Respuestas sin Object Keys/bucket/storage provider; URL firmadas 30–604800 s, no almacenadas ni auditadas.
- Auditoría de `FILE_UPLOADED` con perfil, política, estado, tamaños físico/principal, `compression_percent`, `processing_time_ms` y error de fallback; sin secretos, URLs firmadas ni Object Keys.
- Fallos parciales: si falla la optimización tras inspeccionar, el archivo queda `READY` con `FALLBACK_ORIGINAL` + `optimization_error` sin objetos redundantes; si falla R2, compensación deja el archivo `FAILED` sin huérfanos.
- Reconciliación multiclave (`keySet`) para principal + variantes.

### Revisión de consumo y límites (S05/S06)

- **Memoria/caché:** Sharp acotado a 64 MB de caché y sin caché de archivos/operaciones; `MAX_IMAGE_PIXELS` limita decodificación (aproximadamente 40M × 4 canales ≈ 160 MB por imagen en el peor caso) y el semáforo limita tareas concurrentes (2) + cola (10).
- **Liberación de recursos:** buffers/temporales se liberan en `finally`; previews expiran por TTL o se eliminan; `PreviewStore` acota entradas y bytes.
- **Medido parcialmente en S07:** RSS/CPU de proceso, temporales, latencia hasta 15 concurrentes, idempotencia concurrente, píxeles excesivos (45 MP) y PreviewStore. Siguen pendientes benchmarks sostenidos en VPS Linux con muestras ≥20 (P95), fallo real de R2/TLS inyectado, timeout real de 30 s y cargas prolongadas; no se afirma un SLA de rendimiento.

## Implementado en S01–S04 (vigente)

- API Keys con HMAC-SHA-256, scopes, expiración, revocación y rotación; proyecto derivado de la clave; aislamiento multitenant y roles.
- JWT HS256 15 min + refresh opaco 7 días con hash SHA-256 y `token_version`; Argon2id; rate limiting.
- Validación MIME por contenido (`file-type` + PDF), MIME declarado, extensión, allow-list; rechazo de SVG/HTML/ejecutables/comprimidos/HEIC.
- Temporales controlados con límite en streaming; idempotencia por proyecto; compensación R2/PostgreSQL; auditoría sin secretos; Pino con redacción.

## Limitaciones y riesgos

- La detección MIME y la validación Sharp **no** sustituyen un análisis antimalware; se recomienda antivirus en el ERP para archivos externos.
- HEIC/HEIF no habilitado; PDF no se modifica (qpdf/Ghostscript no instalados); animados rechazados.
- La calidad perceptual de perfiles se validará con fotografías reales en S07 (SSIM/inspección visual); WebP con pérdida no conserva exactamente toda la información visual.
- Rate limiting y single-flight del BFF están en memoria; escalado horizontal requiere almacén compartido o sticky sessions (S08).
- `PreviewStore` es por proceso; con varias réplicas un preview creado en una instancia no se lee en otra.
- Cookies `Secure`, HSTS, CSP estricta, TLS/Traefik y hardening del VPS están pendientes en S08; en local `COOKIE_SECURE=false` solo es aceptable sobre HTTP localhost.
- Build Docker Alpine con Sharp (`@img/sharp-linuxmusl-x64`) y servicio web Docker pendientes de validar por ausencia de Docker.
- Bucket R2 debe permanecer privado; no se permite acceso público ni PUT directo público.
- MFA, recuperación de contraseña y bloqueo de cuenta más allá del rate limit no están implementados en S06.

## Pendiente (validación VPS S08 / S09)

- **Validación real en VPS:** build Linux/Alpine (Sharp, Argon2, Prisma, Next standalone), `docker compose config`, Traefik real (red/entrypoint/certresolver/redirect HTTPS), TLS/DNS, R2 `unyx-storage-prod`, PostgreSQL Modalidad A/B, migraciones manuales, bootstrap, cookies seguras, checklist de 22 puntos, rate limiting con `TRUST_PROXY` real, monitoreo y persistencia. Hasta entonces S08 es **PREPARADA PARA DESPLIEGUE MANUAL**, no validada en producción.
- Revisión humana con fotografías/comprobantes reales autorizados y validación QR con el lector real de ALTOSA; la recomendación S07 es preliminar.
- Pruebas de carga/P95 con muestras ≥20 en Linux, fallos R2/TLS reales y revisión multi-instancia de rate limiting/single-flight/PreviewStore (actualmente por proceso).
- S09: integración ERP ALTOSA, política de compresión previa en navegador y alternativa HEIC en dispositivo.
- Procesamiento PDF opcional si se autoriza en fases posteriores.
