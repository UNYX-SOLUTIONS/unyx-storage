import type {
  Prisma,
  PrismaClient,
  User,
  UserRole,
  UserStatus,
} from "@prisma/client";
import { AppError } from "../../utils/app-error.js";
import { isPrismaError } from "../../utils/prisma-errors.js";
import type { Pagination } from "../../utils/pagination.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.types.js";
import { hashPassword } from "../auth/password.js";
import type { SafeUser } from "./user.serializer.js";
import { toSafeUser } from "./user.serializer.js";

export interface UserListFilters {
  role?: UserRole;
  status?: UserStatus;
  search?: string;
}

export interface CreateUserInput {
  email: string;
  name: string;
  password: string;
  role?: UserRole;
  status?: UserStatus;
}

export interface UpdateUserInput {
  name?: string;
  role?: UserRole;
  status?: UserStatus;
}

export interface UsersService {
  list(
    filters: UserListFilters,
    pagination: Pagination,
  ): Promise<{ items: SafeUser[]; total: number }>;
  getById(userId: string): Promise<SafeUser>;
  create(
    actor: AuthContext,
    input: CreateUserInput,
    requestId: string,
  ): Promise<SafeUser>;
  update(
    actor: AuthContext,
    userId: string,
    input: UpdateUserInput,
    requestId: string,
  ): Promise<SafeUser>;
}

export function createUsersService(
  prisma: PrismaClient,
  audit: AuditService,
): UsersService {
  return {
    async list(filters, pagination) {
      const where: Prisma.UserWhereInput = {
        ...(filters.role ? { role: filters.role } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.search
          ? {
              OR: [
                { email: { contains: filters.search, mode: "insensitive" } },
                { name: { contains: filters.search, mode: "insensitive" } },
              ],
            }
          : {}),
      };

      const [users, total] = await Promise.all([
        prisma.user.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.user.count({ where }),
      ]);

      return { items: users.map(toSafeUser), total };
    },

    async getById(userId) {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }
      return toSafeUser(user);
    },

    async create(actor, input, requestId) {
      const role: UserRole = input.role ?? "VIEWER";
      const status: UserStatus = input.status ?? "ACTIVE";

      if (role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Only a SUPER_ADMIN can create SUPER_ADMIN users.",
        );
      }

      const passwordHash = await hashPassword(input.password);

      let user: User;
      try {
        user = await prisma.user.create({
          data: {
            email: input.email.trim().toLowerCase(),
            name: input.name.trim(),
            passwordHash,
            role,
            status,
          },
        });
      } catch (error) {
        if (isPrismaError(error, "P2002")) {
          throw new AppError(
            409,
            "EMAIL_ALREADY_EXISTS",
            "A user with this email already exists.",
          );
        }
        throw error;
      }

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        action: "USER_CREATED",
        resourceType: "user",
        resourceId: user.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { role: user.role, status: user.status },
      });

      return toSafeUser(user);
    },

    async update(actor, userId, input, requestId) {
      const target = await prisma.user.findUnique({ where: { id: userId } });
      if (!target) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      if (target.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Only a SUPER_ADMIN can modify a SUPER_ADMIN user.",
        );
      }

      if (input.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Only a SUPER_ADMIN can assign the SUPER_ADMIN role.",
        );
      }

      if (target.id === actor.userId) {
        if (input.status === "DISABLED") {
          throw new AppError(
            409,
            "SELF_MODIFICATION_NOT_ALLOWED",
            "You cannot disable your own account.",
          );
        }
        if (input.role !== undefined && input.role !== target.role) {
          throw new AppError(
            409,
            "SELF_MODIFICATION_NOT_ALLOWED",
            "You cannot change your own role.",
          );
        }
      }

      const disabling =
        input.status === "DISABLED" && target.status !== "DISABLED";
      const removesLastSuperAdmin =
        target.role === "SUPER_ADMIN" &&
        ((input.role !== undefined && input.role !== "SUPER_ADMIN") ||
          disabling);

      if (removesLastSuperAdmin) {
        const activeSuperAdmins = await prisma.user.count({
          where: { role: "SUPER_ADMIN", status: "ACTIVE" },
        });
        if (activeSuperAdmins <= 1) {
          throw new AppError(
            409,
            "LAST_SUPER_ADMIN",
            "At least one active SUPER_ADMIN must remain.",
          );
        }
      }

      const data: Prisma.UserUpdateInput = {};
      if (input.name !== undefined) {
        data.name = input.name.trim();
      }
      if (input.role !== undefined) {
        data.role = input.role;
      }
      if (input.status !== undefined) {
        data.status = input.status;
      }
      if (disabling) {
        data.tokenVersion = { increment: 1 };
      }

      const updated = await prisma.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: target.id },
          data,
        });

        if (disabling) {
          const now = new Date();
          await tx.refreshSession.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: now, lastUsedAt: now },
          });
        }

        return user;
      });

      const metadata: Record<string, unknown> = {};
      if (input.role !== undefined && input.role !== target.role) {
        metadata.role = { from: target.role, to: input.role };
      }
      if (input.status !== undefined && input.status !== target.status) {
        metadata.status = { from: target.status, to: input.status };
      }
      if (input.name !== undefined && input.name.trim() !== target.name) {
        metadata.name_changed = true;
      }

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        action: "USER_UPDATED",
        resourceType: "user",
        resourceId: target.id,
        outcome: "SUCCESS",
        requestId,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      });

      return toSafeUser(updated);
    },
  };
}
