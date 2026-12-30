import type { PrismaClient, StoredFile } from "@prisma/client";
import type { AppConfig } from "../../config/env.js";
import type { StorageProvider } from "../../providers/storage/index.js";
import type { AuditService } from "../audit/audit.service.js";

export interface ReconcileOptions {
  prisma: PrismaClient;
  provider: StorageProvider;
  config: AppConfig;
  audit?: AuditService;
  olderThanMinutes?: number;
  projectId?: string;
  dryRun?: boolean;
}

export interface ReconcileResult {
  examined: number;
  markedDeleted: number;
  markedFailed: number;
  orphanObjectsDeleted: number;
  errors: number;
  dryRun: boolean;
}

/**
 * Reconciliación manual de estados recuperables:
 * - DELETING antiguo: reintenta borrar el objeto principal y sus variantes,
 *   y marca DELETED.
 * - PENDING/FAILED antiguo: si existen objetos huérfanos en R2 los elimina y
 *   marca el registro como FAILED (si estaba PENDING).
 * No procesa archivos READY ni recientes para no interferir con cargas activas.
 */
export async function reconcileStoredFiles(
  options: ReconcileOptions,
): Promise<ReconcileResult> {
  const { prisma, provider, audit, dryRun = false } = options;
  const olderThanMinutes = options.olderThanMinutes ?? 60;
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000);

  const files: Array<StoredFile & { variants?: Array<{ objectKey: string }> }> =
    await prisma.storedFile.findMany({
      where: {
        status: { in: ["PENDING", "FAILED", "DELETING"] },
        updatedAt: { lt: cutoff },
        ...(options.projectId ? { projectId: options.projectId } : {}),
      },
      include: { variants: { select: { objectKey: true } } },
      orderBy: { updatedAt: "asc" },
    });

  const result: ReconcileResult = {
    examined: files.length,
    markedDeleted: 0,
    markedFailed: 0,
    orphanObjectsDeleted: 0,
    errors: 0,
    dryRun,
  };

  for (const file of files) {
    const keySet = new Set<string>([
      file.objectKey,
      ...(file.variants ?? []).map((variant) => variant.objectKey),
    ]);
    const slashIndex = file.objectKey.lastIndexOf("/");
    if (slashIndex >= 0 && file.originalExtension) {
      const baseKey = file.objectKey.slice(0, slashIndex + 1);
      keySet.add(`${baseKey}original.${file.originalExtension}`);
      keySet.add(`${baseKey}optimized.webp`);
      keySet.add(`${baseKey}thumbnail.webp`);
    }
    const keys = [...keySet];

    try {
      if (file.status === "DELETING") {
        if (!dryRun) {
          for (const key of keys) {
            await provider.delete(key);
          }
          await prisma.storedFile.update({
            where: { id: file.id },
            data: { status: "DELETED", deletedAt: new Date() },
          });
          await audit?.record({
            actorType: "SYSTEM",
            projectId: file.projectId,
            action: "FILE_RECONCILED_DELETED",
            resourceType: "file",
            resourceId: file.id,
            outcome: "SUCCESS",
          });
        }
        result.markedDeleted += 1;
        continue;
      }

      let cleanedAny = false;
      for (const key of keys) {
        const exists = await provider.exists(key);
        if (exists) {
          if (!dryRun) {
            await provider.delete(key);
          }
          result.orphanObjectsDeleted += 1;
          cleanedAny = true;
        }
      }

      if (cleanedAny) {
        await audit?.record({
          actorType: "SYSTEM",
          projectId: file.projectId,
          action: "FILE_ORPHAN_CLEANED",
          resourceType: "file",
          resourceId: file.id,
          outcome: "SUCCESS",
        });
      }

      if (file.status === "PENDING" && !dryRun) {
        await prisma.storedFile.update({
          where: { id: file.id },
          data: { status: "FAILED", storedSizeBytes: 0n, storedPhysicalBytes: 0n },
        });
        result.markedFailed += 1;
      }
    } catch {
      result.errors += 1;
    }
  }

  return result;
}
