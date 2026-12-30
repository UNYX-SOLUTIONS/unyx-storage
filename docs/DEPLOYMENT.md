# Despliegue manual de UNYX Storage en el VPS

> **Estado S08: PREPARADA PARA DESPLIEGUE MANUAL — no desplegada ni validada en producción.**  
> El administrador ejecuta personalmente estos pasos en el VPS. Este documento y los archivos de S08 **no se ejecutaron contra el VPS** ni contra Traefik real. Docker no está instalado en el host de preparación: el build/ejecución de contenedores y la validación Linux de Sharp/Argon2/Prisma/Next standalone quedan pendientes de comprobar en el VPS.

Convenciones tomadas de `demos_unyx` Barbosa: ver [`S08_BARBOSA_REFERENCE.md`](S08_BARBOSA_REFERENCE.md). Operación diaria, checklist y rollback: [`PRODUCTION_RUNBOOK.md`](PRODUCTION_RUNBOOK.md).

## 0. Arquitectura y decisión PostgreSQL

```text
Internet ──HTTPS──> Traefik existente (red externa TRAEFIK_NETWORK)
                         ├─ storage.unyxsolutions.com      → unyx-storage-web:3000 (Next standalone + BFF)
                         └─ storage-api.unyxsolutions.com  → unyx-storage-api:4000 (Fastify + Sharp)
                                                               ├─ unyx-storage-front (web ↔ API)
                                                               ├─ unyx-storage-back  (API ↔ PostgreSQL)
                                                               └─ Cloudflare R2 externo (unyx-storage-prod)
```

- **Modalidad A (preferida):** PostgreSQL existente en el VPS, base y usuario exclusivos, contraseña independiente y conexión por red privada. Se despliega solo `docker-compose.prod.yml` + `DATABASE_URL`.
- **Modalidad B:** PostgreSQL 16 dedicado en Docker (`docker-compose.prod.db.yml`), volumen exclusivo `unyx-storage-postgres-data`, sin puertos publicados. Se despliega añadiendo `-f docker-compose.prod.db.yml`.
- **Nunca usar ambas modalidades a la vez.** No se usa Redis, MinIO, Cloudinary ni un segundo Traefik. No se publican puertos de API, web ni PostgreSQL en el host: todo el acceso externo es por Traefik.
- Las migraciones y el bootstrap son **manuales y de una sola ejecución controlada**; la API arranca con `node apps/api/dist/server.js` sin migrar ni crear usuarios.

## 1. Requisitos en el VPS

- Docker Engine + Docker Compose v2 (`docker compose version`).
- Traefik existente en ejecución, con red externa, entrypoint HTTPS y certificate resolver (verificar en el paso 6; no asumir `traefik`/`websecure`/`letsencrypt` sin comprobar).
- DNS de `storage.unyxsolutions.com` y `storage-api.unyxsolutions.com` apuntando al VPS.
- Acceso al código autorizado de UNYX Storage (clonado o transferido; incluir los cambios S08 cuando el administrador los haya revisado/versionado).
- Acceso a Cloudflare R2 y a PostgreSQL/red privada.
- Capacidad de recursos del VPS verificada (los límites iniciales son orientativos: API 768 MB/2 vCPU, web 512 MB/1 vCPU, DB dedicada 512 MB/1 vCPU).

## 2. Transferir o clonar el proyecto

```bash
sudo mkdir -p /docker/unyx-storage
sudo chown "$USER":"$USER" /docker/unyx-storage
cd /docker/unyx-storage
git clone <URL_DEL_REPOSITORIO_AUTORIZADO> .
# o transferir una copia autorizada y colocarla en /docker/unyx-storage
# Verificar que existan docker-compose.prod.yml, docker-compose.prod.db.yml,
# infrastructure/docker/api.Dockerfile y infrastructure/docker/web.Dockerfile
```

No copiar el `.env` de desarrollo. No subir `.env.production` a Git.

