import type { FastifyPluginAsync } from "fastify";
import {
  SERVICE_NAMES,
  UNYX_STORAGE_VERSION,
  type HealthResponse,
} from "@unyx/shared";
import type { ReadinessChecker } from "./readiness.service.js";

export interface HealthRoutesOptions {
  readiness: ReadinessChecker;
}

const databaseCheckSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "latency_ms"],
  properties: {
    status: { type: "string", enum: ["up", "down"] },
    latency_ms: { type: "number", minimum: 0 },
    error: { type: "string" },
  },
} as const;

const storageCheckSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "provider",
    "status",
    "integration_status",
    "verified",
    "required",
    "message",
  ],
  properties: {
    provider: { type: "string" },
    status: { type: "string", enum: ["not_verified", "up", "down"] },
    integration_status: {
      type: "string",
      enum: ["pending_integration", "integrated"],
    },
    verified: { type: "boolean" },
    required: { type: "boolean" },
    message: { type: "string" },
    latency_ms: { type: "number", minimum: 0 },
    error: { type: "string" },
  },
} as const;

const readinessResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "service", "timestamp", "checks"],
  properties: {
    status: { type: "string", enum: ["ready", "not_ready"] },
    service: { type: "string" },
    timestamp: { type: "string", format: "date-time" },
    checks: {
      type: "object",
      additionalProperties: false,
      required: ["database", "storage"],
      properties: {
        database: databaseCheckSchema,
        storage: storageCheckSchema,
      },
    },
  },
} as const;

const healthResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "service", "version"],
  properties: {
    status: { type: "string", enum: ["ok"] },
    service: { type: "string" },
    version: { type: "string" },
  },
} as const;

export const healthRoutes: FastifyPluginAsync<HealthRoutesOptions> = async (
  app,
  options,
) => {
  app.get(
    "/health",
    {
      schema: {
        tags: ["System"],
        summary: "Liveness probe",
        description:
          "Confirma que el proceso de la API está activo. No verifica dependencias externas.",
        response: {
          200: healthResponseSchema,
        },
      },
    },
    async (): Promise<HealthResponse> => ({
      status: "ok",
      service: SERVICE_NAMES.api,
      version: UNYX_STORAGE_VERSION,
    }),
  );

  app.get(
    "/ready",
    {
      schema: {
        tags: ["System"],
        summary: "Readiness probe",
        description:
          "Verifica la disponibilidad de PostgreSQL mediante Prisma y de Cloudflare R2 mediante una operación de solo lectura con caché breve. Devuelve 503 si alguna dependencia requerida no está disponible.",
        response: {
          200: readinessResponseSchema,
          503: readinessResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const result = await options.readiness();

      if (result.status !== "ready") {
        reply.code(503);
      }

      return result;
    },
  );
};
