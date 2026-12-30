import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import {
  detectFileType,
  sanitizeOriginalFilename,
  validateDeclaredMime,
  validateFilenameExtension,
  validateProjectMimeType,
} from "../files/file-validation.js";
import { resolveRequestProjectId } from "../files/file-auth.js";
import {
  writeStreamToTempFile,
  type TempUploadFile,
} from "../files/temp-storage.js";
import {
  OptimizationError,
  type OptimizationService,
  type OptimizationProfileDefinition,
} from "./index.js";
import { resolveOptimizationProfile } from "./optimization.profiles.js";
import { PreviewStore } from "./preview-store.js";

export interface OptimizationRoutesOptions {
  guards: AuthGuards;
  config: AppConfig;
  optimizationService: OptimizationService;
}

const ALLOWED_FIELDS = new Set([
  "profile",
  "quality",
  "max_dimension",
  "lossless",
  "generate_thumbnail",
]);

const MAX_LAB_DIMENSION = 4096;
const MIN_LAB_DIMENSION = 64;
const MIN_LAB_QUALITY = 40;
const MAX_LAB_QUALITY = 100;

function parseBooleanField(
  value: string | undefined,
  field: string,
): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "off"].includes(normalized)) {
    return false;
  }
  throw new AppError(
    400,
    "VALIDATION_ERROR",
    `${field} must be a boolean value.`,
  );
}

function parseIntField(
  value: string | undefined,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  if (!/^\d+$/.test(value.trim())) {
    throw new AppError(400, "VALIDATION_ERROR", `${field} must be an integer.`);
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `${field} must be between ${min} and ${max}.`,
    );
  }
  return parsed;
}

function mapMultipartError(error: unknown): AppError | null {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  const code = String((error as { code?: unknown }).code);
  if (code === "FST_REQ_FILE_TOO_LARGE") {
    return new AppError(
      413,
      "FILE_TOO_LARGE",
      "File exceeds the maximum allowed size.",
    );
  }
  if (
    code === "FST_FILES_LIMIT" ||
    code === "FST_PARTS_LIMIT" ||
    code === "FST_FIELDS_LIMIT"
  ) {
    return new AppError(400, "INVALID_MULTIPART", "Invalid multipart request.");
  }
  if (code === "FST_INVALID_MULTIPART_CONTENT_TYPE") {
    return new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be multipart/form-data.",
    );
  }
  return null;
}

function mapOptimizationError(error: OptimizationError): AppError {
  switch (error.code) {
    case "INVALID_IMAGE":
      return new AppError(
        422,
        "INVALID_IMAGE",
        "Image could not be decoded or is not supported.",
      );
    case "IMAGE_TOO_LARGE":
      return new AppError(
        413,
        "IMAGE_TOO_LARGE",
        "Image exceeds the maximum allowed pixel count.",
      );
    case "ANIMATED_IMAGE_UNSUPPORTED":
      return new AppError(
        415,
        "ANIMATED_IMAGE_UNSUPPORTED",
        "Animated images are not supported.",
      );
    case "UNSUPPORTED_MEDIA_TYPE":
      return new AppError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Optimization lab only supports JPEG, PNG and WebP images.",
      );
    case "OPTIMIZATION_TIMEOUT":
      return new AppError(
        504,
        "OPTIMIZATION_TIMEOUT",
        "Image optimization timed out.",
      );
    case "OPTIMIZATION_QUEUE_FULL":
      return new AppError(
        503,
        "OPTIMIZATION_BUSY",
        "Image optimization queue is full. Try again later.",
      );
    default:
      return new AppError(
        422,
        "OPTIMIZATION_FAILED",
        "Image optimization failed validation.",
      );
  }
}

const previewIdParamsSchema = z.object({
  previewId: z.string().uuid(),
});

const previewResultQuerySchema = z.object({
  kind: z.enum(["optimized", "thumbnail"]).default("optimized"),
});

export const optimizationRoutes: FastifyPluginAsync<
  OptimizationRoutesOptions
