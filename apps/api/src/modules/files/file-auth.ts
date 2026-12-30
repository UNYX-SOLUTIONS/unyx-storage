import type { ProjectMemberRole } from "@prisma/client";
import type { ApiKeyScope } from "@unyx/shared";
import type {
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { AppError } from "../../utils/app-error.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import type { FileActor } from "./files.service.js";

export type FilePermission =
  | "upload"
  | "list"
  | "read"
  | "signed-url"
  | "metadata"
  | "delete"
  | "stats";

interface PermissionMapping {
  scope: ApiKeyScope;
  role: ProjectMemberRole;
  requireActive: boolean;
}

const PERMISSIONS: Record<FilePermission, PermissionMapping> = {
  upload: { scope: "files:upload", role: "MANAGER", requireActive: true },
  list: { scope: "files:list", role: "READER", requireActive: false },
  read: { scope: "files:read", role: "READER", requireActive: false },
  "signed-url": {
    scope: "files:signed-url",
    role: "READER",
    requireActive: false,
  },
  metadata: { scope: "files:metadata", role: "MANAGER", requireActive: true },
  delete: { scope: "files:delete", role: "OWNER", requireActive: true },
  stats: { scope: "storage:stats", role: "READER", requireActive: false },
};

type GuardInvoker = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void> | void;

async function invokeGuard(
  guard: preHandlerHookHandler,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  await (guard as unknown as GuardInvoker)(request, reply);
}

export function createFileAccessGuard(
  guards: AuthGuards,
): (permission: FilePermission) => preHandlerHookHandler {
  return (permission) => {
    const mapping = PERMISSIONS[permission];
    return async (request, reply) => {
      const apiKeyHeader = request.headers["x-api-key"];
      const hasApiKey =
        typeof apiKeyHeader === "string" && apiKeyHeader.trim().length > 0;

      if (hasApiKey) {
        await invokeGuard(guards.requireApiKey, request, reply);
        await invokeGuard(guards.requireScope(mapping.scope), request, reply);
        return;
      }

      const authorization = request.headers.authorization;
      if (
        typeof authorization === "string" &&
        authorization.trim().length > 0
      ) {
        await invokeGuard(guards.requireAuth, request, reply);
        await invokeGuard(
          guards.requireProjectHeaderRole(mapping.role, {
            requireActive: mapping.requireActive,
          }),
          request,
          reply,
        );
        return;
      }

      // Conserva el error histórico de las API Keys cuando no hay credenciales.
      await invokeGuard(guards.requireApiKey, request, reply);
    };
  };
}

export function resolveFileActor(request: FastifyRequest): FileActor {
  if (request.apiKeyAuth) {
    return {
      actorType: "API_KEY",
      apiKeyId: request.apiKeyAuth.apiKeyId,
      projectId: request.apiKeyAuth.projectId,
    };
  }
  if (request.auth) {
    return {
      actorType: "USER",
      userId: request.auth.userId,
      projectId: request.projectAccess!.project.id,
    };
  }
  throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
}

export function resolveRequestProjectId(request: FastifyRequest): string {
  if (request.apiKeyAuth) {
    return request.apiKeyAuth.projectId;
  }
  if (request.projectAccess) {
    return request.projectAccess.project.id;
  }
  throw new AppError(
    400,
    "PROJECT_ID_REQUIRED",
    "Project selection is required.",
  );
}
