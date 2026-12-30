import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
  API_KEY_SCOPES,
  type ApiKeyScope,
} from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import type { ApiKeysService } from "./api-keys.service.js";

export interface ApiKeysRoutesOptions {
  apiKeysService: ApiKeysService;
  guards: AuthGuards;
  config: AppConfig;
}

const scopeSchema = z.enum(
  [...API_KEY_SCOPES] as [ApiKeyScope, ...ApiKeyScope[]],
);

const expiresAtSchema = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value));

const projectIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const apiKeyParamsSchema = z.object({
  id: z.string().uuid(),
  keyId: z.string().uuid(),
});

const listApiKeysQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["ACTIVE", "REVOKED"]).optional(),
});

const createApiKeySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    scopes: z.array(scopeSchema).min(1).max(20).optional(),
    expires_at: expiresAtSchema.nullable().optional(),
  })
  .strict();

const rotateApiKeySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    scopes: z.array(scopeSchema).min(1).max(20).optional(),
    expires_at: expiresAtSchema.nullable().optional(),
    revoke_old: z.boolean().optional(),
  })
  .strict();

export const apiKeysRoutes: FastifyPluginAsync<ApiKeysRoutesOptions> = async (
  app,
  options,
) => {
  const { apiKeysService, guards, config } = options;
  const adminRateConfig = {
    rateLimit: {
      max: config.adminRateLimit.max,
      timeWindow: config.adminRateLimit.windowMs,
    },
  };

  app.get(
    "/api/v1/projects/:id/api-keys",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("MANAGER")],
      config: adminRateConfig,
      schema: {
        tags: ["API Keys"],
        summary: "Listar API Keys del proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(projectIdParamsSchema, request.params);
      const query = parseInput(listApiKeysQuerySchema, request.query);
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const result = await apiKeysService.list(
        request.projectAccess?.project.id ?? params.id,
        { ...(query.status ? { status: query.status } : {}) },
        pagination,
      );
      return {
        success: true,
        data: {
          items: result.items,
          pagination: buildPaginationMeta(
            result.total,
            pagination.page,
            pagination.limit,
          ),
        },
      };
    },
  );

  app.post(
    "/api/v1/projects/:id/api-keys",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("MANAGER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["API Keys"],
        summary: "Crear API Key",
        description:
          "Crea una API Key para el proyecto. La clave completa solo se devuelve en esta respuesta.",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      parseInput(projectIdParamsSchema, request.params);
      const input = parseInput(createApiKeySchema, request.body);
      const result = await apiKeysService.create(
        request.auth!,
        request.projectAccess!.project.id,
        input,
        request.id,
      );
      reply.code(201);
      return { success: true, data: result };
    },
  );

  app.get(
    "/api/v1/projects/:id/api-keys/:keyId",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("MANAGER")],
      config: adminRateConfig,
      schema: {
        tags: ["API Keys"],
        summary: "Consultar metadatos de API Key",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(apiKeyParamsSchema, request.params);
      const apiKey = await apiKeysService.get(
        request.projectAccess?.project.id ?? params.id,
        params.keyId,
      );
      return { success: true, data: { api_key: apiKey } };
    },
  );

  app.post(
    "/api/v1/projects/:id/api-keys/:keyId/revoke",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("MANAGER")],
      config: adminRateConfig,
      schema: {
        tags: ["API Keys"],
        summary: "Revocar API Key",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(apiKeyParamsSchema, request.params);
      const apiKey = await apiKeysService.revoke(
        request.auth!,
        request.projectAccess?.project.id ?? params.id,
        params.keyId,
        request.id,
      );
      return { success: true, data: { api_key: apiKey } };
    },
  );

  app.post(
    "/api/v1/projects/:id/api-keys/:keyId/rotate",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("MANAGER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["API Keys"],
        summary: "Rotar API Key",
        description:
          "Genera una nueva API Key. Por defecto la clave anterior permanece activa para una transición controlada; puede revocarse con revoke_old=true.",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(apiKeyParamsSchema, request.params);
      const input = parseInput(rotateApiKeySchema, request.body ?? {});
      const result = await apiKeysService.rotate(
        request.auth!,
        request.projectAccess?.project.id ?? params.id,
        params.keyId,
        input,
        request.id,
      );
      return { success: true, data: result };
    },
  );
};
