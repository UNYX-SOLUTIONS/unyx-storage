import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  Prisma,
  type FileVariant,
  type PrismaClient,
  type Project,
  type StoredFile,
  type StoredFileStatus,
} from "@prisma/client";
import { StorageProviderError } from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import type { StorageProvider } from "../../providers/storage/index.js";
import { AppError } from "../../utils/app-error.js";
import {
  isPrismaError,
  isRetryablePrismaTransactionError,
} from "../../utils/prisma-errors.js";
import { sha256Stream } from "../../utils/sha256.js";
import type { AuditEntry, AuditService } from "../audit/audit.service.js";
import {
  createOptimizationService,
  OptimizationError,
  type OptimizationOutcome,
  type OptimizationService,
} from "../optimization/index.js";
import {
  detectFileType,
  normalizeExternalReference,
  parseMetadataObject,
  sanitizeOriginalFilename,
  validateCategory,
  validateDeclaredMime,
  validateFilenameExtension,
  validateIdempotencyKey,
  validateProjectMimeType,
} from "./file-validation.js";
import {
  toStoredFileResponse,
  type StoredFileResponse,
} from "./file.serializer.js";

export type FileActor =
  | { actorType: "API_KEY"; apiKeyId: string; projectId: string }
  | { actorType: "USER"; userId: string; projectId: string };

export interface UploadTempFileInput {
  tempFilePath: string;
  originalFilenameRaw: string;
  declaredMimeType: string;
  sizeBytes: number;
  category?: string;
  external_module?: string;
  external_entity_type?: string;
  external_entity_id?: string;
  metadata?: unknown;
  idempotencyKey?: string;
}

export interface FileListFilters {
  category?: string;
  external_module?: string;
  external_entity_type?: string;
  external_entity_id?: string;
  mime_type?: string;
  status?: StoredFileStatus;
  search?: string;
  from?: Date;
  to?: Date;
}

export interface UpdateFileMetadataInput {
  category?: string;
  external_module?: string | null;
  external_entity_type?: string | null;
  external_entity_id?: string | null;
  metadata?: unknown;
}

export type FileRepresentation = "primary" | "original" | "optimized" | "thumbnail";

export interface ResolvedFileRepresentation {
  kind: FileRepresentation;
  objectKey: string;
  mimeType: string;
  sizeBytes: bigint;
  sha256: string;
  filename: string;
}

export interface FileUploadResult {
  file: StoredFileResponse;
  replayed: boolean;
}

export interface FileDownloadResult {
  file: StoredFile;
  representation: ResolvedFileRepresentation;
  stream: NodeJS.ReadableStream;
}

export interface SignedFileUrlResult {
  file_id: string;
  representation: FileRepresentation;
  url: string;
  expires_at: Date;
  expires_in_seconds: number;
  method: "GET";
}

export interface StorageStatsResult {
  project_id: string;
  file_count: number;
  stored_bytes: string;
  quota_bytes: string | null;
  remaining_bytes: string | null;
  ready_file_count: number;
  optimized_file_count: number;
  original_bytes: string;
  primary_bytes: string;
  variant_bytes: string;
  net_savings_bytes: string;
  by_category: Array<{
    category: string;
    file_count: number;
    stored_bytes: string;
  }>;
  by_mime_type: Array<{
    mime_type: string;
    file_count: number;
    stored_bytes: string;
  }>;
}

export interface FileServiceDependencies {
  prisma: PrismaClient;
  provider: StorageProvider;
  audit: AuditService;
  config: AppConfig;
  optimization?: OptimizationService;
  logger?: {
    error: (obj: unknown, msg?: string) => void;
    warn?: (obj: unknown, msg?: string) => void;
  };
}

export interface FilesService {
  getProjectForUpload(projectId: string): Promise<Project>;
  upload(
    actor: FileActor,
    input: UploadTempFileInput,
    requestId: string,
  ): Promise<FileUploadResult>;
  list(
    projectId: string,
    filters: FileListFilters,
    pagination: { page: number; limit: number; skip: number; take: number },
  ): Promise<{ items: StoredFileResponse[]; total: number }>;
  get(projectId: string, fileId: string): Promise<StoredFileResponse>;
  getReadyFile(projectId: string, fileId: string): Promise<StoredFile>;
  download(
    projectId: string,
    fileId: string,
    representation?: FileRepresentation,
  ): Promise<FileDownloadResult>;
  updateMetadata(
    actor: FileActor,
    projectId: string,
    fileId: string,
    input: UpdateFileMetadataInput,
    requestId: string,
  ): Promise<StoredFileResponse>;
  createSignedUrl(
    actor: FileActor,
    projectId: string,
    fileId: string,
    expiresInSeconds: number | undefined,
    requestId: string,
    representation?: FileRepresentation,
  ): Promise<SignedFileUrlResult>;
  delete(
    actor: FileActor,
    projectId: string,
    fileId: string,
    requestId: string,
  ): Promise<StoredFileResponse>;
  stats(projectId: string): Promise<StorageStatsResult>;
}

