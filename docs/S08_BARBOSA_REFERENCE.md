# S08 — Referencia de infraestructura: Barbosa Guayaca → UNYX Storage

Documento de inspección en modo lectura del proyecto de referencia solicitado (`demos_unyx/barbosa`) y de las convenciones adoptadas/adaptadas para UNYX Storage. **No se modificó ningún archivo de `demos_unyx` ni del proyecto Barbosa. No se copiaron credenciales, contraseñas, tokens ni secretos.**

## 1. Ubicación real del proyecto de referencia

- Ruta orientativa solicitada: `D:\Trabajos\_UNYX\` → **no disponible en el host** (`D:\` no existe y `D:\Trabajos\_UNYX` no existe).
- Ruta encontrada en el entorno local: `C:\Users\jhonston.benjumea\Documents\Jhonston\Unyx\demos_unyx\barbosa guayaca\barbosa_demo`.
- Se verificó que es el único proyecto Barbosa dentro de `demos_unyx` y contiene Dockerfiles, Compose, labels de Traefik, guía `DEPLOY.md` y variables de entorno de ejemplo. Se usó como referencia; la diferencia de nombre/ruta respecto a `demos_unyx/barbosa` queda documentada.

## 2. Archivos inspeccionados (solo lectura)

| Archivo | Hallazgos relevantes |
|---|---|
| `docker-compose.yml` | Compose principal Barbosa: `barbosa_demo_db` (postgres:16-alpine), `barbosa_demo_backend` (build `apps/backend/Dockerfile`, sin puerto público), `barbosa_demo` (frontend, build `apps/frontend/Dockerfile`, único con labels Traefik). Redes internas `barbosa_demo_front`/`barbosa_demo_back` y red externa `traefik` (`name: ${TRAEFIK_NETWORK:-traefik}`, `external: true`). `restart: unless-stopped`, `TZ=America/Guayaquil`, healthchecks (`pg_isready`, `wget` a API/frontend), `depends_on` con `condition: service_healthy`. El backend ejecuta migraciones + seed al iniciar. |
| `docker-compose.local.yml` | Override solo local que publica frontend y PostgreSQL en `127.0.0.1`; no se usa en VPS. |
| `docker-compose.erp.yml` | Compose heredado tipo UNYX Workspace (frontend/backend/postgres/redis, redes externas `unyx-workspace-*`, labels Traefik fijos). Se tomó como referencia secundaria; **no se reutilizaron sus identificadores ni Redis** (UNYX Storage no usa Redis). |
| `apps/backend/Dockerfile` | Multi-stage simple `node:22-alpine`, `corepack`, `pnpm install --frozen-lockfile`, build de paquetes compartidos y backend; `pnpm --filter ... start`. Las migraciones no están en el Dockerfile (se lanzan en el `command` del compose). |
| `apps/frontend/Dockerfile` | Build Node 22 + Nginx Alpine para React/Vite; `nginx.conf` con proxy interno `/api` al backend y fallback SPA. |
| `apps/frontend/nginx.conf` | Proxy interno hacia `barbosa_demo_backend:3000` por red Docker y cabeceras `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`. |
| `.env.example` | Variables de app, PostgreSQL, JWT, seed y Traefik (`TRAEFIK_NETWORK=traefik`, `TRAEFIK_ENTRYPOINT=websecure`, `TRAEFIK_CERTRESOLVER=letsencrypt` como valores por defecto a verificar). Secretos con placeholders `CHANGE_THIS_*`; recomienda valores URL-safe para password de PostgreSQL. |
| `.dockerignore` | Excluye `node_modules`, builds, `.git`, `.env`, logs y coverage. |
| `DEPLOY.md` | Procedimiento manual: requisitos, verificar Traefik (`docker network ls`, `docker ps`, `docker inspect`), caso especial Traefik `network_mode: host` (red externa de servicio `traefik`), `.env.production`, `docker compose --env-file .env.production config`, `up -d --build`, verificación, actualización, rollback y reglas de seguridad. |
| `README.md` | Arquitectura, stack completo con Docker, servicios/redes y verificación de red Traefik; confirma que no hay puertos públicos del backend/DB y que Traefik enruta el frontend. |
| `infrastructure/scripts/*.sh` (`deploy.sh`, `migrate.sh`, `backup-db.sh`, `restore-db.sh`, `seed.sh`, `import-initial-data.sh`) | Scripts heredados de UNYX Workspace con rutas `/docker/unyx-workspace-enterprise` y contenedor `unyx-backend`; **no son aplicables literalmente a Barbosa ni a UNYX Storage**. Se revisaron como referencia de procedimiento (backup antes de migrar, `prisma migrate deploy`, verificación de salud), no se copiaron. |

## 3. Convenciones identificadas en Barbosa

1. **Compose de producción sin puertos públicos**: solo el frontend se conecta a la red externa de Traefik; backend y PostgreSQL quedan en redes internas (`*_front`, `*_back`).
2. **Traefik existente, nunca una segunda instancia**: labels en el servicio expuesto, red externa configurable (`TRAEFIK_NETWORK`), entrypoint configurable (`TRAEFIK_ENTRYPOINT`, default `websecure`), TLS con certresolver configurable (`TRAEFIK_CERTRESOLVER`, default `letsencrypt`) y `Host` con dominio configurable. No hay archivo global de Traefik en el repo: se asume configuración existente del VPS y redirección HTTPS global.
3. **Nombres exclusivos por proyecto**: contenedores/redes/volúmenes con prefijo del proyecto (`barbosa_demo_*`), servicio frontend con nombre corto (`barbosa_demo`), labels con identificadores propios (`barbosa-demo`).
4. **Operación**: `restart: unless-stopped`, `TZ=America/Guayaquil`, healthchecks de contenedor, `depends_on` con `condition: service_healthy`, `.env.production` fuera de Git, secretos generados con `openssl rand`, procedimiento manual documentado y verificación previa de Traefik.
5. **Red Docker interna**: el frontend/backend se comunican por nombre de servicio dentro de la red interna; PostgreSQL no se publica.
6. **Imágenes**: build multietapa, `pnpm install --frozen-lockfile`, `corepack`/pnpm fijado por `packageManager`, usuario de ejecución y dependencias de producción separadas del build.

## 4. Configuraciones reutilizadas en UNYX Storage

| Convención Barbosa | Aplicación en UNYX Storage |
|---|---|
| Red externa `traefik` con `name: ${TRAEFIK_NETWORK:-traefik}`, `external: true` | `docker-compose.prod.yml` declara la misma red externa configurable; no se crea Traefik. |
| Labels `traefik.enable`, `Host`, `entrypoints`, `tls`, `certresolver`, `loadbalancer.server.port` | Aplicados a dos routers exclusivos: `unyx-storage-web` (puerto 3000) y `unyx-storage-api` (puerto 4000), con `${APP_DOMAIN}` / `${API_DOMAIN}` y entrypoint/certresolver configurables con los mismos defaults. |
| Servicios sin publicar puertos; backend/DB en redes internas | API y web en redes internas `unyx-storage-front`/`unyx-storage-back`; PostgreSQL dedicado solo en `unyx-storage-back`; sin `ports:` en producción. |
| `restart: unless-stopped`, healthchecks y `depends_on` con `service_healthy` | Aplicado a API, frontend y PostgreSQL dedicado; la web espera API saludable y la API espera PostgreSQL en modalidad dedicada. |
| `TZ=America/Guayaquil`, `NODE_ENV=production`, `.env.production` manual | Incluidos en Compose y `.env.production.example`; `chmod 600 .env.production` en el runbook; archivo ignorado por Git y Docker. |
| Verificación previa de Traefik y `docker compose --env-file ... config` | Documentada en `docs/DEPLOYMENT.md`; incluye caso Traefik `network_mode: host` de `DEPLOY.md`. |
| Actualización/rollback sin borrar volúmenes | Documentado en `docs/PRODUCTION_RUNBOOK.md`, adaptado a migraciones manuales y referencias R2 en PostgreSQL. |
| Healthcheck API/frontend y separación build/runtime | API con healthcheck Node fetch a `/health`; web con fetch a `/login`; imágenes multi-stage Node 24 Alpine; `init: true`, `stop_grace_period`, `no-new-privileges`. |

## 5. Diferencias y adaptaciones necesarias

| Tema | Barbosa | UNYX Storage (S08) | Motivo |
|---|---|---|---|
| Runtime frontend | React/Vite + Nginx | Next.js 15 con `output: "standalone"` + Node 24 Alpine | El panel es Next.js con BFF; no se usa Nginx. |
| Backend | Express/Prisma, Node 22, inicia con migraciones + seed | Fastify 5/Prisma/Sharp, Node 24 Alpine; CMD solo `node apps/api/dist/server.js` | Migraciones y bootstrap deben ser manuales, auditados y sin ejecuciones concurrentes; S08 lo exige. |
| Node | 22 | 24 | Requisito S08. Lockfile incluye `@img/sharp-linuxmusl-x64` y `@node-rs/argon2-linux-x64-musl`. |
| Dominios | Uno (`APP_DOMAIN`) | Dos: `storage.unyxsolutions.com` (web) y `storage-api.unyxsolutions.com` (API), ambos configurables | Panel y API para el ERP tienen hosts separados. |
| Routers/servicios/middlewares | `barbosa-demo` | `unyx-storage-web`, `unyx-storage-api`; middlewares `unyx-storage-web-security`, `unyx-storage-api-security`; `traefik.docker.network` explícito | Evitar colisiones y seleccionar la red correcta con contenedores multi-red. |
| Cabeceras de seguridad | No definidas en labels | Middleware `headers` por router: HSTS (1 año, includeSubdomains, force), nosniff, frameDeny, XSS, referrerPolicy; Next añade `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; Helmet en API | Endurecimiento S08 sin tocar configuración global de Traefik. |
| PostgreSQL | Siempre dedicado en compose | Modalidad A (existente vía `DATABASE_URL`, preferida) + Modalidad B (override `docker-compose.prod.db.yml` con PostgreSQL 16 y volumen exclusivo) | Requisito S08; no levantar ambas; no publicar DB. |
| Redes | `barbosa_demo_front`/`_back` (underscore) | `unyx-storage-front`/`unyx-storage-back` (guiones) | Nombres exclusivos y compatibles como hostname DNS (`unyx-storage-api`). |
| Migraciones/seed | Automáticas en `command` + seed con contraseñas | Comando one-off manual `prisma migrate deploy` con Prisma CLI incluido en imagen; `bootstrap-admin` CLI compilado, explícito (`--confirm`), con advisory lock PostgreSQL y auditoría; sin seed ni endpoints | Evitar carreras de migración y/bootstrap inseguro; no hay seed de usuarios/negocio. |
| Secretos | `.env.production` | `.env.production` + `bootstrap` sin contraseña por defecto; `JWT_SECRET` y `API_KEY_HASH_SECRET` independientes; R2 prod separado de dev | Requisito S08 y modelo de seguridad S03/S07. |
| Recursos/logs | Sin límites ni rotación visibles | `deploy.resources.limits` configurables (API 768M/2 CPU, web 512M/1 CPU, DB 512M/1 CPU) y `json-file` 10m × 3 | Evitar impacto en otros servicios del VPS. |
| Swagger / proxy | No aplica | `SWAGGER_ENABLED=false` por defecto en producción; `TRUST_PROXY=false` por defecto, configurable con IP/CIDR real de Traefik (no `true` indiscriminado) | Protección de Swagger y rate limiting con IP real sin confiar en cabeceras ajenas. |
| `.env.production` en imágenes | Excluido por `.dockerignore` | Excluido junto con notebooks, datasets, resultados, docs, tests, backups y artefactos | Evitar filtraciones y reducir contexto. |
| Scripts de deploy | `infrastructure/scripts/*.sh` con rutas ERP | No se copiaron; comandos exactos documentados en `DEPLOYMENT.md`/`PRODUCTION_RUNBOOK.md` | Los scripts de Barbosa apuntan a otro proyecto/contenedor y ejecutan migraciones/seed automáticamente. |
| Redirección HTTP→HTTPS | Asumida global en Traefik | Misma suposición, verificada explícitamente en el runbook con `curl` antes de declarar el despliegue correcto | No se modifica la configuración global de Traefik. |

## 6. Decisiones técnicas S08

- **No se modificó Barbosa ni `demos_unyx`**; la inspección fue de solo lectura.
- **Dos archivos Compose** (`docker-compose.prod.yml` + `docker-compose.prod.db.yml`) para soportar Modalidad A/B sin perfiles frágiles ni servicios que dependan de servicios inactivos; se validó estáticamente la estructura y las referencias.
- **Un solo contenedor API y uno web** en producción; sin Redis, MinIO, Cloudinary ni segundo Traefik.
- **Migraciones y bootstrap manuales**; la API no migra ni crea usuarios al arrancar. Prisma CLI se incluye en dependencias de producción de la API para permitir el one-off dentro de la imagen.
- **Red interna**: el BFF usa `API_INTERNAL_URL=http://unyx-storage-api:4000` por `unyx-storage-front`; la API se une también a `unyx-storage-back` (DB) y `traefik` (API pública); la web se une a `unyx-storage-front` y `traefik`.
- **Persistencia**: en Modalidad B el volumen nombrado `unyx-storage-postgres-data` no se publica ni se borra en actualizaciones; en Modalidad A la base/usuario/contraseña son exclusivos y gestionados por la infraestructura existente. PostgreSQL conserva las referencias a objetos R2; nunca se elimina en un rollback de aplicación.
- **Validación pendiente en VPS**: Docker no está instalado en el host local; no se ejecutó `docker build`, `docker compose config` ni `up`. El build/pull/ejecución real de contenedores y la validación Linux de Sharp/Argon2/Prisma/Next standalone quedan para el administrador en el VPS (ver `docs/PRODUCTION_RUNBOOK.md`).
