import type { Prisma, PrismaClient } from "@prisma/client";
import type { AuditActorType, AuditOutcome } from "@prisma/client";
import type { Pagination } from "../../utils/pagination.js";

export interface AuditEntry {
  actorType: AuditActorType;
  actorUserId?: string;
  actorApiKeyId?: string;
  projectId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: AuditOutcome;
  requestId?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditLogFilters {
  projectId?: string;
  actorUserId?: string;
  actorApiKeyId?: string;
  action?: string;
  resourceType?: string;
  outcome?: AuditOutcome;
  from?: Date;
  to?: Date;
}

export interface AuditLogListItem {
  id: string;
  actor_type: AuditActorType;
  actor_user_id: string | null;
  actor_api_key_id: string | null;
  project_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: AuditOutcome;
  request_id: string | null;
  metadata: unknown;
  created_at: Date;
}

export interface AuditService {
  record(entry: AuditEntry): Promise<void>;
  list(
    filters: AuditLogFilters,
    pagination: Pagination,
  ): Promise<{ items: AuditLogListItem[]; total: number }>;
}

export function createAuditService(prisma: PrismaClient): AuditService {
  return {
    async record(entry) {
      await prisma.auditLog.create({
        data: {
          actorType: entry.actorType,
          ...(entry.actorUserId ? { actorUserId: entry.actorUserId } : {}),
          ...(entry.actorApiKeyId ? { actorApiKeyId: entry.actorApiKeyId } : {}),
          ...(entry.projectId ? { projectId: entry.projectId } : {}),
          action: entry.action,
          resourceType: entry.resourceType,
          ...(entry.resourceId ? { resourceId: entry.resourceId } : {}),
          outcome: entry.outcome,
          ...(entry.requestId ? { requestId: entry.requestId } : {}),
          ...(entry.metadata
            ? { metadata: entry.metadata as Prisma.InputJsonValue }
            : {}),
        },
      });
    },

    async list(filters, pagination) {
      const where: Prisma.AuditLogWhereInput = {
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        ...(filters.actorUserId ? { actorUserId: filters.actorUserId } : {}),
        ...(filters.actorApiKeyId
          ? { actorApiKeyId: filters.actorApiKeyId }
          : {}),
        ...(filters.action ? { action: filters.action } : {}),
        ...(filters.resourceType ? { resourceType: filters.resourceType } : {}),
        ...(filters.outcome ? { outcome: filters.outcome } : {}),
        ...(filters.from || filters.to
          ? {
              createdAt: {
                ...(filters.from ? { gte: filters.from } : {}),
                ...(filters.to ? { lte: filters.to } : {}),
              },
            }
          : {}),
      };

      const [logs, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.auditLog.count({ where }),
      ]);

      return {
        total,
        items: logs.map((log) => ({
          id: log.id,
          actor_type: log.actorType,
          actor_user_id: log.actorUserId,
          actor_api_key_id: log.actorApiKeyId,
          project_id: log.projectId,
          action: log.action,
          resource_type: log.resourceType,
          resource_id: log.resourceId,
          outcome: log.outcome,
          request_id: log.requestId,
          metadata: log.metadata,
          created_at: log.createdAt,
        })),
      };
    },
  };
}
