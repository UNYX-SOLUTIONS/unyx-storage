# Seguridad — UNYX Storage

Documento vivo. Refleja controles implementados y pendientes por fase.

## Implementado en S01

- **Variables de entorno** para credenciales; `.env` ignorado por Git. `.env.example` solo contiene placeholders locales.
- **Aislamiento de red:** PostgreSQL y RustFS se comunican por la red interna de Docker; sus puertos se publican únicamente en `127.0.0.1` para desarrollo.
- **S3 no expuesto a internet:** solo se publica en localhost en el entorno local; en el VPS no deberá publicarse.
- **Headers de seguridad:** `@fastify/helmet` (con CSP deshabilitada temporalmente para Swagger UI).
- **CORS configurable** mediante `CORS_ORIGINS`.
- **Rate limiting global** inicial mediante `@fastify/rate-limit`.
- **Request ID** por petición (`x-request-id`), incluido en errores.
- **Errores estandarizados** sin trazas internas en producción.
- **Readiness** sin detalles internos de error en `NODE_ENV=production`.
- **Contenedores:** API y web se ejecutan como usuario no root (`USER node`); `no-new-privileges:true` en servicios; imagen RustFS se ejecuta con su usuario no root por defecto.
- **Imagen S3 fijada** a `rustfs/rustfs:1.1.0`.
- **Bucket privado por defecto**, creado por `unyx-storage-init`.
- **Sin carga desde URLs remotas** en esta fase (no expone SSRF).
- **Sin conexiones a producción** ni credenciales reales en el repositorio.

## Pendiente (fases posteriores)

- S02: API Keys generadas criptográficamente, almacenamiento de hashes, visualización única, revocación, autenticación administrativa, aislamiento entre proyectos.
- S03: validación real de MIME, sanitización de nombres, protección path traversal, URLs firmadas con expiración, archivos privados por defecto, límites de tamaño.
- S04/S05: límites de píxeles/memoria/concurrencia, validación de archivos maliciosos, protección de PDF firmados.
- S08: auditoría completa, rate limiting por API Key, recuperación de huérfanos, revisión CSP, hardening de contenedores, pruebas de aislamiento.

## Credenciales locales

Los valores de `.env.example` y del `.env` local son exclusivamente para desarrollo. Deben rotarse y sustituirse por secretos robustos en cualquier entorno compartido o de producción.
