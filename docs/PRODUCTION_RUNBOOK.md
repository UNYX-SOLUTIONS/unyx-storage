# Runbook de producción — UNYX Storage

> **Estado S08: PREPARADA PARA DESPLIEGUE MANUAL.** Este runbook está preparado pero sus pasos **no se ejecutaron en el VPS ni contra Traefik real**. Docker no estaba disponible en el host de preparación. No declarar el despliegue validado hasta completar el checklist en el VPS.

Convenciones de referencia: [`S08_BARBOSA_REFERENCE.md`](S08_BARBOSA_REFERENCE.md). Despliegue inicial paso a paso: [`DEPLOYMENT.md`](DEPLOYMENT.md).

## 1. Identificadores de producción

| Recurso | Valor / configuración |
|---|---|
| Proyecto Compose | `unyx-storage` |
| Contenedores | `unyx-storage-api`, `unyx-storage-web`, `unyx-storage-db` (solo Modalidad B) |
| Redes | Internas `unyx-storage-front`, `unyx-storage-back`; externa `${TRAEFIK_NETWORK:-traefik}` |
| Volumen DB dedicada | `unyx-storage-postgres-data` |
| Routers Traefik | `unyx-storage-web` (puerto 3000), `unyx-storage-api` (puerto 4000) |
| Middlewares seguridad | `unyx-storage-web-security`, `unyx-storage-api-security` |
| Dominios por defecto | `storage.unyxsolutions.com`, `storage-api.unyxsolutions.com` (configurables) |
| Bucket producción | `unyx-storage-prod` (privado; nunca `unyx-storage-dev`) |
| Imágenes | `unyx-storage-api:${UNYX_STORAGE_IMAGE_TAG}`, `unyx-storage-web:${UNYX_STORAGE_IMAGE_TAG}` |
| Archivo entorno | `/docker/unyx-storage/.env.production` (chmod 600, fuera de Git/Docker) |

Para **Modalidad B (PostgreSQL dedicado)** añadir siempre `-f docker-compose.prod.db.yml` a los comandos `docker compose`. En **Modalidad A (PostgreSQL existente)** usar solo `-f docker-compose.prod.yml`. No mezclar ambas.

## 2. Operación diaria

```bash
cd /docker/unyx-storage

# Estado (Modalidad A; en B añadir -f docker-compose.prod.db.yml)
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker inspect --format '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' unyx-storage-api unyx-storage-web
# Modalidad B:
docker inspect --format '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' unyx-storage-db

# Logs con rotación json-file (10m × 3)
docker logs --tail 100 -f unyx-storage-api
docker logs --tail 100 -f unyx-storage-web
# Modalidad B:
docker logs --tail 100 -f unyx-storage-db

# Salud y dependencias
curl -fsS https://storage-api.unyxsolutions.com/health
curl -fsS https://storage-api.unyxsolutions.com/ready
curl -fsS https://storage-api.unyxsolutions.com/api/v1/info

# Recursos del contenedor API (ajustar límites en .env.production si es necesario)
docker stats --no-stream unyx-storage-api unyx-storage-web
```

- La API no expone `/docs` ni rutas `/api/v1/test/*` en producción (`SWAGGER_ENABLED=false`). No habilitar Swagger sin restringirlo en Traefik.
- El directorio temporal de la API (`/app/tmp`, `UPLOAD_TEMP_DIR=/app/tmp`) se limpia en cada solicitud; verificar que no queden archivos ante errores repetidos.
- `PreviewStore` es memoria por proceso; límites configurables en `.env.production` (`PREVIEW_STORE_TTL_SECONDS=600`, `PREVIEW_STORE_MAX_ENTRIES=20`, `PREVIEW_STORE_MAX_TOTAL_BYTES=134217728`). La API corre con una sola réplica; un reinicio descarta previews temporales (no hay archivos persistidos por el laboratorio).
- No ejecutar `docker system prune`, `docker compose down -v` ni eliminar volúmenes. No hay respaldos automáticos hacia Ecuahosting; los respaldos de PostgreSQL son responsabilidad del administrador.