type StoredFileWithVariants = StoredFile & { variants: FileVariant[] };

const VARIANT_INCLUDE = {
  variants: { orderBy: { createdAt: "asc" as const } },
} as const;

function auditActorFields(
  actor: FileActor,
): Pick<AuditEntry, "actorType" | "actorUserId" | "actorApiKeyId"> {
  return actor.actorType === "API_KEY"
    ? { actorType: "API_KEY", actorApiKeyId: actor.apiKeyId }
    : { actorType: "USER", actorUserId: actor.userId };
}

function storageErrorCode(error: unknown): string {
  if (error instanceof StorageProviderError) {
    return error.code;
  }
  if (error instanceof AppError) {
    return error.code;
  }
  return "UNKNOWN_ERROR";
}

function baseName(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  return lastDot > 0 ? filename.slice(0, lastDot) : filename;
}

function withExtension(filename: string, extension: string): string {
  return `${baseName(filename)}.${extension}`;
}

function resolveRepresentation(
  file: StoredFile,
  variants: FileVariant[],
  requested: FileRepresentation,
): ResolvedFileRepresentation {
  const primary: ResolvedFileRepresentation = {
    kind: "primary",
    objectKey: file.objectKey,
    mimeType: file.mimeType,
    sizeBytes: file.storedSizeBytes,
    sha256: file.storedSha256 ?? file.originalSha256,
    filename:
      file.primaryRepresentation === "OPTIMIZED"
        ? withExtension(file.originalFilename, file.extension)
        : file.originalFilename,
  };

  const notAvailable = (): never => {
    throw new AppError(
      404,
      "REPRESENTATION_NOT_FOUND",
      "Requested file representation is not available.",
    );
  };

  switch (requested) {
    case "primary":
      return primary;
    case "original": {
      if (file.primaryRepresentation === "ORIGINAL") {
        return { ...primary, kind: "original", filename: file.originalFilename };
      }
      const variant = variants.find((item) => item.variantType === "ORIGINAL");
      if (!variant) {
        return notAvailable();
      }
      return {
        kind: "original",
        objectKey: variant.objectKey,
        mimeType: variant.mimeType,
        sizeBytes: variant.sizeBytes,
        sha256: variant.sha256,
        filename: file.originalFilename,
      };
    }
    case "optimized": {
      if (file.primaryRepresentation === "OPTIMIZED") {
        return { ...primary, kind: "optimized" };
      }
      const variant = variants.find((item) => item.variantType === "OPTIMIZED");
      if (!variant) {
        return notAvailable();
      }
      return {
        kind: "optimized",
        objectKey: variant.objectKey,
        mimeType: variant.mimeType,
        sizeBytes: variant.sizeBytes,
        sha256: variant.sha256,
        filename: withExtension(
          file.originalFilename,
          variant.mimeType === "image/webp" ? "webp" : file.extension,
        ),
      };
    }
    case "thumbnail": {
      const variant = variants.find((item) => item.variantType === "THUMBNAIL");
      if (!variant) {
        return notAvailable();
      }
      return {
        kind: "thumbnail",
        objectKey: variant.objectKey,
        mimeType: variant.mimeType,
        sizeBytes: variant.sizeBytes,
        sha256: variant.sha256,
        filename: `${baseName(file.originalFilename)}.thumbnail.webp`,
      };
    }
  }
}

