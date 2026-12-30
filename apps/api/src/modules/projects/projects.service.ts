import { randomUUID } from "node:crypto";
import type {
  Prisma,
  PrismaClient,
  Project,
  ProjectMemberRole,
  ProjectStatus,
  StorageVisibility,
} from "@prisma/client";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { parseBigIntInput } from "../../utils/bigint.js";
import { isPrismaError } from "../../utils/prisma-errors.js";
import type { Pagination } from "../../utils/pagination.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.types.js";
import {
  toProjectMemberResponse,
  toProjectResponse,
  type ProjectMemberResponse,
  type ProjectResponse,
} from "./project.serializer.js";

export const DEFAULT_PROJECT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "application/pdf",
];

export interface ProjectListFilters {
  status?: ProjectStatus;
  search?: string;
}

export interface CreateProjectInput {
  name: string;
  slug?: string;
  description?: string;
  storage_quota_bytes?: number | string | null;
  max_file_size_bytes?: number | string;
  allowed_mime_types?: string[];
  default_visibility?: StorageVisibility;
}

export interface UpdateProjectInput {
  name?: string;
  slug?: string;
  description?: string | null;
  storage_quota_bytes?: number | string | null;
  max_file_size_bytes?: number | string;
  allowed_mime_types?: string[];
  default_visibility?: StorageVisibility;
}

export interface AddProjectMemberInput {
  user_id: string;
  role: ProjectMemberRole;
}

export interface UpdateProjectMemberInput {
  role: ProjectMemberRole;
}

export interface ProjectsService {
  list(
    actor: AuthContext,
    filters: ProjectListFilters,
    pagination: Pagination,
  ): Promise<{ items: ProjectResponse[]; total: number }>;
  create(
    actor: AuthContext,
    input: CreateProjectInput,
    requestId: string,
  ): Promise<ProjectResponse>;
  update(
    actor: AuthContext,
    project: Project,
    input: UpdateProjectInput,
    requestId: string,
  ): Promise<ProjectResponse>;
  suspend(
    actor: AuthContext,
    project: Project,
    requestId: string,
  ): Promise<ProjectResponse>;
  reactivate(
    actor: AuthContext,
    project: Project,
    requestId: string,
  ): Promise<ProjectResponse>;
  archive(
    actor: AuthContext,
    project: Project,
    requestId: string,
  ): Promise<ProjectResponse>;
  listMembers(
    projectId: string,
    pagination: Pagination,
  ): Promise<{ items: ProjectMemberResponse[]; total: number }>;
  addMember(
    actor: AuthContext,
    projectId: string,
    input: AddProjectMemberInput,
    requestId: string,
  ): Promise<ProjectMemberResponse>;
  updateMemberRole(
    actor: AuthContext,
    projectId: string,
    targetUserId: string,
    input: UpdateProjectMemberInput,
    requestId: string,
  ): Promise<ProjectMemberResponse>;
  removeMember(
    actor: AuthContext,
    projectId: string,
    targetUserId: string,
    requestId: string,
  ): Promise<{ removed: true }>;
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function createProjectsService(
  prisma: PrismaClient,
  config: AppConfig,
  audit: AuditService,
): ProjectsService {
  const defaultMaxFileSizeBytes = BigInt(config.limits.maxUploadSizeMb * 1024 * 1024);

  async function countProjectOwners(projectId: string): Promise<number> {
    return prisma.projectMember.count({
      where: { projectId, role: "OWNER" },
    });
  }

  return {
    async list(actor, filters, pagination) {
      const where: Prisma.ProjectWhereInput = {
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.search
          ? {
              OR: [
                { name: { contains: filters.search, mode: "insensitive" } },
                { slug: { contains: filters.search, mode: "insensitive" } },
              ],
            }
          : {}),
        ...(actor.role === "SUPER_ADMIN"
          ? {}
          : { members: { some: { userId: actor.userId } } }),
      };

      const [projects, total] = await Promise.all([
        prisma.project.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.project.count({ where }),
      ]);

      return { items: projects.map(toProjectResponse), total };
    },

    async create(actor, input, requestId) {
      const projectId = randomUUID();
      const slug = (input.slug ?? slugify(input.name)).trim().toLowerCase();
      if (!slug) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "A valid slug is required to create a project.",
        );
      }