## 3. Importancia de PostgreSQL y R2

PostgreSQL contiene la fuente de verdad de archivos (`stored_files`: `object_key`, `bucket`, `stored_sha256`), variantes (`file_variants`), usuarios, proyectos, API Keys, sesiones y auditoría. **Cloudflare R2 contiene los bytes; PostgreSQL contiene las referencias.** Perder la base o el bucket rompe la relación archivo-objeto.

- En Modalidad B: respaldar el volumen/base manualmente antes de cada actualización:

```bash
mkdir -p backups/postgres
docker exec unyx-storage-db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "backups/postgres/unyx_storage_$(date +%Y%m%d_%H%M%S).dump"
chmod 600 backups/postgres/*.dump
```

- En Modalidad A: coordinar con el DBA el respaldo de la base exclusiva según la política existente del VPS. No crear respaldos automáticos hacia Ecuahosting.
- El bucket `unyx-storage-prod` es privado y no debe vaciarse ni cambiarse de credenciales sin actualizar `.env.production`. No habilitar acceso público.
- Ante un rollback de aplicación, **no** borrar el volumen ni la base: las migraciones son hacia adelante y la app anterior puede seguir leyendo si el esquema es compatible. Si una migración es incompatible, restaurar el respaldo de PostgreSQL (con la app detenida) antes de levantar la versión anterior.

## 4. Actualización controlada

1. **Registrar versión actual y respaldar PostgreSQL** (Modalidad B con el comando de la sección 3; Modalidad A mediante DBA). Anotar `UNYX_STORAGE_IMAGE_TAG` actual de `.env.production`.
2. **Transferir/actualizar código autorizado** en `/docker/unyx-storage` (git pull/copia controlada). Revisar `git status` y cambios; nunca incluir `.env.production`.
3. **Asignar una nueva etiqueta de imagen** en `.env.production`, por ejemplo `UNYX_STORAGE_IMAGE_TAG=2026-12-30-01` (facilita rollback de imágenes).
4. **Validar Compose y construir**:

```bash
cd /docker/unyx-storage
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml config > /dev/null
docker compose --env-file .env.production -f docker-compose.prod.yml build
# Modalidad B: añadir -f docker-compose.prod.db.yml en ambos comandos
```

5. **Aplicar migraciones una sola vez** (contenedor one-off; no automático al arrancar):

```bash
# Modalidad A (en B añadir -f docker-compose.prod.db.yml)
docker compose --env-file .env.production -f docker-compose.prod.yml \
  run --rm --no-deps unyx-storage-api \
  node apps/api/node_modules/prisma/build/index.js migrate deploy \
  --schema apps/api/prisma/schema.prisma
```

   Si falla una migración: no continuar, no usar `migrate reset`, revisar logs y restaurar respaldo si corresponde.

6. **Actualizar contenedores** (sin recrear PostgreSQL dedicado innecesariamente; Compose solo recreará lo cambiado):

```bash
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
# Modalidad B
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml up -d
```

7. **Verificar** salud, `/ready`, HTTPS, login, carga/descarga de humo y logs. Si algo falla, evaluar rollback (sección 5). No ejecutar pruebas destructivas ni borrar datos.

## 5. Rollback

### Rollback de aplicación (sin borrar datos)

