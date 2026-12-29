# UNYX Storage — Documento Maestro

**Fuente principal de verdad del proyecto.** Actualizar al finalizar cada fase.

- **Propietario:** UNYX SOLUTIONS
- **Versión del proyecto:** 0.1.0
- **Fase actual:** S01 — Inicialización (implementado; verificación con Docker bloqueada en el entorno local)
- **Última actualización:** 2026-12-29

---

## 1. Objetivos

- Centralizar imágenes, PDF y documentos en un almacenamiento privado y autohospedado.
- Reducir el espacio en disco con optimización automática de imágenes y PDF.
- Mantener calidad visual adecuada por tipo de archivo y perfil de optimización.
- Exponer una API REST propia para aplicaciones web, móviles, ERP, CRM, n8n y otros clientes.
- Gestionar múltiples proyectos con aislamiento estricto de datos, API Keys y cuotas.
- Evitar la dependencia de proveedores externos de almacenamiento.
- Mantener una arquitectura modular preparada para un worker asíncrono futuro.

## 2. Alcance de la fase S01

Incluido:

- Estructura del monorepo con pnpm workspaces.
- Docker Compose con PostgreSQL, almacenamiento S3 compatible, API y web.
- Backend Fastify inicial con configuración tipada y validada.
- Endpoints `GET /health`, `GET /ready` y documentación Swagger en `GET /docs`.
- Frontend Next.js mínimo con página de estado que consume la API real.
- Script de inicialización de buckets y scripts de inicio/detención.
- Documento maestro y documentación base.

Fuera de S01 (fases posteriores):

- Esquema Prisma, migraciones, usuarios, proyectos y API Keys (S02).
- Carga, descarga, metadatos, eliminación y URLs firmadas (S03).
- Procesamiento de imágenes y PDF (S04, S05).
- Panel administrativo y laboratorio de optimización (S06, S07).
- Hardening, auditoría completa, backups y Traefik (S08, S09).

## 3. Stack tecnológico

| Área | Tecnología | Versión / decisión |
|---|---|---|
| Runtime local | Node.js | v26.15.1 en host; contenedores `node:24-alpine` (LTS) |
| Gestor de paquetes | pnpm | 12.30.1, workspaces |
| Backend | Fastify + TypeScript | Fastify 5.12.10, TypeScript 5.9.3 |
| Validación | Zod | 3.25.76 |
| API Docs | `@fastify/swagger` + `@fastify/swagger-ui` | OpenAPI 3.0.3, UI en `/docs` |
| Base de datos | PostgreSQL | `postgres:17-alpine`, puerto local 5433 |
| Almacenamiento | RustFS 1.1.0 (S3 compatible) | `rustfs/rustfs:1.1.0`, puertos locales 9000/9001 |
| SDK almacenamiento | AWS SDK para JavaScript v3 | `@aws-sdk/client-s3` |
| Frontend | Next.js + React + TypeScript + Tailwind CSS + Lucide | Next 15.5.31, React 19.3.1, Tailwind 3.4.19 |
| Contenedores | Docker + Docker Compose | Dockerfiles multi-stage, health checks, redes internas |
| Pruebas | Vitest | 3.2.7 (API) |

**No incluido inicialmente:** Redis, BullMQ, procesamiento asíncrono.

## 4. Decisiones técnicas

### 4.1 Almacenamiento S3: sustitución documentada de MinIO por RustFS

Verificación realizada el 2026-12-29:

- `github.com/minio/minio` figura como **archivado** (`archived: true`), último push 2026-04-24 y última release `RELEASE.2025-10-15T17-29-55Z`.
- El repositorio Docker Hub `minio/minio` devolvió **HTTP 404** (`object not found`).
- Licencia de MinIO: AGPL-3.0.

Conclusión: MinIO no cumple el requisito de estar debidamente mantenido/disponible para un despliegue nuevo. Se evaluaron alternativas activas:

| Solución | Licencia | Estado observado | Evaluación |
|---|---|---|---|
| **RustFS 1.1.0** | Apache-2.0 | Activo (push 2026-12-29, release 1.1.0 del 2026-12-18), Docker Hub `rustfs/rustfs` activo | **Seleccionada** |
| SeaweedFS 4.59 | Apache-2.0 | Activo | Alternativa de respaldo; arquitectura master/volume/filer más compleja para un nodo local |
| Garage | AGPL-3.0 | Activo | Mayor complejidad de configuración de layout de clúster |
| VersityGW v1.12.0 | Apache-2.0 | Activo | Gateway sobre POSIX; menor adopción para almacenamiento de objetos completo |
| Scality CloudServer 9.6.12 | Apache-2.0 | Activo | Más pesado; menor comunidad que RustFS |

Motivos de selección de RustFS:

- Compatible con S3 y con la API que consumirá el backend (bucket create/head/delete, PUT/GET/DELETE de objetos, multipart, presigned GET/PUT, tagging y políticas de acceso público bloqueado, según su matriz de compatibilidad).
- Puerto S3 9000 y consola 9001 equivalentes al esquema de puertos solicitado.
- Licencia permisiva Apache-2.0.
- Imagen Docker oficial mantenida y publicada en Docker Hub.
- Menor complejidad de operación para un entorno inicial de un solo nodo.

Riesgos y mitigaciones:

- Proyecto más joven que MinIO: se fija la versión `rustfs/rustfs:1.1.0` (no `latest`) y se validará compatibilidad real en S03/S05.
- En caso de incompatibilidad bloqueante, se documentará el cambio a SeaweedFS.

### 4.2 Prisma diferido a S02

La fase S01 solo necesita verificar conectividad con PostgreSQL. Se usa `pg` exclusivamente para el chequeo `SELECT 1` de `/ready`. El esquema Prisma, migraciones y acceso a datos se incorporan en S02 para no adelantar el modelo de datos sin diseño aprobado.

### 4.3 Versiones conservadoras

Se fijaron versiones estables probadas en lugar de las últimas mayores disponibles (TypeScript 7, Prisma 8, Next 16, Tailwind 4) para reducir riesgo de cambios incompatibles en la base inicial. Las versiones se revisarán en fases posteriores.

### 4.4 Puertos y exposición local

Todos los puertos publicados se enlazan a `127.0.0.1`. PostgreSQL y RustFS solo son accesibles desde el host local; la API y la web se comunican por la red interna `unyx-storage-net` usando nombres de servicio.

### 4.5 URL de API en el frontend

`NEXT_PUBLIC_API_URL` se inyecta en tiempo de build de Next.js (argumento de build en Compose). Para el entorno local apunta a `http://localhost:4000`. En despliegues futuros detrás de Traefik deberá configurarse antes del build o usarse un proxy inverso.

### 4.6 Convención de errores

Las rutas `/api/v1/*` usarán el sobre estándar:

- Éxito: `{ "success": true, "data": ... }`
- Error: `{ "success": false, "error": { "code", "message", "details?", "request_id?" } }`

Los endpoints de sistema `/health` y `/ready` devuelven payloads planos para compatibilidad con probes de infraestructura.

## 5. Estructura del repositorio

```
unyx-storage/
├── apps/
│   ├── api/                       # Backend Fastify + TypeScript
│   │   ├── src/
│   │   │   ├── config/env.ts      # Validación de entorno con Zod
│   │   │   ├── plugins/           # Seguridad y Swagger
│   │   │   ├── routes/health.ts   # /health y /ready
│   │   │   ├── services/          # Readiness (PostgreSQL + S3)
│   │   │   ├── app.ts             # Construcción de la app Fastify
│   │   │   └── server.ts          # Arranque y apagado ordenado
│   │   └── test/app.test.ts
│   └── web/                       # Next.js + Tailwind mínimo (S01)
│       └── src/
│           ├── app/               # Layout, página y estilos
│           └── components/        # Estado real de la API
├── packages/
│   ├── shared/                    # Tipos y constantes compartidas
│   └── storage-sdk/               # Cliente S3 y utilidades de buckets
├── infrastructure/
│   ├── docker/                    # Dockerfiles de API y web
│   └── scripts/                   # init-buckets, start/stop (PS y sh)
├── notebooks/                     # Reservado para S07
├── tests/fixtures/                # Reservado para fixtures de pruebas
├── docs/                          # Documentación del proyecto
├── docker-compose.yml
├── .env.example
├── .gitignore
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

## 6. Arquitectura

```
                 Navegador / Cliente
                         │
        ┌────────────────┴────────────────┐
        │                                 │
  localhost:3000                    localhost:4000
        │                                 │
  ┌─────▼──────┐                   ┌──────▼───────┐
  │ web        │  fetch /health    │ API Fastify  │
  │ Next.js    │  fetch /ready     │ Node 24      │
  └────────────┘                   └──┬────────┬──┘
                                      │        │
                     red Docker interna│        │
                         ┌────────────┘        └────────────┐
                         │                                    │
                  ┌──────▼──────┐                    ┌────────▼───────┐
                  │ PostgreSQL  │                    │ RustFS (S3)    │
                  │ :5432       │                    │ :9000 S3       │
                  │ vol pgdata  │                    │ :9001 consola  │
                  └─────────────┘                    │ vol s3data     │
                                                     └────────────────┘

  unyx-storage-init (one-shot): crea el bucket privado vía S3 API y termina.