      const storageQuotaBytes =
        input.storage_quota_bytes === undefined ||
        input.storage_quota_bytes === null
          ? null
          : parseBigIntInput(input.storage_quota_bytes, "storage_quota_bytes");
      const maxFileSizeBytes =
        input.max_file_size_bytes === undefined
          ? defaultMaxFileSizeBytes
          : parseBigIntInput(input.max_file_size_bytes, "max_file_size_bytes");
      if (maxFileSizeBytes <= 0n) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "max_file_size_bytes must be greater than zero.",
        );
      }

      const allowedMimeTypes =
        input.allowed_mime_types?.map((value) => value.trim().toLowerCase()) ??
        [...DEFAULT_PROJECT_MIME_TYPES];
      const defaultVisibility = input.default_visibility ?? "PRIVATE";

      let project: Project;
      try {
        project = await prisma.$transaction(async (tx) => {
          const created = await tx.project.create({
            data: {
              id: projectId,
              name: input.name.trim(),
              slug,
              description: input.description?.trim() ?? null,
              storagePrefix: `projects/${projectId}/`,
              storageQuotaBytes,
              maxFileSizeBytes,
              allowedMimeTypes,
              defaultVisibility,
            },
          });

          if (actor.role === "ADMIN") {
            await tx.projectMember.create({
              data: {
                projectId: created.id,
                userId: actor.userId,
                role: "OWNER",
              },
            });
          }

          return created;
        });
      } catch (error) {
        if (isPrismaError(error, "P2002")) {
          throw new AppError(
            409,
            "SLUG_ALREADY_EXISTS",
            "A project with this slug already exists.",
          );
        }
        throw error;
      }

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId: project.id,
        action: "PROJECT_CREATED",
        resourceType: "project",
        resourceId: project.id,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          slug: project.slug,
          default_visibility: project.defaultVisibility,
        },
      });

      return toProjectResponse(project);
    },

    async update(actor, project, input, requestId) {
      const data: Prisma.ProjectUpdateInput = {};
      const changedFields: string[] = [];

      if (input.name !== undefined) {
        data.name = input.name.trim();
        changedFields.push("name");
      }
      if (input.slug !== undefined) {
        data.slug = input.slug.trim().toLowerCase();
        changedFields.push("slug");
      }
      if (input.description !== undefined) {
        data.description = input.description === null ? null : input.description.trim();
        changedFields.push("description");
      }
      if (input.storage_quota_bytes !== undefined) {
        data.storageQuotaBytes =
          input.storage_quota_bytes === null
            ? null
            : parseBigIntInput(input.storage_quota_bytes, "storage_quota_bytes");
        changedFields.push("storage_quota_bytes");
      }
      if (input.max_file_size_bytes !== undefined) {
        const value = parseBigIntInput(
          input.max_file_size_bytes,
          "max_file_size_bytes",
        );
        if (value <= 0n) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            "max_file_size_bytes must be greater than zero.",
          );
        }
        data.maxFileSizeBytes = value;
        changedFields.push("max_file_size_bytes");
      }
      if (input.allowed_mime_types !== undefined) {
        data.allowedMimeTypes = input.allowed_mime_types.map((value) =>
          value.trim().toLowerCase(),
        );
        changedFields.push("allowed_mime_types");
      }
      if (input.default_visibility !== undefined) {
        data.defaultVisibility = input.default_visibility;
        changedFields.push("default_visibility");
      }

      if (changedFields.length === 0) {
        throw new AppError(400, "VALIDATION_ERROR", "At least one field must be provided.");
      }

      let updated: Project;
      try {
        updated = await prisma.project.update({
          where: { id: project.id },
          data,
        });
      } catch (error) {
        if (isPrismaError(error, "P2002")) {
          throw new AppError(
            409,
            "SLUG_ALREADY_EXISTS",
            "A project with this slug already exists.",
          );
        }
        throw error;
      }

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId: project.id,
        action: "PROJECT_UPDATED",
        resourceType: "project",
        resourceId: project.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { changed_fields: changedFields },
      });

      return toProjectResponse(updated);
    },

    async suspend(actor, project, requestId) {
      if (project.status === "ARCHIVED") {
        throw new AppError(
          409,
          "INVALID_PROJECT_STATE",
          "Archived projects cannot be suspended.",
        );
      }
      if (project.status === "SUSPENDED") {
        return toProjectResponse(project);
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data: { status: "SUSPENDED" },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId: project.id,
        action: "PROJECT_SUSPENDED",
        resourceType: "project",
        resourceId: project.id,
        outcome: "SUCCESS",
        requestId,
      });

      return toProjectResponse(updated);
    },

    async reactivate(actor, project, requestId) {
      if (project.status === "ARCHIVED") {
        throw new AppError(
          409,
          "INVALID_PROJECT_STATE",
          "Archived projects cannot be reactivated.",
        );
      }
      if (project.status === "ACTIVE") {
        return toProjectResponse(project);
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data: { status: "ACTIVE" },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId: project.id,
        action: "PROJECT_REACTIVATED",
        resourceType: "project",
        resourceId: project.id,
        outcome: "SUCCESS",
        requestId,
      });

      return toProjectResponse(updated);
    },

    async archive(actor, project, requestId) {
      if (project.status === "ARCHIVED") {
        return toProjectResponse(project);
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data: { status: "ARCHIVED", archivedAt: new Date() },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId: project.id,
        action: "PROJECT_ARCHIVED",
        resourceType: "project",
        resourceId: project.id,
        outcome: "SUCCESS",
        requestId,
      });

      return toProjectResponse(updated);
    },

    async listMembers(projectId, pagination) {
      const [members, total] = await Promise.all([
        prisma.projectMember.findMany({
          where: { projectId },
          include: { user: true },
          orderBy: { createdAt: "asc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.projectMember.count({ where: { projectId } }),
      ]);

      return {
        items: members.map(toProjectMemberResponse),
        total,
      };
    },

    async addMember(actor, projectId, input, requestId) {
      const user = await prisma.user.findUnique({
        where: { id: input.user_id },
      });
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }
      if (user.status !== "ACTIVE") {
        throw new AppError(
          409,
          "USER_DISABLED",
          "Disabled users cannot be added to projects.",
        );
      }

      let member: Prisma.ProjectMemberGetPayload<{ include: { user: true } }>;
      try {
        member = await prisma.projectMember.create({
          data: {
            projectId,
            userId: input.user_id,
            role: input.role,
          },
          include: { user: true },
        });
      } catch (error) {
        if (isPrismaError(error, "P2002")) {
          throw new AppError(
            409,
            "MEMBER_ALREADY_EXISTS",
            "The user is already a member of this project.",
          );
        }
        throw error;
      }

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "PROJECT_MEMBER_ADDED",
        resourceType: "project_member",
        resourceId: member.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { user_id: member.userId, role: member.role },
      });

      return toProjectMemberResponse(member);
    },

    async updateMemberRole(actor, projectId, targetUserId, input, requestId) {
      const membership = await prisma.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId: targetUserId },
        },
      });
      if (!membership) {
        throw new AppError(
          404,
          "MEMBER_NOT_FOUND",
          "Project member not found.",
        );
      }

      if (
        membership.role === "OWNER" &&
        input.role !== "OWNER" &&
        (await countProjectOwners(projectId)) <= 1
      ) {
        throw new AppError(
          409,
          "LAST_PROJECT_OWNER",
          "At least one project OWNER must remain.",
        );
      }

      const updated = await prisma.projectMember.update({
        where: { id: membership.id },
        data: { role: input.role },
        include: { user: true },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "PROJECT_MEMBER_ROLE_CHANGED",
        resourceType: "project_member",
        resourceId: membership.id,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          user_id: targetUserId,
          from_role: membership.role,
          to_role: input.role,
        },
      });

      return toProjectMemberResponse(updated);
    },

    async removeMember(actor, projectId, targetUserId, requestId) {
      const membership = await prisma.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId: targetUserId },
        },
      });
      if (!membership) {
        throw new AppError(
          404,
          "MEMBER_NOT_FOUND",
          "Project member not found.",
        );
      }

      if (
        membership.role === "OWNER" &&
        (await countProjectOwners(projectId)) <= 1
      ) {
        throw new AppError(
          409,
          "LAST_PROJECT_OWNER",
          "At least one project OWNER must remain.",
        );
      }

      await prisma.projectMember.delete({ where: { id: membership.id } });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "PROJECT_MEMBER_REMOVED",
        resourceType: "project_member",
        resourceId: membership.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { user_id: targetUserId, role: membership.role },
      });

      return { removed: true };
    },
  };
}