```bash
cd /docker/unyx-storage
# Opción A: etiqueta de imagen anterior previamente construida en el VPS
#   editar .env.production → UNYX_STORAGE_IMAGE_TAG=<tag-anterior>
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --no-build
# Modalidad B: añadir -f docker-compose.prod.db.yml

# Opción B: volver a un commit/tag anterior y reconstruir
git checkout <commit-o-tag-anterior>
docker compose --env-file .env.production -f docker-compose.prod.yml build
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

- El rollback de aplicación **no revierte migraciones**. Prisma no ejecuta migraciones `down` automáticas. Si el esquema nuevo es incompatible con la versión anterior, se requiere restauración de base de datos (siguiente punto).
- No usar `docker compose down -v`, no eliminar `unyx-storage-postgres-data`, no usar `docker system prune`. Un `docker compose stop`/`up -d` conserva volúmenes y datos.
- R2 no se toca en rollback de aplicación.

### Rollback de base de datos (separado, con cuidado)

1. Detener web y API (`docker compose ... stop unyx-storage-web unyx-storage-api`).
2. Modalidad B: restaurar el dump con `pg_restore` en un procedimiento controlado (idealmente con base recreada y stack detenido); Modalidad A: restaurar mediante el DBA. No restaurar sobre una base en uso.
3. Desplegar la versión de aplicación correspondiente al respaldo y verificar `/ready` y archivos existentes.
4. Verificar coherencia con R2: los objetos del bucket productivo referenciados por el respaldo deben seguir existiendo. **Nunca vaciar R2 durante un rollback.**

## 6. Checklist de validación posterior al despliegue (VPS)

> **Estado actual: PENDIENTE DE EJECUCIÓN EN VPS.** Ninguno de estos puntos debe marcarse como aprobado hasta ejecutarlo realmente en el VPS con el stack productivo.

| # | Comprobación | Cómo verificar | Estado S08 |
|---:|---|---|---|
| 1 | Contenedores saludables | `docker compose ... ps` y `docker inspect` → `healthy` en API, web y DB dedicada | Pendiente VPS |
| 2 | HTTPS válido | Navegador/`curl` sin errores TLS en ambos dominios; certificado vigente | Pendiente VPS |
| 3 | `GET /health` | `curl -fsS https://storage-api.unyxsolutions.com/health` → `status=ok` | Pendiente VPS |
| 4 | `GET /ready` | `curl -fsS .../ready` → `status=ready`, database `up`, storage `up` (R2 prod) | Pendiente VPS |
| 5 | `GET /api/v1/info` | `curl -fsS .../api/v1/info` → `environment=production`, límites y perfiles sin secretos | Pendiente VPS |
| 6 | Login administrativo | Acceso a `https://storage.unyxsolutions.com/login` con SUPER_ADMIN del bootstrap | Pendiente VPS |
| 7 | Cookies seguras | DevTools: `unyx_access`/`unyx_refresh` HttpOnly, Secure, SameSite=Lax; sin tokens en JS/localStorage | Pendiente VPS |
| 8 | Dashboard | `/dashboard` muestra métricas reales, estado PostgreSQL/R2 y proyecto ALTOSA | Pendiente VPS |
| 9 | Carga JPEG | Subir JPEG de prueba autorizado; estado `READY` | Pendiente VPS |
| 10 | Optimización WebP | Archivo resultante `image/webp`, variantes/miniatura según perfil, ahorro visible | Pendiente VPS |
| 11 | Carga PDF | Subir PDF de prueba; `ORIGINAL_ONLY`, sin transformación | Pendiente VPS |
| 12 | Descarga | Descargar representación principal y original retenido; verificar tamaño/SHA-256 | Pendiente VPS |
| 13 | Miniaturas | Descargar miniatura del producto; confirmar `image/webp` | Pendiente VPS |
| 14 | URLs firmadas | Generar URL firmada desde el panel; descarga directa válida y expiración; no persistida | Pendiente VPS |
| 15 | Integridad SHA-256 | Comparar SHA-256 local vs API/descarga en JPEG/PDF/original retenido | Pendiente VPS |
| 16 | Laboratorio sin persistencia | `/lab`: preview con `persisted:false`; no aumenta `stored_physical_bytes` ni objetos R2; descartar | Pendiente VPS |
| 17 | Consumo CPU/RAM | `docker stats`/`ctop` durante carga y concurrencia controlada; respetar límites y no afectar otros servicios | Pendiente VPS |
| 18 | Persistencia PostgreSQL | Reiniciar contenedores de aplicación (no borrar volumen) y verificar que archivos/usuarios persisten | Pendiente VPS |
| 19 | Limpieza de temporales | Tras cargas/errores, `/app/tmp` vacío (`docker exec unyx-storage-api ls -la /app/tmp`) | Pendiente VPS |
| 20 | Sin impacto en otros servicios | Revisar logs/salud de Traefik y otros stacks; contenedores UNYX no publican puertos host | Pendiente VPS |
| 21 | Seguridad perimetral | `/docs` y `/api/v1/test/*` → 404; CORS rechaza orígenes no autorizados; HSTS/cabeceras presentes; rate limit por IP real si `TRUST_PROXY` configurado | Pendiente VPS |
| 22 | Auditoría bootstrap | `SELECT action, outcome, metadata FROM audit_logs WHERE action='ADMIN_BOOTSTRAPPED';` (Modalidad B/consulta DBA) | Pendiente VPS |

