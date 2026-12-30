import {
  CATEGORIES_RECOMMENDED_FOR_ORIGINAL_RETENTION,
  DEFAULT_API_KEY_SCOPES,
  OPTIMIZATION_PROFILES,
  ORIGINAL_RETENTION_POLICIES,
} from "@unyx/shared";
import { describe, expect, it } from "vitest";
import type { PrismaClient, StoredFile } from "@prisma/client";
import type { AppConfig } from "../src/config/env.js";
import type { AuditService } from "../src/modules/audit/audit.service.js";
import { reconcileStoredFiles } from "../src/modules/files/reconciliation.service.js";
import type { StorageProvider } from "../src/providers/storage/index.js";

describe("S05 optimization contracts", () => {
  it("defines the ALTOSA categories and retention policies", () => {
    expect(OPTIMIZATION_PROFILES.product_image.maxDimensionPx).toBe(1920);
    expect(OPTIMIZATION_PROFILES.product_image.quality).toBe(85);
    expect(OPTIMIZATION_PROFILES.product_image.policy).toBe("OPTIMIZED_ONLY");
    expect(OPTIMIZATION_PROFILES.warehouse_evidence.maxDimensionPx).toBe(1600);
    expect(OPTIMIZATION_PROFILES.warehouse_evidence.policy).toBe("OPTIMIZED_ONLY");
    expect(OPTIMIZATION_PROFILES.damage_evidence.maxDimensionPx).toBe(2400);
    expect(OPTIMIZATION_PROFILES.damage_evidence.quality).toBe(90);
    expect(OPTIMIZATION_PROFILES.damage_evidence.policy).toBe("KEEP_ORIGINAL");
    expect(OPTIMIZATION_PROFILES.delivery_photo.maxDimensionPx).toBe(1920);
    expect(OPTIMIZATION_PROFILES.delivery_photo.quality).toBe(90);
    expect(OPTIMIZATION_PROFILES.delivery_photo.policy).toBe("KEEP_ORIGINAL");
    expect(OPTIMIZATION_PROFILES.payment_receipt.maxDimensionPx).toBe(2400);
    expect(OPTIMIZATION_PROFILES.payment_receipt.quality).toBe(95);
    expect(OPTIMIZATION_PROFILES.payment_receipt.policy).toBe("KEEP_ORIGINAL");
    expect(OPTIMIZATION_PROFILES.delivery_signature.maxDimensionPx).toBeNull();
    expect(OPTIMIZATION_PROFILES.delivery_signature.lossless).toBe(true);
    expect(OPTIMIZATION_PROFILES.delivery_signature.policy).toBe("KEEP_ORIGINAL");
    expect(OPTIMIZATION_PROFILES.thumbnail.maxDimensionPx).toBe(400);
    expect(OPTIMIZATION_PROFILES.general_document.policy).toBe("ORIGINAL_ONLY");
    expect(OPTIMIZATION_PROFILES.invoice.policy).toBe("ORIGINAL_ONLY");
    expect(OPTIMIZATION_PROFILES.credit_document.policy).toBe("ORIGINAL_ONLY");
    expect(OPTIMIZATION_PROFILES.original.policy).toBe("ORIGINAL_ONLY");
    expect(OPTIMIZATION_PROFILES.original.outputFormat).toBe("original");
    expect(ORIGINAL_RETENTION_POLICIES).toEqual([
      "OPTIMIZED_ONLY",
      "KEEP_ORIGINAL",
      "ORIGINAL_ONLY",
    ]);
    expect(CATEGORIES_RECOMMENDED_FOR_ORIGINAL_RETENTION).toContain(
      "delivery_signature",
    );
    expect(DEFAULT_API_KEY_SCOPES).not.toContain("files:delete");
  });
});

describe("reconciliation service", () => {
  it("cleans orphan objects and resolves stale DELETING/PENDING states", async () => {
    const files: StoredFile[] = [
      {
        id: "f-pending-orphan",
        projectId: "p1",
        status: "PENDING",
        objectKey: "projects/p1/files/orphan.bin",
      } as StoredFile,
      {
        id: "f-pending-clean",
        projectId: "p1",
        status: "PENDING",
        objectKey: "projects/p1/files/missing.bin",
      } as StoredFile,
      {
        id: "f-deleting",
        projectId: "p1",
        status: "DELETING",
        objectKey: "projects/p1/files/deleting.bin",
      } as StoredFile,
    ];

    const updates: Array<{ id: string; status?: string }> = [];
    const deletedKeys: string[] = [];
    const prisma = {
      storedFile: {
        findMany: async () => files,
        update: async (args: {
          where: { id: string };
          data: { status?: string };
        }) => {
          updates.push({ id: args.where.id, ...args.data });
          return {};
        },
      },
    } as unknown as PrismaClient;

    const provider = {
      name: "r2",
      exists: async (key: string) =>
        key.endsWith("orphan.bin") || key.endsWith("deleting.bin"),
      delete: async (key: string) => {
        deletedKeys.push(key);
      },
    } as unknown as StorageProvider;

    const audit = {
      record: async () => undefined,
      list: async () => ({ items: [], total: 0 }),
    } as AuditService;

    const result = await reconcileStoredFiles({
      prisma,
      provider,
      config: {} as AppConfig,
      audit,
      olderThanMinutes: 60,
    });

    expect(result).toMatchObject({
      examined: 3,
      markedDeleted: 1,
      markedFailed: 2,
      orphanObjectsDeleted: 1,
      errors: 0,
      dryRun: false,
    });
    expect(deletedKeys).toEqual([
      "projects/p1/files/orphan.bin",
      "projects/p1/files/deleting.bin",
    ]);
    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "f-deleting", status: "DELETED" }),
        {
          id: "f-pending-clean",
          status: "FAILED",
          storedSizeBytes: 0n,
          storedPhysicalBytes: 0n,
        },
        {
          id: "f-pending-orphan",
          status: "FAILED",
          storedSizeBytes: 0n,
          storedPhysicalBytes: 0n,
        },
      ]),
    );
  });
});