export function createFilesService(
  dependencies: FileServiceDependencies,
): FilesService {
  const { prisma, provider, audit, config, logger } = dependencies;
  const optimization =
    dependencies.optimization ?? createOptimizationService(config);
  const globalMaxBytes = BigInt(config.limits.maxUploadSizeMb) * 1024n * 1024n;

  async function getProjectOrThrow(projectId: string): Promise<Project> {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new AppError(404, "PROJECT_NOT_FOUND", "Project not found.");
    }
    return project;
  }

  async function assertProjectActive(project: Project): Promise<void> {
    if (project.status === "SUSPENDED") {
      throw new AppError(403, "PROJECT_SUSPENDED", "Project is suspended.");
    }
    if (project.status === "ARCHIVED") {
      throw new AppError(403, "PROJECT_ARCHIVED", "Project is archived.");
    }
  }

  async function findFileWithVariants(
    projectId: string,
    fileId: string,
  ): Promise<StoredFileWithVariants | null> {
    return prisma.storedFile.findFirst({
      where: { id: fileId, projectId },
      include: VARIANT_INCLUDE,
    });
  }

  async function findFileOrThrow(
    projectId: string,
    fileId: string,
  ): Promise<StoredFileWithVariants> {
    const file = await findFileWithVariants(projectId, fileId);
    if (!file) {
      throw new AppError(404, "FILE_NOT_FOUND", "File not found.");
    }
    return file;
  }

  async function findReadyFileOrThrow(
    projectId: string,
    fileId: string,
  ): Promise<StoredFileWithVariants> {
    const file = await findFileOrThrow(projectId, fileId);
    if (file.status === "DELETED") {
      throw new AppError(404, "FILE_NOT_FOUND", "File not found.");
    }
    if (file.status !== "READY") {
      throw new AppError(409, "FILE_NOT_READY", "File is not ready.");
    }
    return file;
  }

  async function handleIdempotencyHit(
    existing: StoredFileWithVariants,
    sha256: string,
    sizeBytes: number,
  ): Promise<FileUploadResult> {
    if (
      existing.status === "READY" &&
      existing.originalSha256 === sha256 &&
      existing.originalSizeBytes === BigInt(sizeBytes)
    ) {
      return {
        file: toStoredFileResponse(existing, existing.variants),
        replayed: true,
      };
    }
    if (existing.status === "PENDING") {
      throw new AppError(
        409,
        "IDEMPOTENCY_IN_PROGRESS",
        "An upload with this Idempotency-Key is already in progress.",
      );
    }
    throw new AppError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "Idempotency-Key was already used with different content or state.",
    );
  }

  async function uploadObject(
    uploadedKeys: string[],
    input: {
      fileId: string;
      projectId: string;
      key: string;
      body: Buffer | NodeJS.ReadableStream;
      contentType: string;
      contentLength: number;
      sha256: string;
    },
  ): Promise<void> {
    const result = await provider.upload(
      input.key,
      input.body as Buffer | Uint8Array,
      {
        contentType: input.contentType,
        contentLength: input.contentLength,
        metadata: {
          "unyx-file-id": input.fileId,
          "unyx-project-id": input.projectId,
          sha256: input.sha256,
        },
      },
    );
    uploadedKeys.push(input.key);
    if (result.size !== input.contentLength) {
      throw new AppError(
        502,
        "STORAGE_UPLOAD_FAILED",
        "Uploaded object size could not be verified.",
      );
    }
    const storedMetadata = await provider.getMetadata(input.key);
    if (storedMetadata.size !== input.contentLength) {
      throw new AppError(
        502,
        "STORAGE_UPLOAD_FAILED",
        "Stored object size could not be verified.",
      );
    }
  }

  return {
    async getProjectForUpload(projectId) {
      const project = await getProjectOrThrow(projectId);
      await assertProjectActive(project);
      return project;
    },

    async upload(actor, input, requestId) {
      const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
      const project = await getProjectOrThrow(actor.projectId);
      await assertProjectActive(project);

      const category = validateCategory(input.category);
      const externalModule = normalizeExternalReference(
        input.external_module,
        "external_module",
      );
      const externalEntityType = normalizeExternalReference(
        input.external_entity_type,
        "external_entity_type",
      );
      const externalEntityId = normalizeExternalReference(
        input.external_entity_id,
        "external_entity_id",
      );
      const metadata = parseMetadataObject(input.metadata);

      if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) {
        throw new AppError(400, "EMPTY_FILE", "The uploaded file is empty.");
      }
      const effectiveMaxBytes =
        project.maxFileSizeBytes < globalMaxBytes
          ? project.maxFileSizeBytes
          : globalMaxBytes;
      if (BigInt(input.sizeBytes) > effectiveMaxBytes) {
        throw new AppError(
          413,
          "FILE_TOO_LARGE",
          "File exceeds the maximum allowed size.",
        );
      }

      const detected = await detectFileType(input.tempFilePath);
      validateDeclaredMime(input.declaredMimeType, detected.mimeType);
      const originalFilename = sanitizeOriginalFilename(input.originalFilenameRaw);
      validateFilenameExtension(originalFilename, detected);
      validateProjectMimeType(project.allowedMimeTypes, detected.mimeType);

      const originalSha256 = await sha256Stream(
        createReadStream(input.tempFilePath),
      );

      if (idempotencyKey) {
        const existing = await prisma.storedFile.findFirst({
          where: { projectId: project.id, idempotencyKey },
          include: VARIANT_INCLUDE,
        });
        if (existing) {
          return handleIdempotencyHit(existing, originalSha256, input.sizeBytes);
        }
      }

      let outcome: OptimizationOutcome;
      try {
        outcome = await optimization.optimize({
          inputPath: input.tempFilePath,
          category,
          mimeType: detected.mimeType,
          extension: detected.canonicalExtension,
          sizeBytes: input.sizeBytes,
          sha256: originalSha256,
        });
      } catch (error) {
        if (error instanceof OptimizationError) {
          if (error.code === "INVALID_IMAGE") {
            throw new AppError(
              422,
              "INVALID_IMAGE",
              "Image could not be decoded or is not supported.",
            );
          }
          if (error.code === "IMAGE_TOO_LARGE") {
            throw new AppError(
              413,
              "IMAGE_TOO_LARGE",
              "Image exceeds the maximum allowed pixel count.",
            );
          }
          if (error.code === "ANIMATED_IMAGE_UNSUPPORTED") {
            throw new AppError(
              415,
              "ANIMATED_IMAGE_UNSUPPORTED",
              "Animated images are not supported.",
            );
          }
          if (error.code === "OPTIMIZATION_QUEUE_FULL") {
            throw new AppError(
              503,
              "OPTIMIZATION_BUSY",
              "Image optimization queue is full. Try again later.",
            );
          }
          if (error.code === "OPTIMIZATION_TIMEOUT") {
            throw new AppError(
              504,
              "OPTIMIZATION_TIMEOUT",
              "Image optimization timed out.",
            );
          }
          throw new AppError(
            422,
            "INVALID_IMAGE",
            "Image could not be processed.",
          );
        }
        throw error;
      }

      if (
        outcome.primary === "OPTIMIZED" &&
        (!outcome.optimized || outcome.physicalStoredBytes <= 0)
      ) {
        throw new AppError(
          500,
          "OPTIMIZATION_INVALID_STATE",
          "Optimization produced an invalid state.",
        );
      }

      const fileId = randomUUID();
      const now = new Date();
      const year = now.getUTCFullYear();
      const month = String(now.getUTCMonth() + 1).padStart(2, "0");
      const fileBaseKey = `${project.storagePrefix}files/${year}/${month}/${fileId}`;
      const originalKey = `${fileBaseKey}/original.${detected.canonicalExtension}`;
      const optimizedKey = `${fileBaseKey}/optimized.webp`;
      const thumbnailKey = `${fileBaseKey}/thumbnail.webp`;
      const primaryObjectKey =
        outcome.primary === "OPTIMIZED" ? optimizedKey : originalKey;
      const physicalBytes = BigInt(outcome.physicalStoredBytes);
      const optimizationError =
        outcome.errorCode !== null
          ? `${outcome.errorCode}: ${outcome.errorMessage ?? ""}`.slice(0, 300)
          : null;
      const plannedKeys =
        outcome.primary === "OPTIMIZED"
          ? [
              optimizedKey,
              ...(outcome.originalRetained ? [originalKey] : []),
              ...(outcome.thumbnail ? [thumbnailKey] : []),
            ]
          : [originalKey];

      try {
        await prisma.$transaction(async (tx) => {
          const locked = await tx.$queryRaw<
            Array<{ storage_quota_bytes: bigint | null }>
          >`SELECT storage_quota_bytes FROM projects WHERE id = CAST(${project.id} AS uuid) FOR UPDATE`;

          if (locked.length === 0) {
            throw new AppError(404, "PROJECT_NOT_FOUND", "Project not found.");
          }

          const quotaBytes = locked[0]?.storage_quota_bytes ?? null;
          if (quotaBytes !== null) {
            const aggregate = await tx.storedFile.aggregate({
              where: {
                projectId: project.id,
                status: { in: ["PENDING", "READY", "DELETING"] },
              },
              _sum: { storedPhysicalBytes: true },
            });
            const usedBytes = aggregate._sum.storedPhysicalBytes ?? 0n;
            if (usedBytes + physicalBytes > quotaBytes) {
              throw new AppError(
                413,
                "STORAGE_QUOTA_EXCEEDED",
                "Project storage quota exceeded.",
              );
            }
          }

          await tx.storedFile.create({
            data: {
              id: fileId,
              projectId: project.id,
              originalFilename,
              originalMimeType: detected.mimeType,
              originalExtension: detected.canonicalExtension,
              mimeType: outcome.primaryMimeType,
              extension: outcome.primaryExtension,
              originalSizeBytes: BigInt(input.sizeBytes),
              storedSizeBytes: BigInt(outcome.primarySizeBytes),
              storedPhysicalBytes: physicalBytes,
              originalSha256,
              storedSha256: outcome.primarySha256,
              originalWidth: outcome.original?.width ?? null,
              originalHeight: outcome.original?.height ?? null,
              storedWidth: outcome.primaryWidth,
              storedHeight: outcome.primaryHeight,
              originalRetained: outcome.originalRetained,
              optimizationProfile: outcome.profile.name,
              retentionPolicy: outcome.policy,
              primaryRepresentation: outcome.primary,
              optimizationStatus: outcome.status,
              optimizationError,
              processingTimeMs: outcome.processingTimeMs,
              storageProvider: provider.name,
              bucket: config.storage.r2.bucket,
              objectKey: primaryObjectKey,
              category,
              ...(externalModule ? { externalModule } : {}),
              ...(externalEntityType ? { externalEntityType } : {}),
              ...(externalEntityId ? { externalEntityId } : {}),
              ...(metadata
                ? { metadata: metadata as Prisma.InputJsonValue }
                : {}),
              status: "PENDING",
              visibility: project.defaultVisibility,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              ...(actor.actorType === "API_KEY"
                ? { createdByApiKeyId: actor.apiKeyId }
                : { createdByUserId: actor.userId }),
            },
          });
        });
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        if (isPrismaError(error, "P2002") && idempotencyKey) {
          const existing = await prisma.storedFile.findFirst({
            where: { projectId: project.id, idempotencyKey },
            include: VARIANT_INCLUDE,
          });
          if (existing) {
            return handleIdempotencyHit(
              existing,
              originalSha256,
              input.sizeBytes,
            );
          }
        }
        throw error;
      }

      const uploadedKeys: string[] = [];

      try {
        if (outcome.primary === "ORIGINAL") {
          await uploadObject(uploadedKeys, {
            fileId,
            projectId: project.id,
            key: originalKey,
            body: createReadStream(input.tempFilePath),
            contentType: detected.mimeType,
            contentLength: input.sizeBytes,
            sha256: originalSha256,
          });
        } else {
          const optimized = outcome.optimized!;
          await uploadObject(uploadedKeys, {
            fileId,
            projectId: project.id,
            key: optimizedKey,
            body: optimized.buffer,
            contentType: "image/webp",
            contentLength: optimized.sizeBytes,
            sha256: optimized.sha256,
          });

          if (outcome.originalRetained) {
            await uploadObject(uploadedKeys, {
              fileId,
              projectId: project.id,
              key: originalKey,
              body: createReadStream(input.tempFilePath),
              contentType: detected.mimeType,
              contentLength: input.sizeBytes,
              sha256: originalSha256,
            });
          }

          if (outcome.thumbnail) {
            await uploadObject(uploadedKeys, {
              fileId,
              projectId: project.id,
              key: thumbnailKey,
              body: outcome.thumbnail.buffer,
              contentType: "image/webp",
              contentLength: outcome.thumbnail.sizeBytes,
              sha256: outcome.thumbnail.sha256,
            });
          }
        }
      } catch (error) {
        for (const key of plannedKeys) {
          await provider.delete(key).catch(() => undefined);
        }
        await prisma.storedFile
          .update({
            where: { id: fileId },
            data: { status: "FAILED", storedSizeBytes: 0n, storedPhysicalBytes: 0n },
          })
          .catch(() => undefined);
        await audit
          .record({
            ...auditActorFields(actor),
            projectId: project.id,
            action: "FILE_UPLOAD_FAILED",
            resourceType: "file",
            resourceId: fileId,
            outcome: "FAILURE",
            requestId,
            metadata: {
              reason: storageErrorCode(error),
              optimization_status: outcome.status,
            },
          })
          .catch(() => undefined);
        if (error instanceof AppError) {
          throw error;
        }
        throw new AppError(
          502,
          "STORAGE_UPLOAD_FAILED",
          "Could not upload the file to storage.",
        );
      }

      const variantData: Prisma.FileVariantCreateManyInput[] = [];
      if (outcome.primary === "OPTIMIZED" && outcome.originalRetained) {
        variantData.push({
          id: randomUUID(),
          fileId,
          variantType: "ORIGINAL",
          mimeType: detected.mimeType,
          objectKey: originalKey,
          sizeBytes: BigInt(input.sizeBytes),
          sha256: originalSha256,
          width: outcome.original?.width ?? null,
          height: outcome.original?.height ?? null,
          quality: null,
        });
      }
      if (outcome.thumbnail) {
        variantData.push({
          id: randomUUID(),
          fileId,
          variantType: "THUMBNAIL",
          mimeType: "image/webp",
          objectKey: thumbnailKey,
          sizeBytes: BigInt(outcome.thumbnail.sizeBytes),
          sha256: outcome.thumbnail.sha256,
          width: outcome.thumbnail.width,
          height: outcome.thumbnail.height,
          quality: outcome.thumbnail.quality,
        });
      }

      const persistReadyState = async (): Promise<StoredFile> => {
        let lastError: unknown;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            return await prisma.$transaction(
              async (tx) => {
                const updated = await tx.storedFile.update({
                  where: { id: fileId },
                  data: {
                    status: "READY",
                    storedSizeBytes: BigInt(outcome.primarySizeBytes),
                    storedPhysicalBytes: physicalBytes,
                    storedSha256: outcome.primarySha256,
                  },
                });
                if (variantData.length > 0) {
                  await tx.fileVariant.createMany({ data: variantData });
                }
                return updated;
              },
              { maxWait: 5_000, timeout: 10_000 },
            );
          } catch (error) {
            lastError = error;
            const retryable = isRetryablePrismaTransactionError(error);
            if (attempt < 3 && retryable) {
              logger?.warn?.(
                {
                  request_id: requestId,
                  file_id: fileId,
                  attempt,
                  error_code:
                    typeof error === "object" &&
                    error !== null &&
                    "code" in error
                      ? (error as { code?: unknown }).code
                      : undefined,
                },
                "Retrying upload persistence transaction after transient Prisma error",
              );
              await new Promise((resolve) =>
                setTimeout(resolve, 150 * attempt),
              );
              continue;
            }
            throw error;
          }
        }
        throw lastError ?? new Error("Upload persistence did not complete.");
      };

      let updatedFile: StoredFile;
      let storedVariants: FileVariant[];
      try {
        updatedFile = await persistReadyState();
        storedVariants = await prisma.fileVariant.findMany({
          where: { fileId },
          orderBy: { createdAt: "asc" },
        });
      } catch (error) {
        logger?.error(
          {
            err: error,
            request_id: requestId,
            file_id: fileId,
            error_name: error instanceof Error ? error.name : typeof error,
            error_code:
              typeof error === "object" &&
              error !== null &&
              "code" in error
                ? (error as { code?: unknown }).code
                : undefined,
          },
          "Failed to persist uploaded file metadata after storage upload",
        );
        let cleanupSucceeded = true;
        for (const key of plannedKeys) {
          try {
            await provider.delete(key);
          } catch {
            cleanupSucceeded = false;
          }
        }
        await prisma.storedFile
          .update({
            where: { id: fileId },
            data: { status: "FAILED", storedSizeBytes: 0n, storedPhysicalBytes: 0n },
          })
          .catch(() => undefined);
        await audit
          .record({
            ...auditActorFields(actor),
            projectId: project.id,
            action: "FILE_UPLOAD_FAILED",
            resourceType: "file",
            resourceId: fileId,
            outcome: "FAILURE",
            requestId,
            metadata: {
              reason: "POST_UPLOAD_PERSISTENCE_FAILED",
              storage_cleanup_succeeded: cleanupSucceeded,
              optimization_status: outcome.status,
              error_name: error instanceof Error ? error.name : typeof error,
              error_code:
                typeof error === "object" &&
                error !== null &&
                "code" in error &&
                typeof (error as { code?: unknown }).code === "string"
                  ? ((error as { code?: string }).code ?? null)
                  : null,
            },
          })
          .catch(() => undefined);
        throw new AppError(
          500,
          "STORAGE_PERSISTENCE_FAILED",
          "File could not be persisted after upload.",
        );
      }

      await audit.record({
        ...auditActorFields(actor),
        projectId: project.id,
        action: "FILE_UPLOADED",
        resourceType: "file",
        resourceId: fileId,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          category,
          original_mime_type: detected.mimeType,
          mime_type: outcome.primaryMimeType,
          original_size_bytes: String(input.sizeBytes),
          stored_size_bytes: String(outcome.primarySizeBytes),
          stored_physical_bytes: String(outcome.physicalStoredBytes),
          optimization_profile: outcome.profile.name,
          retention_policy: outcome.policy,
          primary_representation: outcome.primary,
          optimization_status: outcome.status,
          original_retained: outcome.originalRetained,
          thumbnail_created: outcome.thumbnail !== null,
          compression_percent: outcome.compressionPercent,
          processing_time_ms: outcome.processingTimeMs,
          ...(outcome.errorCode ? { optimization_error_code: outcome.errorCode } : {}),
          ...(externalModule ? { external_module: externalModule } : {}),
          ...(externalEntityType
            ? { external_entity_type: externalEntityType }
            : {}),
          ...(externalEntityId
            ? { external_entity_id: externalEntityId }
            : {}),
        },
      });

      return {
        file: toStoredFileResponse(updatedFile, storedVariants),
        replayed: false,
      };
    },

    async list(projectId, filters, pagination) {
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "`from` must be earlier than or equal to `to`.",
        );
      }

      const where: Prisma.StoredFileWhereInput = {
        projectId,
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.external_module
          ? { externalModule: filters.external_module }
          : {}),
        ...(filters.external_entity_type
          ? { externalEntityType: filters.external_entity_type }
          : {}),
        ...(filters.external_entity_id
          ? { externalEntityId: filters.external_entity_id }
          : {}),
        ...(filters.mime_type ? { mimeType: filters.mime_type } : {}),
        ...(filters.search
          ? {
              originalFilename: {
                contains: filters.search,
                mode: "insensitive" as const,
              },
            }
          : {}),
        ...(filters.status
          ? { status: filters.status }
          : { status: { not: "DELETED" } }),
        ...(filters.from || filters.to
          ? {
              createdAt: {
                ...(filters.from ? { gte: filters.from } : {}),
                ...(filters.to ? { lte: filters.to } : {}),
              },
            }
          : {}),
      };

      const [files, total] = await Promise.all([
        prisma.storedFile.findMany({
          where,
          include: VARIANT_INCLUDE,
          orderBy: { createdAt: "desc" },
          skip: pagination.skip,
          take: pagination.take,
        }),
        prisma.storedFile.count({ where }),
      ]);

      return {
        items: files.map((file) => toStoredFileResponse(file, file.variants)),
        total,
      };
    },

    async get(projectId, fileId) {
      const file = await findFileOrThrow(projectId, fileId);
      return toStoredFileResponse(file, file.variants);
    },

    async getReadyFile(projectId, fileId) {
      return findReadyFileOrThrow(projectId, fileId);
    },

    async download(projectId, fileId, representation = "primary") {
      const file = await findReadyFileOrThrow(projectId, fileId);
      const resolved = resolveRepresentation(
        file,
        file.variants,
        representation,
      );
      try {
        const result = await provider.download(resolved.objectKey);
        return { file, representation: resolved, stream: result.body };
      } catch (error) {
        if (
          error instanceof StorageProviderError &&
          error.code === "OBJECT_NOT_FOUND"
        ) {
          throw new AppError(
            404,
            "STORAGE_OBJECT_NOT_FOUND",
            "Stored object was not found in storage.",
          );
        }
        throw new AppError(
          502,
          "STORAGE_DOWNLOAD_FAILED",
          "Could not download the file from storage.",
        );
      }
    },

    async updateMetadata(actor, projectId, fileId, input, requestId) {
      const file = await findReadyFileOrThrow(projectId, fileId);
      const data: Prisma.StoredFileUpdateInput = {};
      const changedFields: string[] = [];

      if (input.category !== undefined) {
        data.category = validateCategory(input.category);
        changedFields.push("category");
      }

      for (const [key, value, fieldName] of [
        ["externalModule", input.external_module, "external_module"],
        ["externalEntityType", input.external_entity_type, "external_entity_type"],
        ["externalEntityId", input.external_entity_id, "external_entity_id"],
      ] as const) {
        if (value === undefined) {
          continue;
        }
        if (value === null || value.trim().length === 0) {
          data[key] = null;
        } else {
          data[key] = normalizeExternalReference(value, fieldName);
        }
        changedFields.push(fieldName);
      }

      if (input.metadata !== undefined) {
        if (input.metadata === null) {
          data.metadata = Prisma.DbNull;
        } else {
          const metadata = parseMetadataObject(input.metadata);
          if (!metadata) {
            throw new AppError(
              400,
              "INVALID_METADATA",
              "metadata must be a JSON object or null.",
            );
          }
          data.metadata = metadata as Prisma.InputJsonValue;
        }
        changedFields.push("metadata");
      }

      if (changedFields.length === 0) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "At least one metadata field must be provided.",
        );
      }

      const updated = await prisma.storedFile.update({
        where: { id: file.id },
        data,
        include: VARIANT_INCLUDE,
      });

      await audit.record({
        ...auditActorFields(actor),
        projectId,
        action: "FILE_METADATA_UPDATED",
        resourceType: "file",
        resourceId: file.id,
        outcome: "SUCCESS",
        requestId,
        metadata: { changed_fields: changedFields },
      });

      return toStoredFileResponse(updated, updated.variants);
    },

    async createSignedUrl(
      actor,
      projectId,
      fileId,
      expiresInSeconds,
      requestId,
      representation = "primary",
    ) {
      const file = await findReadyFileOrThrow(projectId, fileId);
      const resolved = resolveRepresentation(
        file,
        file.variants,
        representation,
      );
      const effectiveExpiration =
        expiresInSeconds ?? config.limits.signedUrlExpirationSeconds;

      let signed;
      try {
        signed = await provider.createSignedDownloadUrl(resolved.objectKey, {
          expiresInSeconds: effectiveExpiration,
        });
      } catch {
        throw new AppError(
          502,
          "STORAGE_SIGNED_URL_FAILED",
          "Could not generate a signed URL.",
        );
      }

      await audit.record({
        ...auditActorFields(actor),
        projectId,
        action: "FILE_SIGNED_URL_CREATED",
        resourceType: "file",
        resourceId: file.id,
        outcome: "SUCCESS",
        requestId,
        metadata: {
          representation: resolved.kind,
          expires_in_seconds: effectiveExpiration,
        },
      });

      return {
        file_id: file.id,
        representation: resolved.kind,
        url: signed.url,
        expires_at: signed.expiresAt,
        expires_in_seconds: effectiveExpiration,
        method: "GET",
      };
    },

    async delete(actor, projectId, fileId, requestId) {
      const file = await findFileOrThrow(projectId, fileId);

      if (file.status === "DELETED") {
        return toStoredFileResponse(file, file.variants);
      }
      if (file.status === "PENDING" || file.status === "FAILED") {
        throw new AppError(
          409,
          "FILE_NOT_READY",
          "Only stored files can be deleted.",
        );
      }

      if (file.status === "READY") {
        const transitioned = await prisma.storedFile.updateMany({
          where: { id: file.id, projectId, status: "READY" },
          data: { status: "DELETING" },
        });
        if (transitioned.count !== 1) {
          const current = await findFileOrThrow(projectId, fileId);
          if (current.status === "DELETED") {
            return toStoredFileResponse(current, current.variants);
          }
          if (current.status !== "DELETING") {
            throw new AppError(
              409,
              "FILE_STATE_CONFLICT",
              "File state changed during deletion.",
            );
          }
        }
      }

      const objectKeys = [
        file.objectKey,
        ...file.variants.map((variant) => variant.objectKey),
      ];
      let deletionFailed = false;
      let failureCode = "UNKNOWN_ERROR";
      for (const key of objectKeys) {
        try {
          await provider.delete(key);
        } catch (error) {
          deletionFailed = true;
          failureCode = storageErrorCode(error);
        }
      }

      if (deletionFailed) {
        await audit
          .record({
            ...auditActorFields(actor),
            projectId,
            action: "FILE_DELETE_FAILED",
            resourceType: "file",
            resourceId: file.id,
            outcome: "FAILURE",
            requestId,
            metadata: { reason: failureCode },
          })
          .catch(() => undefined);
        throw new AppError(
          502,
          "STORAGE_DELETE_FAILED",
          "Could not delete the stored objects. The file remains in DELETING state for retry.",
        );
      }

      try {
        const updated = await prisma.storedFile.update({
          where: { id: file.id },
          data: { status: "DELETED", deletedAt: new Date() },
          include: VARIANT_INCLUDE,
        });

        await audit.record({
          ...auditActorFields(actor),
          projectId,
          action: "FILE_DELETED",
          resourceType: "file",
          resourceId: file.id,
          outcome: "SUCCESS",
          requestId,
          metadata: {
            category: file.category,
            original_mime_type: file.originalMimeType,
            mime_type: file.mimeType,
            original_size_bytes: file.originalSizeBytes.toString(),
            stored_physical_bytes: file.storedPhysicalBytes.toString(),
            variants_deleted: file.variants.length,
          },
        });

        return toStoredFileResponse(updated, updated.variants);
      } catch {
        throw new AppError(
          500,
          "STORAGE_PERSISTENCE_FAILED",
          "Stored objects were deleted but the file state could not be persisted.",
        );
      }
    },

    async stats(projectId) {
      const project = await getProjectOrThrow(projectId);
      const activeStatuses: StoredFileStatus[] = ["READY", "DELETING"];

      const [
        fileCount,
        readyCount,
        optimizedCount,
        aggregate,
        byCategory,
        byMimeType,
      ] = await Promise.all([
        prisma.storedFile.count({
          where: { projectId, status: { in: activeStatuses } },
        }),
        prisma.storedFile.count({
          where: { projectId, status: "READY" },
        }),
        prisma.storedFile.count({
          where: {
            projectId,
            status: "READY",
            primaryRepresentation: "OPTIMIZED",
          },
        }),
        prisma.storedFile.aggregate({
          where: { projectId, status: { in: activeStatuses } },
          _sum: {
            originalSizeBytes: true,
            storedSizeBytes: true,
            storedPhysicalBytes: true,
          },
        }),
        prisma.storedFile.groupBy({
          by: ["category"],
          where: { projectId, status: { in: activeStatuses } },
          _count: { _all: true },
          _sum: { storedPhysicalBytes: true },
          orderBy: { category: "asc" },
        }),
        prisma.storedFile.groupBy({
          by: ["mimeType"],
          where: { projectId, status: { in: activeStatuses } },
          _count: { _all: true },
          _sum: { storedPhysicalBytes: true },
          orderBy: { mimeType: "asc" },
        }),
      ]);

      const storedBytes = aggregate._sum.storedPhysicalBytes ?? 0n;
      const primaryBytes = aggregate._sum.storedSizeBytes ?? 0n;
      const originalBytes = aggregate._sum.originalSizeBytes ?? 0n;
      const variantBytes = storedBytes - primaryBytes;
      const netSavingsBytes = originalBytes - storedBytes;
      const quota = project.storageQuotaBytes;
      const remaining =
        quota === null
          ? null
          : quota > storedBytes
            ? quota - storedBytes
            : 0n;

      return {
        project_id: project.id,
        file_count: fileCount,
        ready_file_count: readyCount,
        optimized_file_count: optimizedCount,
        stored_bytes: storedBytes.toString(),
        original_bytes: originalBytes.toString(),
        primary_bytes: primaryBytes.toString(),
        variant_bytes: variantBytes.toString(),
        net_savings_bytes: netSavingsBytes.toString(),
        quota_bytes: quota === null ? null : quota.toString(),
        remaining_bytes: remaining === null ? null : remaining.toString(),
        by_category: byCategory.map((row) => ({
          category: row.category,
          file_count: row._count._all,
          stored_bytes: (row._sum.storedPhysicalBytes ?? 0n).toString(),
        })),
        by_mime_type: byMimeType.map((row) => ({
          mime_type: row.mimeType,
          file_count: row._count._all,
          stored_bytes: (row._sum.storedPhysicalBytes ?? 0n).toString(),
        })),
      };
    },
  };
}