### Smoke funcional mínimo por API (usar archivos de prueba autorizados, no datos de clientes)

- Login del panel y creación del proyecto ALTOSA (slug `altosa`) como OWNER.
- Crear una API Key con scopes mínimos; no imprimir el secreto ni guardarlo en archivos de resultados.
- Subir un JPEG de prueba vía panel/API Key, verificar WebP/miniatura, descargar y comparar SHA-256 con el original local.
- Subir un PDF de prueba, verificar `optimization_status=NOT_REQUIRED`/`ORIGINAL_ONLY` y descarga byte a byte.
- Ejecutar un preview en `/lab` y descartarlo; confirmar que no aumenta el conteo de objetos en `unyx-storage-prod` ni las estadísticas del proyecto.
- Al finalizar, eliminar los archivos de prueba creados mediante el panel (OWNER) y confirmar en R2 que solo quedan objetos legítimos. No dejar credenciales de prueba activas.

## 7. Repetir benchmarks S07 en Linux

El notebook S07 (`notebooks/UNYX_Storage_Quality_Benchmark.ipynb`) fue validado en Windows con dataset sintético. Para repetir en Linux (VPS o host de staging con Docker):

```bash
# En un host Linux con el stack levantado (preferentemente staging/dev)
sudo apt-get update && sudo apt-get install -y python3 python3-venv
python3 -m venv notebooks/.venv
notebooks/.venv/bin/pip install -r notebooks/requirements.txt
```

- **Seguridad de entorno:** no ejecutar el benchmark de almacenamiento (`RUN_STORAGE_BENCHMARK=1`) contra `unyx-storage-prod`: sube archivos reales al bucket. Usar exclusivamente un entorno de desarrollo/staging con `unyx-storage-dev` o un proyecto ficticio autorizado y limpieza confirmada (`ELIMINAR`).
- **Solo laboratorio/matriz (sin R2):** si el administrador autoriza ejecutar contra la API de producción, deshabilitar almacenamiento, estabilidad (incluye idempotencia con uploads), reconciliación y limpieza; el laboratorio no persiste archivos en R2 pero sí consume CPU/cola de la API, por lo que debe hacerse en ventana controlada:

```bash
export UNYX_STORAGE_API_URL=https://storage-api.unyxsolutions.com
export UNYX_STORAGE_ADMIN_EMAIL="<admin-autorizado>"
export UNYX_STORAGE_ADMIN_PASSWORD="<solo-en-entorno-seguro; no guardar>"
export UNYX_STORAGE_CLEANUP_CONFIRM="NO"
export UNYX_S07_RUN_STORAGE_BENCHMARK=0
export UNYX_S07_RUN_STABILITY=0
export UNYX_S07_RUN_RECONCILE=0
export UNYX_S07_RUN_CLEANUP=0
export UNYX_S07_RESTART_TEST=0
notebooks/.venv/bin/jupyter nbconvert --to notebook --execute \
  notebooks/UNYX_Storage_Quality_Benchmark.ipynb --output UNYX_Storage_Quality_Benchmark.linux.ipynb
```

  Ajustar `MATRIX_MAX_IMAGES`/`CONCURRENCY_LEVELS` a la capacidad del VPS. No ejecutar niveles de concurrencia sin autorización ni monitoreo; respetar límites de CPU/RAM. Para fotos reales autorizadas, añadirlas al dataset local y actualizar el manifiesto (no subirlas a Git).
