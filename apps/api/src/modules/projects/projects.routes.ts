import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import { toProjectResponse } from "./project.serializer.js";
import type { ProjectsService } from "./projects.service.js";

export interface ProjectsRoutesOptions {
  projectsService: ProjectsService;
  guards: AuthGuards;
  config: AppConfig;
}

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug format");

const mimeTypeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(127)
  .regex(
    /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/,
    "Invalid MIME type",
  );

const byteSizeSchema = z.union([
  z.number().int().nonnegative(),
  z.string().regex(/^\d{1,19}$/, "Invalid byte size"),
]);

const projectIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const memberParamsSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
});

const listProjectsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

const listMembersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const createProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: slugSchema.optional(),
    description: z.string().trim().max(2000).optional(),
    storage_quota_bytes: byteSizeSchema.optional().nullable(),
    max_file_size_bytes: byteSizeSchema.optional(),
    allowed_mime_types: z.array(mimeTypeSchema).min(1).max(50).optional(),
    default_visibility: z.enum(["PRIVATE", "PUBLIC"]).optional(),
  })
  .strict();

const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    storage_quota_bytes: byteSizeSchema.nullable().optional(),
    max_file_size_bytes: byteSizeSchema.optional(),
    allowed_mime_types: z.array(mimeTypeSchema).min(1).max(50).optional(),
    default_visibility: z.enum(["PRIVATE", "PUBLIC"]).optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "At least one field must be provided.",
  );

const addMemberSchema = z
  .object({
    user_id: z.string().uuid(),
    role: z.enum(["OWNER", "MANAGER", "READER"]),
  })
  .strict();

const updateMemberSchema = z
  .object({
    role: z.enum(["OWNER", "MANAGER", "READER"]),
  })
  .strict();

export const projectsRoutes: FastifyPluginAsync<ProjectsRoutesOptions> = async (
  app,
  options,
) => {
  const { projectsService, guards, config } = options;
  const adminRateConfig = {
    rateLimit: {
      max: config.adminRateLimit.max,
      timeWindow: config.adminRateLimit.windowMs,
    },
  };

  app.get(
    "/api/v1/projects",
    {
      preHandler: [guards.requireAuth],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Listar proyectos accesibles",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const query = parseInput(listProjectsQuerySchema, request.query);
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const result = await projectsService.list(
        request.auth!,
        {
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
    "/api/v1/projects",
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Crear proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const input = parseInput(createProjectSchema, request.body);
      const project = await projectsService.create(
        request.auth!,
        input,
        request.id,
      );
      reply.code(201);
      return { success: true, data: { project } };
    },
  );

  app.get(
    "/api/v1/projects/:id",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("READER")],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Consultar proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      return {
        success: true,
        data: {
          project: toProjectResponse(request.projectAccess!.project),
          project_role: request.projectAccess!.projectRole,
        },
      };
    },
  );

  app.patch(
    "/api/v1/projects/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("OWNER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Actualizar proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const input = parseInput(updateProjectSchema, request.body);
      const project = await projectsService.update(
        request.auth!,
        request.projectAccess!.project,
        input,
        request.id,
      );
      return { success: true, data: { project } };
    },
  );

  app.post(
    "/api/v1/projects/:id/suspend",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("OWNER")],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Suspender proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const project = await projectsService.suspend(
        request.auth!,
        request.projectAccess!.project,
        request.id,
      );
      return { success: true, data: { project } };
    },
  );

  app.post(
    "/api/v1/projects/:id/reactivate",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("OWNER")],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Reactivar proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const project = await projectsService.reactivate(
        request.auth!,
        request.projectAccess!.project,
        request.id,
      );
      return { success: true, data: { project } };
    },
  );

  app.post(
    "/api/v1/projects/:id/archive",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("OWNER")],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Archivar proyecto",
        description:
          "Archiva el proyecto sin eliminar archivos de Cloudflare R2 ni datos.",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const project = await projectsService.archive(
        request.auth!,
        request.projectAccess!.project,
        request.id,
      );
      return { success: true, data: { project } };
    },
  );

  app.get(
    "/api/v1/projects/:id/members",
    {
      preHandler: [guards.requireAuth, guards.requireProjectRole("READER")],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Listar miembros del proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      parseInput(projectIdParamsSchema, request.params);
      const query = parseInput(listMembersQuerySchema, request.query);
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const result = await projectsService.listMembers(
        request.projectAccess!.project.id,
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
    "/api/v1/projects/:id/members",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("OWNER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Asignar miembro al proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      parseInput(projectIdParamsSchema, request.params);
      const input = parseInput(addMemberSchema, request.body);
      const member = await projectsService.addMember(
        request.auth!,
        request.projectAccess!.project.id,
        input,
        request.id,
      );
      reply.code(201);
      return { success: true, data: { member } };
    },
  );

  app.patch(
    "/api/v1/projects/:id/members/:userId",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("OWNER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Cambiar rol de miembro",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(memberParamsSchema, request.params);
      const input = parseInput(updateMemberSchema, request.body);
      const member = await projectsService.updateMemberRole(
        request.auth!,
        request.projectAccess!.project.id,
        params.userId,
        input,
        request.id,
      );
      return { success: true, data: { member } };
    },
  );

  app.delete(
    "/api/v1/projects/:id/members/:userId",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectRole("OWNER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Projects"],
        summary: "Eliminar miembro del proyecto",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(memberParamsSchema, request.params);
      const result = await projectsService.removeMember(
        request.auth!,
        request.projectAccess!.project.id,
        params.userId,
        request.id,
      );
      return { success: true, data: result };
    },
  );
};
