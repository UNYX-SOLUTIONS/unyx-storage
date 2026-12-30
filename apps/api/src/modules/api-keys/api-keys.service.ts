import type { ApiKey, ApiKeyStatus, Prisma, PrismaClient } from "@prisma/client";
import {
  DEFAULT_API_KEY_SCOPES,
  type ApiKeyScope,
} from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import type { Pagination } from "../../utils/pagination.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/auth.types.js";
import { generateApiKey } from "./api-key.crypto.js";
import {
  toApiKeyResponse,
  type ApiKeyResponse,
} from "./api-key.serializer.js";

export interface ApiKeyListFilters {
  status?: ApiKeyStatus;
}

export interface CreateApiKeyInput {
  name: string;
  scopes?: ApiKeyScope[];
  expires_at?: Date | null;
}

export interface RotateApiKeyInput {
  name?: string;
  scopes?: ApiKeyScope[];
  expires_at?: Date | null;
  revoke_old?: boolean;
}

export interface ApiKeysService {
  list(
    projectId: string,
    filters: ApiKeyListFilters,
    pagination: Pagination,
  ): Promise<{ items: ApiKeyResponse[]; total: number }>;
  get(projectId: string, keyId: string): Promise<ApiKeyResponse>;
  create(
    actor: AuthContext,
    projectId: string,
    input: CreateApiKeyInput,
    requestId: string,
  ): Promise<{ api_key: ApiKeyResponse; secret: string }>;
  revoke(
    actor: AuthContext,
    projectId: string,
    keyId: string,
    requestId: string,
  ): Promise<ApiKeyResponse>;
  rotate(
    actor: AuthContext,
    projectId: string,
    keyId: string,
    input: RotateApiKeyInput,
    requestId: string,
  ): Promise<{
    api_key: ApiKeyResponse;
    secret: string;
    previous_api_key: ApiKeyResponse;
  }>;
}

function normalizeScopes(scopes: readonly ApiKeyScope[] | undefined): string[] {
  const source =
    scopes !== undefined && scopes.length > 0
      ? scopes
      : DEFAULT_API_KEY_SCOPES;
  return [...new Set(source)];
}

function validateExpiration(expiresAt: Date | null | undefined): Date | null {
  if (expiresAt === undefined || expiresAt === null) {
    return null;
  }
  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid expires_at value.");
  }
  if (expiresAt.getTime() <= Date.now()) {
    throw new AppError(
      400,
      "INVALID_EXPIRATION",
      "expires_at must be in the future.",
    );
  }
  return expiresAt;
}

export function createApiKeysService(
  prisma: PrismaClient,
  config: AppConfig,
  audit: AuditService,
): ApiKeysService {
  const keyEnvironment = config.nodeEnv === "production" ? "live" : "dev";

  async function findKeyOrThrow(
    projectId: string,
    keyId: string,
  ): Promise<ApiKey> {
    const key = await prisma.apiKey.findFirst({
      where: { id: keyId, projectId },
    });
    if (!key) {
      throw new AppError(404, "API_KEY_NOT_FOUND", "API key not found.");
    }
    return key;
  }

  return {
    async list(projectId, filters, pagination) {
      const where: Prisma.ApiKeyWhereInput = {
        projectId,
        ...(filters.status ? { status: filters.status } : {}),
      };

      const [keys, total] = await Promise.all([
        prisma.apiKey.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.apiKey.count({ where }),
      ]);

      return { items: keys.map(toApiKeyResponse), total };
    },

    async get(projectId, keyId) {
      return toApiKeyResponse(await findKeyOrThrow(projectId, keyId));
    },

    async create(actor, projectId, input, requestId) {
      const expiresAt = validateExpiration(input.expires_at);
      const scopes = normalizeScopes(input.scopes);
      const generated = generateApiKey(
        config.auth.apiKeyHashSecret,
        keyEnvironment,
      );

      const key = await prisma.apiKey.create({
        data: {
          projectId,
          name: input.name.trim(),
          keyPrefix: generated.keyPrefix,
          keyHash: generated.keyHash,
          scopes,
          expiresAt,
          createdBy: actor.userId,
        },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "API_KEY_CREATED",
        resourceType: "api_key",
        resourceId: key.id,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          key_prefix: key.keyPrefix,
          scopes: key.scopes,
          expires_at: key.expiresAt?.toISOString() ?? null,
        },
      });

      return {
        api_key: toApiKeyResponse(key),
        secret: generated.fullKey,
      };
    },

    async revoke(actor, projectId, keyId, requestId) {
      const key = await findKeyOrThrow(projectId, keyId);

      if (key.status === "REVOKED") {
        return toApiKeyResponse(key);
      }

      const updated = await prisma.apiKey.update({
        where: { id: key.id },
        data: { status: "REVOKED", revokedAt: new Date() },
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "API_KEY_REVOKED",
        resourceType: "api_key",
        resourceId: key.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { key_prefix: key.keyPrefix },
      });

      return toApiKeyResponse(updated);
    },

    async rotate(actor, projectId, keyId, input, requestId) {
      const oldKey = await findKeyOrThrow(projectId, keyId);

      if (oldKey.status === "REVOKED") {
        throw new AppError(
          409,
          "API_KEY_REVOKED",
          "Revoked API keys cannot be rotated.",
        );
      }

      const scopes = normalizeScopes(
        (input.scopes ?? oldKey.scopes) as ApiKeyScope[],
      );
      const name = input.name?.trim() ?? oldKey.name;

      let expiresAt: Date | null;
      if (input.expires_at !== undefined) {
        expiresAt = validateExpiration(input.expires_at);
      } else {
        expiresAt =
          oldKey.expiresAt !== null && oldKey.expiresAt.getTime() > Date.now()
            ? oldKey.expiresAt
            : null;
      }

      const generated = generateApiKey(
        config.auth.apiKeyHashSecret,
        keyEnvironment,
      );
      const revokeOld = input.revoke_old === true;

      const rotated = await prisma.$transaction(async (tx) => {
        const newKey = await tx.apiKey.create({
          data: {
            projectId,
            name,
            keyPrefix: generated.keyPrefix,
            keyHash: generated.keyHash,
            scopes,
            expiresAt,
            createdBy: actor.userId,
            rotatedFromId: oldKey.id,
          },
        });

        const previousKey = revokeOld
          ? await tx.apiKey.update({
              where: { id: oldKey.id },
              data: { status: "REVOKED", revokedAt: new Date() },
            })
          : oldKey;

        return { newKey, previousKey };
      });

      await audit.record({
        actorType: "USER",
        actorUserId: actor.userId,
        projectId,
        action: "API_KEY_ROTATED",
        resourceType: "api_key",
        resourceId: rotated.newKey.id,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          previous_key_id: oldKey.id,
          previous_key_prefix: oldKey.keyPrefix,
          new_key_prefix: rotated.newKey.keyPrefix,
          scopes: rotated.newKey.scopes,
          revoke_old: revokeOld,
        },
      });

      return {
        api_key: toApiKeyResponse(rotated.newKey),
        secret: generated.fullKey,
        previous_api_key: toApiKeyResponse(rotated.previousKey),
      };
    },
  };
}