```

- Los binarios se almacenarán en S3 (a partir de S03); PostgreSQL solo guardará metadatos.
- El procesamiento de archivos se mantendrá en módulos separados para poder migrar a un worker en el futuro.
- `unyx-storage-init` se ejecuta antes de la API y debe completar correctamente (`service_completed_successfully`).

## 7. Modelo de datos (planificado — S02)

Entidades mínimas solicitadas: `User`, `Project`, `ApiKey`, `StoredFile`, `FileVariant`, `OptimizationProfile`, `AuditLog`.

En S01 **no existe aún esquema Prisma ni tablas de negocio**. PostgreSQL se usa únicamente para el chequeo de readiness.

## 8. Endpoints

### Implementados en S01

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Liveness. No consulta dependencias. |
| GET | `/ready` | Readiness. Verifica PostgreSQL (`SELECT 1`) y acceso al bucket S3 (`HeadBucket`). 503 si falla alguna dependencia. |
| GET | `/docs` | Swagger UI. |
| GET | `/docs/json` | Especificación OpenAPI 3.0.3. |

### Planificados (S02–S05)

- Archivos: `POST /api/v1/upload`, `POST /api/v1/upload/bulk`, `GET /api/v1/files`, `GET /api/v1/files/:id`, `GET /api/v1/files/:id/download`, `GET /api/v1/files/:id/metadata`, `GET /api/v1/files/:id/thumbnail`, `POST /api/v1/files/:id/signed-url`, `DELETE /api/v1/files/:id`.
- Proyectos: `POST/GET /api/v1/projects`, `GET/PATCH /api/v1/projects/:id`, `GET /api/v1/projects/:id/stats`.
- API Keys: `POST/GET /api/v1/projects/:id/api-keys`, `DELETE /api/v1/projects/:id/api-keys/:keyId`.
- Estadísticas: `GET /api/v1/storage/stats`, `GET /api/v1/storage/usage`.
- Perfiles: `GET/POST /api/v1/profiles`, `PATCH /api/v1/profiles/:id`.

## 9. Cronograma de fases

| Fase | Estado | Notas |
|---|---|---|
| S01 — Inicialización | Implementado; verificación Docker pendiente | Bloqueo por ausencia de Docker Desktop en el host |
| S02 — Proyectos y autenticación | Pendiente | Prisma, migraciones, usuarios, proyectos, API Keys |
| S03 — Almacenamiento | Pendiente | Upload, descarga, metadatos, eliminación, signed URLs |
| S04 — Motor de imágenes | Pendiente | Sharp, perfiles, WebP/AVIF, miniaturas, políticas |
| S05 — Motor PDF | Pendiente | Validación, qpdf, firmas, protección de originales |
| S06 — Panel administrativo | Pendiente | Layout, dashboard, proyectos, API Keys, explorador |
| S07 — Laboratorio de optimización | Pendiente | Comparador, perfiles, notebook, pruebas de compresión |
| S08 — Seguridad y estabilización | Pendiente | Aislamiento, límites, auditoría, recuperación |
| S09 — Preparación para producción | Pendiente | Traefik, HTTPS, backups, restauración, VPS |

## 10. Funcionalidades completadas en S01

- Monorepo pnpm con paquetes `@unyx/shared`, `@unyx/storage-sdk`, `@unyx/api` y `@unyx/web`.
- Configuración de entorno validada con Zod y carga automática de `.env` en desarrollo.
- Fastify con Helmet, CORS configurable, rate limiting inicial, request ID y errores estandarizados.
- `GET /health` y `GET /ready` con chequeos reales de PostgreSQL y S3 e inyección de dependencias para pruebas.
- Swagger/OpenAPI en `/docs` y `/docs/json`.
- SDK de almacenamiento con `createS3Client`, `headBucket`, `bucketExists`, `ensureBucket`.
- Script `infrastructure/scripts/init-buckets.mjs` para crear el bucket de forma idempotente.
- Frontend Next.js mínimo con estado real de API, PostgreSQL y S3 (sin datos simulados).
- Dockerfiles multi-stage, Compose con health checks, dependencias ordenadas, volúmenes persistentes y puertos locales.
- Scripts de inicio y detención para PowerShell y shell POSIX.
- Pruebas unitarias de las rutas de sistema.

## 11. Funcionalidades pendientes

- Verificación real de `docker compose up -d --build` y de los health checks de contenedores en un host con Docker.
- Verificación de creación del bucket y conectividad API → PostgreSQL/S3 dentro de la red Docker.
- Verificación de persistencia tras `docker compose down` / `up` en un host con Docker.
- Todo el alcance de S02 a S09.

## 12. Pruebas realizadas y resultados reales

Fecha: 2026-12-29. Host Windows 11 Pro, PowerShell 5.1.

### 12.1 Verificación del entorno

| Verificación | Resultado |
|---|---|
| Node.js | `v26.15.1` (instalado vía pnpm, sin `npm` en PATH) |
| pnpm | `12.30.1` |
| Git | `2.56.1.windows.2` |
| Docker | **No instalado** (`docker`, `docker compose`, `docker-compose` no encontrados; `C:\Program Files\Docker` ausente; sin proceso Docker) |
| WSL | `wsl.exe --status` devuelve código 1 |
| Privilegios | Usuario sin privilegios administrativos |
| Puertos 3000, 4000, 5433, 9000, 9001 | Libres |
| Conectividad | Registro npm y Docker Hub accesibles |

### 12.2 Instalación, compilación y pruebas

| Comando | Resultado |
|---|---|
| `pnpm install` | Correcto tras aprobar script de build de `esbuild` (`allowBuilds` en `pnpm-workspace.yaml`). 265 paquetes. |
| `pnpm build` | Correcto en `@unyx/shared`, `@unyx/storage-sdk`, `@unyx/api` y `@unyx/web`. Next.js generó la ruta estática `/`. |
| `pnpm typecheck` | Correcto en los cuatro paquetes. |
| `pnpm --filter @unyx/api test` | **5/5 pruebas aprobadas** (`test/app.test.ts`). |

Pruebas unitarias cubiertas:

1. `GET /health` devuelve 200 con estado, servicio, versión, uptime y timestamp.
2. `GET /ready` devuelve 200 cuando las dependencias simuladas están arriba.
3. `GET /ready` devuelve 503 cuando una dependencia simulada está caída.
4. Ruta inexistente devuelve 404 con sobre de error estandarizado y `request_id`.
5. `/docs/json` devuelve OpenAPI 3.0.3 y `/docs` sirve Swagger UI.

### 12.3 Ejecución local sin Docker

| Prueba | Resultado real |
|---|---|
| `pnpm --filter @unyx/api start` | Servidor escuchando en puerto 4000 |
| `GET http://127.0.0.1:4000/health` | 200; `status: ok`, `service: unyx-storage-api`, `version: 0.1.0` |
| `GET http://127.0.0.1:4000/ready` | 503 esperado al no existir PostgreSQL/S3 locales; reporta `database.status: down` y `storage.status: down` con errores `ECONNREFUSED` en desarrollo |
| `GET http://127.0.0.1:4000/docs` | 200; HTML de Swagger UI |
| `GET http://127.0.0.1:4000/docs/json` | OpenAPI 3.0.3; rutas `/health` y `/ready` |
| `GET /does-not-exist` | 404 con `{ success: false, error: { code: "NOT_FOUND", request_id } }` |
| Preflight CORS desde `http://localhost:3000` | 204 con `access-control-allow-origin: http://localhost:3000` |
| `pnpm --filter @unyx/web start` + `GET http://127.0.0.1:3000/` | 200; título y sección de estado presentes |
| `node infrastructure/scripts/init-buckets.mjs` sin S3 | Salida JSON de error y código 1; valida carga de entorno y resolución del SDK |
| Parseo YAML de `docker-compose.yml` | Correcto; 5 servicios, 2 volúmenes, 1 red |