## 3. Configurar DNS

Crear/verificar registros A/AAAA para ambos subdominios apuntando al VPS (el certificado HTTP-01 de Traefik requiere que el puerto 80 llegue al VPS):

```bash
dig +short storage.unyxsolutions.com
dig +short storage-api.unyxsolutions.com
```

Ambos deben resolver a la IP pública del VPS antes de levantar los routers. El proveedor DNS debe permitir la emisión del certificado por el certresolver existente.

## 4. Crear el bucket R2 de producción (manual, en Cloudflare)

1. Crear bucket **privado** `unyx-storage-prod` (no habilitar acceso público ni dominio público).
2. Crear credenciales S3 API independientes con permisos limitados **solo** a `unyx-storage-prod` (lectura/escritura de objetos; sin acceso a otros buckets).
3. Anotar `R2_ACCOUNT_ID` (o `R2_ENDPOINT` HTTPS `https://<account_id>.r2.cloudflarestorage.com`), `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
4. **No reutilizar** credenciales ni bucket de `unyx-storage-dev`. El código rechaza `R2_BUCKET_NAME=unyx-storage-dev` con `NODE_ENV=production`.
5. No ejecutar ningún script que cree buckets automáticamente; no se crean buckets desde este repositorio.

## 5. Preparar PostgreSQL

### Modalidad A — PostgreSQL existente (preferida)

Solicitar al administrador de bases de datos la creación de una base, usuario y contraseña **exclusivos** para UNYX Storage, accesibles por red privada (firewall restringido al VPS). Ejemplo de SQL que debe ejecutar el DBA (no ejecutado por este proyecto):

```sql
CREATE ROLE unyx_storage LOGIN PASSWORD '<password-url-safe>';
CREATE DATABASE unyx_storage OWNER unyx_storage;
```

En `.env.production`: definir `DATABASE_URL` (usar contraseña URL-safe o codificada) y dejar el bloque `POSTGRES_*` comentado. No desplegar con `-f docker-compose.prod.db.yml`.

Probar conectividad desde el VPS antes de migrar (con `psql` del host o un contenedor temporal autorizado); no pegar contraseñas en el historial del shell.

### Modalidad B — PostgreSQL 16 dedicado

En `.env.production` descomentar `POSTGRES_DB=unyx_storage`, `POSTGRES_USER=unyx_storage`, `POSTGRES_PASSWORD=<password-url-safe>` (generar con `openssl rand -hex 32`). Usar SIEMPRE los dos archivos Compose en cada comando (`-f docker-compose.prod.yml -f docker-compose.prod.db.yml`). El volumen `unyx-storage-postgres-data` es persistente y exclusivo; no se publica al host.

## 6. Verificar Traefik (lectura, antes de tocar el compose)

```bash
docker network ls
docker ps --format '{{.Names}}\t{{.Image}}' | grep -i traefik
docker inspect <contenedor-traefik> --format '{{json .NetworkSettings.Networks}}'
```

- Identificar la **red externa real** de Traefik, el **entrypoint HTTPS** y el **certresolver** configurados. Ajustar `TRAEFIK_NETWORK`, `TRAEFIK_ENTRYPOINT`, `TRAEFIK_CERTRESOLVER` en `.env.production` a los valores reales; no asumir los defaults.
- **Caso Traefik con `network_mode: host`** (documentado en Barbosa `DEPLOY.md`): si `docker inspect` solo muestra `host`, Traefik puede alcanzar los contenedores por la IP de una red externa de servicio. Crear la red solo si no existe:

```bash
docker network inspect "${TRAEFIK_NETWORK:-traefik}" > /dev/null 2>&1 || docker network create "${TRAEFIK_NETWORK:-traefik}"
```

  Mantener `TRAEFIK_NETWORK=traefik` (o el nombre verificado), `TRAEFIK_ENTRYPOINT=websecure`, `TRAEFIK_CERTRESOLVER=letsencrypt`. No conectar manualmente Traefik a la red si corre en host; los labels de los contenedores (`traefik.docker.network`) permiten el enrutamiento.
- **No crear un segundo Traefik ni modificar la configuración global.** Los routers/middlewares de UNYX Storage son dinámicos y exclusivos: `unyx-storage-web`, `unyx-storage-api`, `unyx-storage-web-security`, `unyx-storage-api-security`.
- Verificar la redirección HTTP→HTTPS global existente (por ejemplo, `curl -sSI http://<otro-servicio-ya-configurado> | head`); S08 asume la misma convención que Barbosa (solo router `websecure`). Si no existe redirección global, el administrador debe revisar Traefik fuera de este stack; no se modifica aquí.
- **TRUST_PROXY:** determinar la IP/CIDR desde la que Traefik se conecta a la API (por ejemplo, `docker inspect` de la red de Traefik; en host network suele ser la IP del gateway del bridge). Configurar `TRUST_PROXY` en `.env.production` con esa IP/CIDR (p. ej. `TRUST_PROXY=172.18.0.2` o `TRUST_PROXY=172.18.0.0/16` solo si la red es de confianza). No usar `TRUST_PROXY=true` indiscriminadamente. Si no se puede verificar, dejar `false` (más seguro; el rate limiting agrupará solicitudes bajo la IP de Traefik). Detalle en `SECURITY.md`.

