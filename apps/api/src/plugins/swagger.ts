import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { UNYX_STORAGE_VERSION } from "@unyx/shared";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";

export async function registerSwagger(
  app: FastifyInstance,
  config: AppConfig,
): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "UNYX Storage API",
        description:
          "API REST del microservicio UNYX Storage. S04: API de almacenamiento con Cloudflare R2, autenticación por API Key, proyectos, API Keys y auditoría.",
        version: UNYX_STORAGE_VERSION,
      },
      tags: [
        { name: "System", description: "Salud, disponibilidad e información del servicio" },
        { name: "Auth", description: "Autenticación administrativa y sesiones" },
        { name: "Users", description: "Administración de usuarios" },
        { name: "Projects", description: "Proyectos y miembros" },
        { name: "API Keys", description: "Gestión de API Keys por proyecto" },
        { name: "Audit", description: "Registros de auditoría" },
        { name: "Files", description: "Almacenamiento de archivos (API Key)" },
        { name: "Storage", description: "Estadísticas de almacenamiento (API Key)" },
        { name: "Internal Test", description: "Rutas internas solo de pruebas (no producción)" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
          apiKeyAuth: {
            type: "apiKey",
            in: "header",
            name: "X-API-Key",
          },
        },
      },
      servers: [
        {
          url: `http://localhost:${config.apiPort}`,
          description: "Entorno local",
        },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: false,
    },
    staticCSP: false,
  });
}