### 12.4 Pruebas NO ejecutadas (bloqueo Docker)

- `docker compose up -d --build`.
- Construcción de imágenes Docker de API y web.
- Inicialización real del bucket en RustFS.
- `/ready` con PostgreSQL y RustFS reales (200).
- Conectividad interna entre contenedores.
- Persistencia de volúmenes tras `docker compose down` y `up`.
- Health checks de contenedores.

**Estas pruebas no se declaran superadas.**

## 13. Problemas encontrados

1. **Docker Desktop no instalado** en el host local. No existe `docker`, `docker compose`, `docker-compose` ni WSL operativo; el usuario no es administrador. Esto bloquea los pasos 9–11 de S01 (levantar contenedores, conectividad y persistencia).
2. **MinIO archivado y sin imagen en Docker Hub.** Se documentó la sustitución por RustFS 1.1.0 en la sección 4.1.
3. **pnpm 12 bloquea scripts de build por defecto.** La instalación falló con `ERR_PNPM_IGNORED_BUILDS` para `esbuild`; se aprobó explícitamente con `allowBuilds`.
4. **Errores `AggregateError` con mensaje vacío** en Node 26 al conectar con `localhost` (resolución IPv6/IPv4). Se mejoró el formateo de errores en readiness e init-buckets para mostrar las causas internas solo en desarrollo.