## 7. Crear `.env.production` y secretos

```bash
cd /docker/unyx-storage
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

Completar como mínimo:

- `APP_DOMAIN=storage.unyxsolutions.com`, `API_DOMAIN=storage-api.unyxsolutions.com`, `CORS_ORIGINS=https://storage.unyxsolutions.com`, `COOKIE_SECURE=true` (ya forzado en Compose web), `NODE_ENV=production`.
- `TRAEFIK_*` verificados; `TRUST_PROXY` según el paso 6; `SWAGGER_ENABLED=false` (dejar deshabilitado; si se habilita, restringir `/docs` en Traefik).
- R2 prod: `R2_BUCKET_NAME=unyx-storage-prod`, `R2_ACCOUNT_ID` o `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
- `JWT_SECRET` y `API_KEY_HASH_SECRET` independientes, aleatorios y distintos:

```bash
openssl rand -hex 48   # usar un valor para JWT_SECRET
openssl rand -hex 48   # usar OTRO valor distinto para API_KEY_HASH_SECRET
```

- PostgreSQL según modalidad A o B. Usar contraseñas URL-safe (`openssl rand -hex 32`).
- Límites/recursos según capacidad real del VPS (`API_MEMORY_LIMIT`, `API_CPUS`, `WEB_MEMORY_LIMIT`, `WEB_CPUS`, `DB_MEMORY_LIMIT`, `DB_CPUS`). Valores iniciales orientativos: 768M/2.0, 512M/1.0, 512M/1.0. Mantener `MAX_PROCESSING_CONCURRENCY=2` inicialmente.
- No definir `ADMIN_PASSWORD` en `.env.production`; el bootstrap lo solicita por prompt oculto.

Verificar que `.env.production` está ignorado por Git (no debe aparecer en `git status`) y que `.dockerignore` excluye `.env*`.

## 8. Validar Docker Compose (sin levantar nada)

```bash
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml config > /dev/null

# Modalidad B
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml config > /dev/null
```

Este comando valida interpolación, redes, labels y variables obligatorias. Si falla (por ejemplo, red externa o variable `:?`), corregir antes de continuar. Verificar en la salida que no se publique ningún `ports:` y que los labels de Traefik y nombres de servicio sean los de UNYX Storage.

## 9. Construir las imágenes

```bash
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml build

