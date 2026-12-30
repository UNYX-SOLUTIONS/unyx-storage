import type {
  PrismaClient,
  ProjectMemberRole,
} from "@prisma/client";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { z } from "zod";
import type { ApiKeyScope } from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { parseInput } from "../../utils/validation.js";
import type { AuditService } from "../audit/audit.service.js";
import {
  parseApiKeyPrefix,
  verifyApiKeyHash,
} from "../api-keys/api-key.crypto.js";
import type { AccessTokenPayload } from "./auth.types.js";

export interface AuthGuardsDependencies {
  app: FastifyInstance;
  prisma: PrismaClient;
  config: AppConfig;
  audit: AuditService;
}

export interface ProjectAccessOptions {
  requireActive?: boolean;
}

export interface AuthGuards {
  requireAuth: preHandlerHookHandler;
  requireAdmin: preHandlerHookHandler;
  requireSuperAdmin: preHandlerHookHandler;
  requireProjectRole(
    minimumRole: ProjectMemberRole,
    options?: ProjectAccessOptions,
  ): preHandlerHookHandler;
  requireProjectHeaderRole(
    minimumRole: ProjectMemberRole,
    options?: ProjectAccessOptions,
  ): preHandlerHookHandler;
  requireApiKey: preHandlerHookHandler;
  requireScope(scope: ApiKeyScope): preHandlerHookHandler;
}

const projectIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const projectRoleRank: Record<ProjectMemberRole, number> = {
  READER: 1,
  MANAGER: 2,
  OWNER: 3,
};

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createAuthGuards(
  dependencies: AuthGuardsDependencies,
): AuthGuards {
  const { app, prisma, config, audit } = dependencies;

  const apiKeyRateBuckets = new Map<string, RateBucket>();

  function extractBearerToken(request: FastifyRequest): string {
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) {
      throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
    }

    const token = header.slice("Bearer ".length).trim();
    if (token.length === 0) {
      throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
    }
    return token;
  }

  function verifyAccessToken(token: string): AccessTokenPayload {
    let payload: AccessTokenPayload;
    try {
      payload = app.jwt.verify<AccessTokenPayload>(token);
    } catch (error) {
      const details =
        typeof error === "object" && error !== null
          ? (error as { code?: unknown; message?: unknown })
          : undefined;
      const code = typeof details?.code === "string" ? details.code : "";
      const message =
        typeof details?.message === "string" ? details.message : "";
      if (code === "FAST_JWT_EXPIRED" || /expired/i.test(message)) {
        throw new AppError(401, "TOKEN_EXPIRED", "Access token has expired.");
      }
      throw new AppError(401, "INVALID_TOKEN", "Invalid access token.");
    }

    if (
      payload.typ !== "access" ||
      typeof payload.sub !== "string" ||
      typeof payload.ver !== "number"
    ) {
      throw new AppError(401, "INVALID_TOKEN", "Invalid access token.");
    }

    return payload;
  }

  const requireAuth: preHandlerHookHandler = async (request) => {
    const token = extractBearerToken(request);
    const payload = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || user.status !== "ACTIVE") {
      throw new AppError(
        401,
        "ACCOUNT_UNAVAILABLE",
        "Authentication failed for this account.",
      );
    }

    if (user.tokenVersion !== payload.ver) {
      throw new AppError(401, "TOKEN_REVOKED", "Access token is no longer valid.");
    }

    request.auth = {
      actorType: "USER",
      actorId: user.id,
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    request.securityContext = {
      actorType: "USER",
      actorId: user.id,
      userRole: user.role,
      scopes: [],
    };
  };

  const requireAdmin: preHandlerHookHandler = async (request) => {
    const auth = request.auth;
    if (!auth) {
      throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
    }
    if (auth.role !== "SUPER_ADMIN" && auth.role !== "ADMIN") {
      throw new AppError(403, "FORBIDDEN", "Administrative role is required.");
    }
  };

  const requireSuperAdmin: preHandlerHookHandler = async (request) => {
    const auth = request.auth;
    if (!auth) {
      throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
    }
    if (auth.role !== "SUPER_ADMIN") {
      throw new AppError(403, "FORBIDDEN", "SUPER_ADMIN role is required.");
    }
  };

  async function authorizeProjectAccess(
    request: FastifyRequest,
    auth: NonNullable<FastifyRequest["auth"]>,
    projectId: string,
    minimumRole: ProjectMemberRole,
    options: ProjectAccessOptions,
  ): Promise<void> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      throw new AppError(404, "PROJECT_NOT_FOUND", "Project not found.");
    }

    let effectiveRole: ProjectMemberRole;

    if (auth.role === "SUPER_ADMIN") {
      effectiveRole = "OWNER";
    } else {
      const membership = await prisma.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId,
            userId: auth.userId,
          },
        },
      });

      if (!membership) {
        await audit.record({
          actorType: "USER",
          actorUserId: auth.userId,
          projectId,
          action: "PROJECT_ACCESS_DENIED",
          resourceType: "project",
          resourceId: projectId,
          outcome: "FAILURE",
          requestId: request.id,
          metadata: { required_role: minimumRole, reason: "NOT_A_MEMBER" },
        });
        throw new AppError(
          403,
          "PROJECT_ACCESS_DENIED",
          "You do not have access to this project.",
        );
      }

      effectiveRole = membership.role;

      if (projectRoleRank[effectiveRole] < projectRoleRank[minimumRole]) {
        await audit.record({
          actorType: "USER",
          actorUserId: auth.userId,
          projectId,
          action: "PROJECT_ACCESS_DENIED",
          resourceType: "project",
          resourceId: projectId,
          outcome: "FAILURE",
          requestId: request.id,
          metadata: {
            required_role: minimumRole,
            actual_role: effectiveRole,
            reason: "INSUFFICIENT_ROLE",
          },
        });
        throw new AppError(
          403,
          "INSUFFICIENT_PROJECT_ROLE",
          "Insufficient project role.",
        );
      }
    }

    if (options.requireActive) {
      if (project.status === "SUSPENDED") {
        throw new AppError(403, "PROJECT_SUSPENDED", "Project is suspended.");
      }
      if (project.status === "ARCHIVED") {
        throw new AppError(403, "PROJECT_ARCHIVED", "Project is archived.");
      }
    }

    request.projectAccess = { project, projectRole: effectiveRole };
    request.securityContext = {
      actorType: "USER",
      actorId: auth.userId,
      projectId,
      userRole: auth.role,
      projectRole: effectiveRole,
      scopes: [],
    };
  }

  function requireProjectRole(
    minimumRole: ProjectMemberRole,
    options: ProjectAccessOptions = {},
  ): preHandlerHookHandler {
    return async (request: FastifyRequest) => {
      const auth = request.auth;
      if (!auth) {
        throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
      }

      const { id: projectId } = parseInput(
        projectIdParamsSchema,
        request.params,
        "Invalid project identifier.",
      );

      await authorizeProjectAccess(
        request,
        auth,
        projectId,
        minimumRole,
        options,
      );
    };
  }

  function requireProjectHeaderRole(
    minimumRole: ProjectMemberRole,
    options: ProjectAccessOptions = {},
  ): preHandlerHookHandler {
    return async (request: FastifyRequest) => {
      const auth = request.auth;
      if (!auth) {
        throw new AppError(401, "AUTH_REQUIRED", "Authentication is required.");
      }

      const rawHeader = request.headers["x-project-id"];
      const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      if (typeof headerValue !== "string" || headerValue.trim().length === 0) {
        throw new AppError(
          400,
          "PROJECT_ID_REQUIRED",
          "X-Project-Id header is required for administrative access.",
        );
      }

      const { projectId } = parseInput(
        z.object({ projectId: z.string().uuid() }),
        { projectId: headerValue.trim() },
        "Invalid project identifier.",
      );

      await authorizeProjectAccess(
        request,
        auth,
        projectId,
        minimumRole,
        options,
      );
    };
  }

  async function recordApiKeyFailure(
    request: FastifyRequest,
    input: {
      apiKeyId?: string;
      projectId?: string;
      reason: string;
      outcome?: "SUCCESS" | "FAILURE";
      action?: string;
    },
  ): Promise<void> {
    await audit.record({
      actorType: "API_KEY",
      ...(input.apiKeyId ? { actorApiKeyId: input.apiKeyId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      action: input.action ?? "API_KEY_AUTH_FAILED",
      resourceType: "api_key",
      ...(input.apiKeyId ? { resourceId: input.apiKeyId } : {}),
      outcome: input.outcome ?? "FAILURE",
      requestId: request.id,
      metadata: { reason: input.reason },
    });
  }

  function applyApiKeyRateLimit(apiKeyId: string): void {
    const now = Date.now();
    const bucket = apiKeyRateBuckets.get(apiKeyId);

    if (!bucket || now >= bucket.resetAt) {
      apiKeyRateBuckets.set(apiKeyId, {
        count: 1,
        resetAt: now + config.apiRateLimit.windowMs,
      });
      return;
    }

    bucket.count += 1;
    if (bucket.count > config.apiRateLimit.max) {
      throw new AppError(429, "RATE_LIMITED", "Too many requests.");
    }

    if (apiKeyRateBuckets.size > 1000) {
      for (const [keyId, value] of apiKeyRateBuckets) {
        if (now >= value.resetAt) {
          apiKeyRateBuckets.delete(keyId);
        }
      }
    }
  }

  const requireApiKey: preHandlerHookHandler = async (request) => {
    const header = request.headers["x-api-key"];
    if (typeof header !== "string" || header.trim().length === 0) {
      throw new AppError(401, "API_KEY_REQUIRED", "X-API-Key header is required.");
    }

    const fullKey = header.trim();
    const keyPrefix = parseApiKeyPrefix(fullKey);
    if (!keyPrefix) {
      throw new AppError(401, "API_KEY_INVALID", "Invalid API key.");
    }

    const apiKey = await prisma.apiKey.findUnique({
      where: { keyPrefix },
      include: { project: true },
    });

    if (!apiKey) {
      throw new AppError(401, "API_KEY_INVALID", "Invalid API key.");
    }

    if (!verifyApiKeyHash(fullKey, apiKey.keyHash, config.auth.apiKeyHashSecret)) {
      await recordApiKeyFailure(request, {
        apiKeyId: apiKey.id,
        projectId: apiKey.projectId,
        reason: "HASH_MISMATCH",
      });
      throw new AppError(401, "API_KEY_INVALID", "Invalid API key.");
    }

    if (apiKey.status !== "ACTIVE") {
      await recordApiKeyFailure(request, {
        apiKeyId: apiKey.id,
        projectId: apiKey.projectId,
        reason: "REVOKED",
      });
      throw new AppError(401, "API_KEY_REVOKED", "API key has been revoked.");
    }

    const now = new Date();
    if (apiKey.expiresAt !== null && apiKey.expiresAt <= now) {
      await recordApiKeyFailure(request, {
        apiKeyId: apiKey.id,
        projectId: apiKey.projectId,
        reason: "EXPIRED",
      });
      throw new AppError(401, "API_KEY_EXPIRED", "API key has expired.");
    }

    if (apiKey.project.status === "SUSPENDED") {
      await recordApiKeyFailure(request, {
        apiKeyId: apiKey.id,
        projectId: apiKey.projectId,
        reason: "PROJECT_SUSPENDED",
      });
      throw new AppError(403, "PROJECT_SUSPENDED", "Project is suspended.");
    }

    if (apiKey.project.status === "ARCHIVED") {
      await recordApiKeyFailure(request, {
        apiKeyId: apiKey.id,
        projectId: apiKey.projectId,
        reason: "PROJECT_ARCHIVED",
      });
      throw new AppError(403, "PROJECT_ARCHIVED", "Project is archived.");
    }

    applyApiKeyRateLimit(apiKey.id);

    await prisma.apiKey.update({
      where: { id: apiKey.id },
      data: { lastUsedAt: now },
    });

    request.apiKeyAuth = {
      actorType: "API_KEY",
      actorId: apiKey.id,
      apiKeyId: apiKey.id,
      projectId: apiKey.projectId,
      keyPrefix: apiKey.keyPrefix,
      scopes: apiKey.scopes,
    };
    request.securityContext = {
      actorType: "API_KEY",
      actorId: apiKey.id,
      projectId: apiKey.projectId,
      scopes: apiKey.scopes,
    };
  };

  function requireScope(scope: ApiKeyScope): preHandlerHookHandler {
    return async (request: FastifyRequest, _reply: FastifyReply) => {
      const apiKeyAuth = request.apiKeyAuth;
      if (!apiKeyAuth) {
        throw new AppError(401, "API_KEY_REQUIRED", "API key authentication is required.");
      }

      if (!apiKeyAuth.scopes.includes(scope)) {
        await recordApiKeyFailure(request, {
          apiKeyId: apiKeyAuth.apiKeyId,
          projectId: apiKeyAuth.projectId,
          action: "API_KEY_SCOPE_DENIED",
          reason: `MISSING_SCOPE:${scope}`,
        });
        throw new AppError(
          403,
          "INSUFFICIENT_SCOPE",
          `API key lacks required scope: ${scope}.`,
        );
      }
    };
  }

  return {
    requireAuth,
    requireAdmin,
    requireSuperAdmin,
    requireProjectRole,
    requireProjectHeaderRole,
    requireApiKey,
    requireScope,
  };
}