## 14. Riesgos

- **Bloqueo de validación Docker:** sin un host con Docker no se puede cerrar la verificación de infraestructura de S01.
- **Madurez de RustFS:** proyecto activo pero más joven que MinIO; se mitiga fijando versión, validando operaciones reales en S03 y manteniendo SeaweedFS como alternativa documentada.
- **Credenciales de desarrollo:** `.env` contiene credenciales locales; `.env.example` usa placeholders. No deben reutilizarse en producción.
- **CSP deshabilitada en la API** para permitir Swagger UI en S01; revisar en S08 y gestionar CSP en el proxy/frontend.
- **Imágenes Docker grandes:** los Dockerfiles copian el workspace construido para S01; optimización de capas y prune pendiente para S09.
- **`NEXT_PUBLIC_API_URL` se fija en build:** requiere configuración correcta en despliegues futuros.

## 15. Próximos pasos

1. Instalar Docker Desktop con backend WSL2 (o habilitar un entorno con Docker) y verificar que `docker compose version` funcione.
2. Ejecutar `docker compose up -d --build` y comprobar:
   - `docker compose ps` con todos los servicios sanos.
   - `curl http://localhost:4000/ready` con estado `ready` (200).
   - `curl http://localhost:9000/health/ready` en RustFS.
   - Creación idempotente del bucket `unyx-storage`.
   - Persistencia tras `docker compose down` y `docker compose up -d` (sin `-v`).
3. Actualizar este documento con los resultados reales y cerrar S01.
4. Recibir autorización para iniciar S02 (Prisma, migraciones, usuarios, proyectos, API Keys, aislamiento).

## 16. Instrucciones de uso

```powershell
# Iniciar (construye imágenes y levanta servicios)
docker compose up -d --build

# Detener sin borrar datos
docker compose down

# Ver logs
docker compose logs -f unyx-storage-api unyx-storage-web

# Estado
docker compose ps
```

URLs locales:

| Servicio | URL |
|---|---|
| Frontend | http://localhost:3000 |
| API | http://localhost:4000 |
| Swagger | http://localhost:4000/docs |
| RustFS S3 API | http://localhost:9000 |
| RustFS Console | http://localhost:9001 (credenciales: `S3_ACCESS_KEY` / `S3_SECRET_KEY` locales) |
| PostgreSQL | localhost:5433 |