- Para benchmarks completos de almacenamiento/concurrencia, desplegar un entorno de staging con `unyx-storage-dev` y seguir el mismo procedimiento S07; confirmar limpieza con `ELIMINAR` y verificar bucket final 0. `UNYX_STORAGE_RESTART_COMMAND` permite probar pérdida de previews tras reinicio de API.
- Documentar resultados Linux (host, CPU/RAM, P95 con n ≥ 20, R2/TLS reales) antes de extraer conclusiones; no extrapolar los resultados Windows de S07 al VPS.

## 8. Diagnóstico rápido

| Síntoma | Revisión |
|---|---|
| `docker compose config` falla por red externa/variable | Verificar `TRAEFIK_NETWORK` existente (`docker network ls`) y variables `:?` en `.env.production`; no editar Traefik global. |
| Web arranca pero error 502 del BFF | `docker compose logs unyx-storage-api`; verificar `API_INTERNAL_URL=http://unyx-storage-api:4000`, salud API y red `unyx-storage-front`. |
| API unhealthy o `/ready` falla | `/health` es liveness; `/ready` verifica PostgreSQL y R2. Revisar `DATABASE_URL`, credenciales/bucket `unyx-storage-prod`, conectividad R2 y logs API. |
| Error TLS/certificado | DNS de ambos dominios al VPS, puertos 80/443, `TRAEFIK_ENTRYPOINT`/`TRAEFIK_CERTRESOLVER` reales, logs de Traefik. |
| Rate limit agrupa a todos los clientes | Configurar `TRUST_PROXY` con IP/CIDR real de Traefik verificado; no usar `true` sin justificar. Si hay duda, dejar `false`. |
| 401/ cookies no persisten | Confirmar HTTPS, `COOKIE_SECURE=true` (Compose web), reloj del VPS y cookies HttpOnly; CSRF exige `Origin` coincidente con el host público. |
| Bootstrap falla `Ya existe un SUPER_ADMIN` | Ya fue creado; no sobrescribir. Gestionar usuarios desde la API administrativa/panel. |
| Migración bloqueada o duplicada | Asegurar un solo contenedor one-off; el bootstrap usa advisory lock; no ejecutar migraciones desde API al arrancar ni `migrate reset`. |
| Sharp/Argon2/Prisma fallan al iniciar en Alpine | Confirmar build Linux correcto y logs; el lockfile contiene variantes musl; validar en VPS antes de producción. |
| Disco/temporales | Revisar `/app/tmp` en API y logs; `UPLOAD_TEMP_DIR=/app/tmp` con permisos del usuario `node`. |

## 9. Seguridad operativa

- No imprimir `.env.production`, `JWT_SECRET`, `API_KEY_HASH_SECRET`, credenciales R2, contraseñas ni URLs firmadas en logs/tickets. La API redacta campos sensibles en Pino.
- Rotar credenciales R2 de producción y secretos solo con procedimiento controlado y reinicio de API; no reutilizar credenciales de desarrollo.
- No habilitar Swagger público; si se requiere documentación, mantener `SWAGGER_ENABLED=false` o restringir `/docs` en Traefik adicionalmente.
- Mantener una sola réplica de API/web; antes de escalar revisar `PreviewStore`, rate limiting y single-flight del BFF (son por proceso).
- No modificar perfiles de optimización sin autorización; S07 recomienda mantener los actuales hasta revisión humana con fotos reales.
- No ejecutar `docker system prune`, `docker compose down -v`, borrar volúmenes ni vaciar R2.
