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
          "API REST del microservicio UNYX Storage. Documentación inicial de la fase S01 (health checks).",
        version: UNYX_STORAGE_VERSION,
      },
      tags: [
        {
          name: "System",
          description: "Endpoints de salud y disponibilidad del servicio",
        },
      ],
      servers: [
        {
          url: `http://localhost:${config.port}`,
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