# Modalidad B (mismo build; usar ambos archivos por consistencia)
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml build
```

- API: `infrastructure/docker/api.Dockerfile` (Node 24 Alpine multi-stage; Prisma CLI en dependencias de producción; Sharp/Argon2 musl del lockfile; usuario `node`; healthcheck `/health`; CMD sin migraciones).
- Web: `infrastructure/docker/web.Dockerfile` (build con `NEXT_STANDALONE=true`; runtime standalone Node 24 Alpine; usuario `node`; healthcheck `/login`).
- **Primera validación real pendiente en VPS:** confirmar que el build Linux/musl resuelve `@img/sharp-linuxmusl-x64`, `@node-rs/argon2-linux-x64-musl`, Prisma engine OpenSSL y Next standalone. Si el build falla, no continuar; revisar logs de build y documentar el hallazgo.

## 10. Aplicar migraciones Prisma (manual, una sola vez por despliegue)

**Nunca ejecutar `prisma migrate reset` ni migraciones desde múltiples contenedores.** El comando usa un contenedor one-off con `--no-deps`; la API no migra al arrancar.

- **Modalidad A:** verificar primero que la base existente es alcanzable por la red privada; luego:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  run --rm --no-deps unyx-storage-api \
  node apps/api/node_modules/prisma/build/index.js migrate deploy \
  --schema apps/api/prisma/schema.prisma
```

- **Modalidad B:** levantar primero PostgreSQL dedicado y esperar `healthy`:

```bash
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml \
  up -d unyx-storage-db
docker inspect --format '{{.State.Health.Status}}' unyx-storage-db
```

  Cuando muestre `healthy`:

```bash
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml \
  run --rm --no-deps unyx-storage-api \
  node apps/api/node_modules/prisma/build/index.js migrate deploy \
  --schema apps/api/prisma/schema.prisma
```

Verificar estado (opcional pero recomendado):

```bash
# Añadir -f docker-compose.prod.db.yml en Modalidad B
docker compose --env-file .env.production -f docker-compose.prod.yml \
  run --rm --no-deps unyx-storage-api \
  node apps/api/node_modules/prisma/build/index.js migrate status \
  --schema apps/api/prisma/schema.prisma
```

Deben aparecer las 4 migraciones aplicadas (`20261229154000_init`, `20261229163000_s03_auth_projects_api_keys`, `20261229170000_s04_stored_files_variants`, `20261229173000_s05_image_optimization`).

## 11. Levantar los contenedores

```bash
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml up -d

# Modalidad B
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml up -d
```

Comprobar estado (no debe haber puertos publicados):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
# Añadir el segundo -f en Modalidad B
docker inspect --format '{{.Name}} {{.State.Health.Status}}' unyx-storage-api unyx-storage-web
# En Modalidad B:
docker inspect --format '{{.Name}} {{.State.Health.Status}}' unyx-storage-db
```

## 12. Crear el primer SUPER_ADMIN (bootstrap manual)

El endpoint público de bootstrap no existe. El CLI está compilado en la imagen y se ejecuta en un contenedor one-off con `--confirm`:

```bash
# Modalidad A
docker compose --env-file .env.production -f docker-compose.prod.yml \
  run --rm --no-deps -e ADMIN_EMAIL=admin@unyxsolutions.com \
  unyx-storage-api \
  node apps/api/dist/cli/bootstrap-admin.js --confirm

# Modalidad B
docker compose --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.prod.db.yml \
  run --rm --no-deps -e ADMIN_EMAIL=admin@unyxsolutions.com \
  unyx-storage-api \
  node apps/api/dist/cli/bootstrap-admin.js --confirm
