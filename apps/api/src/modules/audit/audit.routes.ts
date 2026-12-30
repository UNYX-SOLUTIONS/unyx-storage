import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AuditLogFilters, AuditService } from "./audit.service.js";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";

export interface AuditRoutesOptions {
  auditService: AuditService;
  guards: AuthGuards;
  config: AppConfig;
}

const auditFiltersShape = {
  actor_user_id: z.string().uuid().optional(),
  actor_api_key_id: z.string().uuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  resource_type: z.string().trim().min(1).max(100).optional(),
  outcome: z.enum(["SUCCESS", "FAILURE"]).optional(),
  from: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  to: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
};

const globalAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  project_id: z.string().uuid().optional(),
  ...auditFiltersShape,
});

const projectAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  ...auditFiltersShape,
});

function toAuditFilters(
  query: z.infer<typeof projectAuditQuerySchema>,
  projectId?: string,
): AuditLogFilters {
  return {
    ...(projectId ? { projectId } : {}),
    ...(query.actor_user_id ? { actorUserId: query.actor_user_id } : {}),
    ...(query.actor_api_key_id
      ? { actorApiKeyId: query.actor_api_key_id }
      : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.resource_type ? { resourceType: query.resource_type } : {}),
    ...(query.outcome ? { outcome: query.outcome } : {}),
    ...(query.from ? { from: query.from } : {}),
    ...(query.to ? { to: query.to } : {}),
  };
}

export const auditRoutes: FastifyPluginAsync<AuditRoutesOptions> = async (
  app,
  options,
) => {
  const { auditService, guards, config } = options;
  const adminRateConfig = {
    rateLimit: {
      max: config.adminRateLimit.max,
      timeWindow: config.adminRateLimit.windowMs,
    },
  };

  app.get(
    "/api/v1/audit-logs",
    {
      preHandler: [guards.requireAuth, guards.requireSuperAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Audit"],
        summary: "Listar registros de auditoría globales",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const query = parseInput(globalAuditQuerySchema, request.query);
      if (query.from && query.to && query.from > query.to) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "`from` must be earlier than or equal to `to`.",
        );
      }
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const filters = toAuditFilters(query, query.project_id);
      const result = await auditService.list(filters, pagination);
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

  app.get(
    "/api/v1/projects/:id/audit-logs",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("MANAGER"),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Audit"],
        summary: "Listar auditoría de un proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const query = parseInput(projectAuditQuerySchema, request.query);
      if (query.from && query.to && query.from > query.to) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "`from` must be earlier than or equal to `to`.",
        );
      }
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const filters = toAuditFilters(
        query,
        request.projectAccess!.project.id,
      );
      const result = await auditService.list(filters, pagination);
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
};