> = async (app, options) => {
  const { guards, config, optimizationService } = options;
  const previewStore = new PreviewStore(config.previewStore);
  const adminRateConfig = {
    rateLimit: {
      max: config.adminRateLimit.max,
      timeWindow: config.adminRateLimit.windowMs,
    },
  };

  app.post(
    "/api/v1/optimization/preview",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectHeaderRole("MANAGER", { requireActive: true }),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Optimization Lab"],
        summary: "Procesar imagen en laboratorio (sin persistencia)",
        description:
          "Procesa una imagen con Sharp y parámetros experimentales sin guardar en R2 ni crear StoredFile/FileVariant. Devuelve métricas y un preview temporal con expiración.",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw new AppError(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Content-Type must be multipart/form-data.",
        );
      }

      const project = request.projectAccess!.project;
      const globalMaxBytes =
        BigInt(config.limits.maxUploadSizeMb) * 1024n * 1024n;
      const effectiveMaxBytes =
        project.maxFileSizeBytes < globalMaxBytes
          ? project.maxFileSizeBytes
          : globalMaxBytes;
      const maxBytes = Number(effectiveMaxBytes);
      if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
        throw new AppError(
          400,
          "INVALID_PROJECT_LIMIT",
          "Project maximum file size is invalid.",
        );
      }

      let tempFile: TempUploadFile | undefined;
      let fileSeen = false;
      let originalFilename = "";
      let declaredMime = "";
      const fields: Record<string, string> = {};

      try {
        for await (const part of request.parts()) {
          if (part.type === "file") {
            if (fileSeen) {
              part.file.resume();
              throw new AppError(
                400,
                "MULTIPLE_FILES_NOT_ALLOWED",
                "Only one file part is allowed.",
              );
            }
            if (part.fieldname !== "file") {
              part.file.resume();
              throw new AppError(
                400,
                "INVALID_FILE_FIELD",
                "File part must be named 'file'.",
              );
            }
            fileSeen = true;
            originalFilename = part.filename ?? "";
            declaredMime = part.mimetype ?? "";
            tempFile = await writeStreamToTempFile(part.file, {
              directory: config.uploadTempDir,
              maxBytes,
            });
          } else {
            if (!ALLOWED_FIELDS.has(part.fieldname)) {
              throw new AppError(
                400,
                "UNKNOWN_FORM_FIELD",
                `Unknown form field: ${part.fieldname}.`,
              );
            }
            if (fields[part.fieldname] !== undefined) {
              throw new AppError(
                400,
                "DUPLICATE_FORM_FIELD",
                `Duplicate form field: ${part.fieldname}.`,
              );
            }
            fields[part.fieldname] = String(part.value);
          }
        }

        if (!fileSeen || !tempFile) {
          throw new AppError(
            400,
            "FILE_REQUIRED",
            "A file part named 'file' is required.",
          );
        }

        const profileName = fields.profile?.trim() || "product_image";
        const baseProfile = resolveOptimizationProfile(profileName, "image/jpeg");
        if (baseProfile.outputFormat !== "webp") {
          throw new AppError(
            400,
            "INVALID_PROFILE",
            "The selected profile is not an image optimization profile.",
          );
        }

        const quality = parseIntField(
          fields.quality,
          "quality",
          MIN_LAB_QUALITY,
          MAX_LAB_QUALITY,
        );
        const maxDimension = parseIntField(
          fields.max_dimension,
          "max_dimension",
          MIN_LAB_DIMENSION,
          MAX_LAB_DIMENSION,
        );
        const lossless = parseBooleanField(fields.lossless, "lossless");
        const generateThumbnail = parseBooleanField(
          fields.generate_thumbnail,
          "generate_thumbnail",
        );

        const resolvedLossless = lossless ?? baseProfile.lossless;
        const experimentalProfile: OptimizationProfileDefinition = {
          ...baseProfile,
          maxDimensionPx: maxDimension ?? baseProfile.maxDimensionPx,
          quality:
            quality ??
            baseProfile.quality ??
            (resolvedLossless ? null : 85),
          lossless: resolvedLossless,
          generateThumbnail: generateThumbnail ?? baseProfile.generateThumbnail,
          thumbnailMaxDimensionPx: baseProfile.thumbnailMaxDimensionPx ?? 400,
          thumbnailQuality: baseProfile.thumbnailQuality ?? 80,
        };

        const detected = await detectFileType(tempFile.path);
        if (detected.mimeType === "application/pdf") {
          throw new AppError(
            415,
            "UNSUPPORTED_MEDIA_TYPE",
            "Optimization lab only supports JPEG, PNG and WebP images.",
          );
        }
        validateDeclaredMime(declaredMime, detected.mimeType);
        const sanitizedFilename = sanitizeOriginalFilename(originalFilename);
        validateFilenameExtension(sanitizedFilename, detected);
        validateProjectMimeType(project.allowedMimeTypes, detected.mimeType);

        let result;
        try {
          result = await optimizationService.optimizeExperimental(
            {
              inputPath: tempFile.path,
              category: profileName,
              mimeType: detected.mimeType,
              extension: detected.canonicalExtension,
              sizeBytes: tempFile.sizeBytes,
              sha256: "",
            },
            experimentalProfile,
          );
        } catch (error) {
          if (error instanceof OptimizationError) {
            throw mapOptimizationError(error);
          }
          throw error;
        }

        const preview = previewStore.create({
          userId: request.auth!.userId,
          projectId: project.id,
          optimized: {
            buffer: result.optimized.buffer,
            mimeType: result.optimized.mimeType,
            sizeBytes: result.optimized.sizeBytes,
            sha256: result.optimized.sha256,
          },
          thumbnail: result.thumbnail
            ? {
                buffer: result.thumbnail.buffer,
                mimeType: result.thumbnail.mimeType,
                sizeBytes: result.thumbnail.sizeBytes,
                sha256: result.thumbnail.sha256,
              }
            : null,
        });

        if (!preview) {
          throw new AppError(
            503,
            "PREVIEW_CAPACITY_EXCEEDED",
            "Optimization preview capacity exceeded. Try again later.",
          );
        }

        reply.header("Cache-Control", "no-store");
        return {
          success: true,
          data: {
            preview_id: preview.id,
            expires_at: new Date(preview.expiresAt).toISOString(),
            persisted: false,
            profile: {
              name: experimentalProfile.name,
              max_dimension_px: experimentalProfile.maxDimensionPx,
              output_format: experimentalProfile.outputFormat,
              quality: experimentalProfile.quality,
              lossless: experimentalProfile.lossless,
              generate_thumbnail: experimentalProfile.generateThumbnail,
            },
            original: {
              filename: sanitizedFilename,
              mime_type: detected.mimeType,
              size_bytes: String(tempFile.sizeBytes),
              width: result.original.width,
              height: result.original.height,
              has_alpha: result.original.hasAlpha,
            },
            optimized: {
              mime_type: result.optimized.mimeType,
              size_bytes: String(result.optimized.sizeBytes),
              width: result.optimized.width,
              height: result.optimized.height,
              has_alpha: result.optimized.hasAlpha,
              sha256: result.optimized.sha256,
              quality: result.optimized.quality,
              lossless: result.optimized.lossless,
              compression_percent: result.compressionPercent,
              saving_bytes: String(result.savingBytes),
            },
            thumbnail: result.thumbnail
              ? {
                  mime_type: result.thumbnail.mimeType,
                  size_bytes: String(result.thumbnail.sizeBytes),
                  width: result.thumbnail.width,
                  height: result.thumbnail.height,
                  sha256: result.thumbnail.sha256,
                }
              : null,
            processing_time_ms: result.processingTimeMs,
            resized: {
              max_dimension_px: experimentalProfile.maxDimensionPx,
            },
          },
        };
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        const mapped = mapMultipartError(error);
        if (mapped) {
          throw mapped;
        }
        throw error;
      } finally {
        if (tempFile) {
          await tempFile.cleanup();
        }
      }
    },
  );

  app.get(
    "/api/v1/optimization/preview/:previewId/result",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectHeaderRole("READER"),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Optimization Lab"],
        summary: "Obtener resultado binario de un preview temporal",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request, reply) => {
      const params = parseInput(previewIdParamsSchema, request.params);
      const query = parseInput(previewResultQuerySchema, request.query);
      const projectId = resolveRequestProjectId(request);
      const record = previewStore.getForActor(
        params.previewId,
        request.auth!.userId,
        projectId,
      );
      if (!record) {
        throw new AppError(
          404,
          "PREVIEW_NOT_FOUND",
          "Preview not found or expired.",
        );
      }

      const binary =
        query.kind === "thumbnail" ? record.thumbnail : record.optimized;
      if (!binary) {
        throw new AppError(
          404,
          "REPRESENTATION_NOT_FOUND",
          "Requested preview representation is not available.",
        );
      }

      reply.header("Content-Type", binary.mimeType);
      reply.header("Content-Length", binary.sizeBytes.toString());
      reply.header("Cache-Control", "no-store");
      reply.header("Content-Disposition", 'inline; filename="preview.webp"');
      reply.header("X-UNYX-SHA256", binary.sha256);
      return reply.send(binary.buffer);
    },
  );

  app.delete(
    "/api/v1/optimization/preview/:previewId",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireProjectHeaderRole("READER"),
      ],
      config: adminRateConfig,
      schema: {
        tags: ["Optimization Lab"],
        summary: "Liberar preview temporal del laboratorio",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const params = parseInput(previewIdParamsSchema, request.params);
      const projectId = resolveRequestProjectId(request);
      const removed = previewStore.removeForActor(
        params.previewId,
        request.auth!.userId,
        projectId,
      );
      return { success: true, data: { removed } };
    },
  );
};