```

- Ejecutar en terminal interactivo: la contraseña se solicita con **prompt oculto** (mínimo 12 caracteres). No se imprime ni se guarda en texto plano. Sustituir el correo por el administrador real autorizado.
- El CLI se niega sin `--confirm`, rechaza contraseñas inválidas, verifica mediante bloqueo consultivo PostgreSQL que no exista otro `SUPER_ADMIN`, no sobrescribe usuarios y registra auditoría `ADMIN_BOOTSTRAPPED`. Funciona con `NODE_ENV=production` (no cambiar a development).
- Una segunda ejecución falla sin cambios (`Ya existe un SUPER_ADMIN`).
- En un entorno no interactivo, el CLI requiere `ADMIN_PASSWORD` en el entorno (no como argumento); no se recomienda para el bootstrap normal. No almacenar `ADMIN_PASSWORD` en `.env.production`.

## 13. Verificar HTTPS y salud

```bash
curl -fsS https://storage-api.unyxsolutions.com/health
curl -fsS https://storage-api.unyxsolutions.com/ready
curl -fsS https://storage-api.unyxsolutions.com/api/v1/info
curl -sSI https://storage.unyxsolutions.com/login | head -n 15
curl -sSI https://storage.unyxsolutions.com/login | grep -i 'strict-transport-security'
curl -sSI http://storage.unyxsolutions.com | head -n 8   # debe redirigir a HTTPS (comportamiento global de Traefik)
```

- `/health` debe responder `{"status":"ok",...}`; `/ready` debe indicar `status=ready` con PostgreSQL `up` y storage R2 `up`; `/api/v1/info` debe mostrar `environment=production` y el bucket prod en los chequeos, sin secretos.
- `https://storage.unyxsolutions.com/login` debe cargar el login del panel; el certificado debe ser válido.
- `/docs` y `/docs/json` deben responder **404** en producción (`SWAGGER_ENABLED=false`). `/api/v1/test/...` también debe ser 404.
- Cabeceras: HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (web Traefik/Next), `Referrer-Policy`, `Permissions-Policy` en web.

## 14. Acceder al panel y crear el proyecto ALTOSA

1. Abrir `https://storage.unyxsolutions.com/login` e iniciar sesión con el SUPER_ADMIN creado.
2. Verificar en el navegador que las cookies de sesión (`unyx_access`, `unyx_refresh`) son `HttpOnly`, `Secure` y `SameSite=Lax` (DevTools → Application → Cookies).
3. Ir a **Proyectos → Nuevo proyecto**, crear `ALTOSA` (slug `altosa`), tipo de visibilidad Privado, cuota y tamaño máximo según política; confirmar tipos MIME permitidos (JPEG/PNG/WebP/PDF). El creador queda `OWNER`.
4. **API Keys:** ir a **API Keys → Nueva API Key**, nombre descriptivo (p. ej. `ERP ALTOSA`), scopes mínimos requeridos, expiración si aplica; guardar el secreto una sola vez (no se muestra de nuevo). No crear claves de más.
5. Realizar smoke tests según el checklist de `PRODUCTION_RUNBOOK.md` (carga JPEG/PDF, optimización WebP, descarga, miniatura, URL firmada, integridad SHA, laboratorio sin persistencia, etc.). No declarar aprobado hasta ejecutarlos realmente.

## 15. Smoke tests mínimos por CLI (opcionales, no sustituyen el checklist)

```bash
# Salud ya verificada en el paso 13. Ejemplo de login del BFF y cookie segura:
curl -sS -c /tmp/unyx.cookies -H 'Content-Type: application/json' \
  -H 'Origin: https://storage.unyxsolutions.com' \
  -d '{"email":"admin@unyxsolutions.com","password":"<INGRESAR_MANUALMENTE>"}' \
  https://storage.unyxsolutions.com/api/bff/auth/login | head -c 300
grep -E 'unyx_(access|refresh)' /tmp/unyx.cookies | sed 's/\t.*//'
```

El ejemplo de cURL con contraseña es interactivo; preferir el navegador para no dejar la contraseña en el historial. Para las pruebas funcionales completas, usar los archivos de ejemplo y el checklist del runbook. No ejecutar el notebook S07 de almacenamiento contra `unyx-storage-prod`; ver instrucciones Linux en el runbook.
