import type { FastifyPluginAsync } from "fastify";
import {
  SERVICE_NAMES,
  UNYX_STORAGE_VERSION,
  type HealthResponse,
} from "@unyx/shared";
import type { ReadinessChecker } from "../services/readiness.js";

export interface HealthRoutesOptions {
  readiness: ReadinessChecker;
}

const dependencyCheckSchema = {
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
  required: ["status", "latency_ms", "bucket", "endpoint"],
  properties: {
    status: { type: "string", enum: ["up", "down"] },
    latency_ms: { type: "number", minimum: 0 },
    bucket: { type: "string" },
    endpoint: { type: "string" },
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
        database: dependencyCheckSchema,
        storage: storageCheckSchema,
      },
    },
  },
} as const;

const healthResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "service", "version", "uptime_seconds", "timestamp"],
  properties: {
    status: { type: "string", enum: ["ok"] },
    service: { type: "string" },
    version: { type: "string" },
    uptime_seconds: { type: "integer", minimum: 0 },
    timestamp: { type: "string", format: "date-time" },
  },
} as const;

export const healthRoutes: FastifyPluginAsync<HealthRoutesOptions> = async (
  app,
  options,
) => {
  const startedAt = Date.now();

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
      uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    }),
  );

  app.get(
    "/ready",
    {
      schema: {
        tags: ["System"],
        summary: "Readiness probe",
        description:
          "Verifica la conectividad con PostgreSQL y el bucket S3 configurado. Devuelve 503 si alguna dependencia falla.",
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
