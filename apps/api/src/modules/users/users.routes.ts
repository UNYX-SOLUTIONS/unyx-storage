import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import { passwordSchema } from "../auth/password.js";
import type { UsersService } from "./users.service.js";

export interface UsersRoutesOptions {
  usersService: UsersService;
  guards: AuthGuards;
  config: AppConfig;
}

const userIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(["SUPER_ADMIN", "ADMIN", "VIEWER"]).optional(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

const createUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    name: z.string().trim().min(2).max(100),
    password: passwordSchema,
    role: z.enum(["SUPER_ADMIN", "ADMIN", "VIEWER"]).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  })
  .strict();

const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    role: z.enum(["SUPER_ADMIN", "ADMIN", "VIEWER"]).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.role !== undefined ||
      value.status !== undefined,
    "At least one field must be provided.",
  );

export const usersRoutes: FastifyPluginAsync<UsersRoutesOptions> = async (
  app,
  options,
) => {
  const { usersService, guards, config } = options;
  const adminRateConfig = {
    rateLimit: {
      max: config.adminRateLimit.max,
      timeWindow: config.adminRateLimit.windowMs,
    },
  };

  app.get(
    "/api/v1/users",
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Users"],
        summary: "Listar usuarios",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const query = parseInput(listUsersQuerySchema, request.query);
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const result = await usersService.list(
        {
          ...(query.role ? { role: query.role } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.search ? { search: query.search } : {}),
        },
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
    "/api/v1/users",
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Users"],
        summary: "Crear usuario",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const input = parseInput(createUserSchema, request.body);
      const user = await usersService.create(
        request.auth!,
        input,
        request.id,
      );
      reply.code(201);
      return { success: true, data: { user } };
    },
  );

  app.get(
    "/api/v1/users/:id",
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Users"],
        summary: "Consultar usuario",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const { id } = parseInput(userIdParamsSchema, request.params);
      const user = await usersService.getById(id);
      return { success: true, data: { user } };
    },
  );

  app.patch(
    "/api/v1/users/:id",
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Users"],
        summary: "Actualizar usuario",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const { id } = parseInput(userIdParamsSchema, request.params);
      const input = parseInput(updateUserSchema, request.body);
      const user = await usersService.update(
        request.auth!,
        id,
        input,
        request.id,
      );
      return { success: true, data: { user } };
    },
  );
};
