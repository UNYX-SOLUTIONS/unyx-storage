import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { buildPaginationMeta } from "../../utils/pagination.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "../auth/auth.middleware.js";
import {
  createFileAccessGuard,
  resolveFileActor,
  resolveRequestProjectId,
} from "./file-auth.js";
import {
  writeStreamToTempFile,
  type TempUploadFile,
} from "./temp-storage.js";
import type { FilesService } from "./files.service.js";

export interface FilesRoutesOptions {
  filesService: FilesService;
  guards: AuthGuards;
  config: AppConfig;
}

const fileIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listFilesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(100).optional(),
  category: z.string().trim().min(1).max(64).optional(),
  external_module: z.string().trim().min(1).max(128).optional(),
  external_entity_type: z.string().trim().min(1).max(128).optional(),
  external_entity_id: z.string().trim().min(1).max(128).optional(),
  mime_type: z.string().trim().min(3).max(127).optional(),
  status: z
    .enum(["PENDING", "READY", "FAILED", "DELETING", "DELETED"])
    .optional(),
  from: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  to: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
});

const updateMetadataSchema = z
  .object({
    category: z.string().trim().min(2).max(64).optional(),
    external_module: z.string().trim().max(128).nullable().optional(),
    external_entity_type: z.string().trim().max(128).nullable().optional(),
    external_entity_id: z.string().trim().max(128).nullable().optional(),
    metadata: z.record(z.unknown()).nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      Object.values(value).some((field) => field !== undefined),
    "At least one metadata field must be provided.",
  );

const representationSchema = z.enum([
  "primary",
  "original",
  "optimized",
  "thumbnail",
]);

const downloadQuerySchema = z.object({
  representation: representationSchema.optional(),
});

const signedUrlBodySchema = z
  .object({
    expires_in_seconds: z.number().int().min(30).max(604_800).optional(),
    representation: representationSchema.optional(),
  })
  .strict();

const ALLOWED_FORM_FIELDS = new Set([
  "category",
  "external_module",
  "external_entity_type",
  "external_entity_id",
  "metadata",
]);

function buildContentDisposition(
  filename: string,
  disposition: "attachment" | "inline" = "attachment",
): string {
  const fallback = filename
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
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
  if (code === "FST_FILES_LIMIT" || code === "FST_PARTS_LIMIT" || code === "FST_FIELDS_LIMIT") {
    return new AppError(
      400,
      "INVALID_MULTIPART",
      "Invalid multipart request.",
    );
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

export const filesRoutes: FastifyPluginAsync<FilesRoutesOptions> = async (
  app,
  options,
) => {
  const { filesService, guards, config } = options;
  const requireFileAccess = createFileAccessGuard(guards);

  app.post(
    "/api/v1/files",
    {
      preHandler: [requireFileAccess("upload")],
      schema: {
        tags: ["Files"],
        summary: "Cargar archivo",
        description:
          "Carga un archivo mediante multipart/form-data. Campos: file (obligatorio), category, external_module, external_entity_type, external_entity_id, metadata (JSON). Acepta JPEG, PNG, WebP y PDF. Soporta Idempotency-Key opcional.",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request, reply) => {
      const actor = resolveFileActor(request);

      if (!request.isMultipart()) {
        throw new AppError(
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Content-Type must be multipart/form-data.",
        );
      }

      const project = await filesService.getProjectForUpload(
        resolveRequestProjectId(request),
      );
      const globalMaxBytes = BigInt(config.limits.maxUploadSizeMb) * 1024n * 1024n;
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

      const rawIdempotencyKey = request.headers["idempotency-key"];
      if (Array.isArray(rawIdempotencyKey)) {
        throw new AppError(
          400,
          "INVALID_IDEMPOTENCY_KEY",
          "Idempotency-Key must be a single header value.",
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
            if (!ALLOWED_FORM_FIELDS.has(part.fieldname)) {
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

        const result = await filesService.upload(
          actor,
          {
            tempFilePath: tempFile.path,
            originalFilenameRaw: originalFilename,
            declaredMimeType: declaredMime,
            sizeBytes: tempFile.sizeBytes,
            ...(fields.category !== undefined
              ? { category: fields.category }
              : {}),
            ...(fields.external_module !== undefined
              ? { external_module: fields.external_module }
              : {}),
            ...(fields.external_entity_type !== undefined
              ? { external_entity_type: fields.external_entity_type }
              : {}),
            ...(fields.external_entity_id !== undefined
              ? { external_entity_id: fields.external_entity_id }
              : {}),
            ...(fields.metadata !== undefined
              ? { metadata: fields.metadata }
              : {}),
            ...(typeof rawIdempotencyKey === "string"
              ? { idempotencyKey: rawIdempotencyKey }
              : {}),
          },
          request.id,
        );

        if (result.replayed) {
          reply.header("idempotency-replayed", "true");
        }
        reply.code(201);
        return { success: true, data: result.file };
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
    "/api/v1/files",
    {
      preHandler: [requireFileAccess("list")],
      schema: {
        tags: ["Files"],
        summary: "Listar archivos del proyecto",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => {
      const query = parseInput(listFilesQuerySchema, request.query);
      const pagination = {
        page: query.page,
        limit: query.limit,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      };
      const result = await filesService.list(
        resolveRequestProjectId(request),
        {
          ...(query.search ? { search: query.search } : {}),
          ...(query.category ? { category: query.category } : {}),
          ...(query.external_module
            ? { external_module: query.external_module }
            : {}),
          ...(query.external_entity_type
            ? { external_entity_type: query.external_entity_type }
            : {}),
          ...(query.external_entity_id
            ? { external_entity_id: query.external_entity_id }
            : {}),
          ...(query.mime_type ? { mime_type: query.mime_type } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.from ? { from: query.from } : {}),
          ...(query.to ? { to: query.to } : {}),
        },
        pagination,
      );
      return {
        success: true,
        data: {
          items: result.items,
          pagination: buildPaginationMeta(
            result.total,
            pagination.page,
            pagination.limit,
          ),
        },
      };
    },
  );

  app.get(
    "/api/v1/files/:id",
    {
      preHandler: [requireFileAccess("read")],
      schema: {
        tags: ["Files"],
        summary: "Consultar metadatos de archivo",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const file = await filesService.get(resolveRequestProjectId(request), id);
      return { success: true, data: file };
    },
  );

  app.get(
    "/api/v1/files/:id/download",
    {
      preHandler: [requireFileAccess("read")],
      schema: {
        tags: ["Files"],
        summary: "Descargar archivo (streaming)",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request, reply) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const query = parseInput(downloadQuerySchema, request.query);
      const result = await filesService.download(
        resolveRequestProjectId(request),
        id,
        query.representation,
      );
      reply.header("Content-Type", result.representation.mimeType);
      reply.header("Content-Length", result.representation.sizeBytes.toString());
      reply.header(
        "Content-Disposition",
        buildContentDisposition(result.representation.filename),
      );
      reply.header("Cache-Control", "private, no-store");
      return reply.send(result.stream);
    },
  );

  app.get(
    "/api/v1/files/:id/thumbnail",
    {
      preHandler: [requireFileAccess("read")],
      schema: {
        tags: ["Files"],
        summary: "Descargar miniatura del archivo",
        description:
          "Devuelve la miniatura WebP generada cuando está disponible.",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request, reply) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const result = await filesService.download(
        resolveRequestProjectId(request),
        id,
        "thumbnail",
      );
      reply.header("Content-Type", result.representation.mimeType);
      reply.header("Content-Length", result.representation.sizeBytes.toString());
      reply.header(
        "Content-Disposition",
        buildContentDisposition(result.representation.filename, "inline"),
      );
      reply.header("Cache-Control", "private, no-store");
      return reply.send(result.stream);
    },
  );

  app.post(
    "/api/v1/files/:id/signed-url",
    {
      preHandler: [requireFileAccess("signed-url")],
      schema: {
        tags: ["Files"],
        summary: "Generar URL temporal de descarga",
        description:
          "Genera una URL firmada de descarga con vigencia limitada (300 s por defecto). La URL no se almacena ni se registra.",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request, reply) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const input = parseInput(signedUrlBodySchema, request.body ?? {});
      const result = await filesService.createSignedUrl(
        resolveFileActor(request),
        resolveRequestProjectId(request),
        id,
        input.expires_in_seconds,
        request.id,
        input.representation,
      );
      reply.header("Cache-Control", "no-store");
      return { success: true, data: result };
    },
  );

  app.patch(
    "/api/v1/files/:id/metadata",
    {
      preHandler: [requireFileAccess("metadata")],
      schema: {
        tags: ["Files"],
        summary: "Actualizar metadatos autorizados del archivo",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const input = parseInput(updateMetadataSchema, request.body);
      const file = await filesService.updateMetadata(
        resolveFileActor(request),
        resolveRequestProjectId(request),
        id,
        input,
        request.id,
      );
      return { success: true, data: file };
    },
  );

  app.delete(
    "/api/v1/files/:id",
    {
      preHandler: [requireFileAccess("delete")],
      schema: {
        tags: ["Files"],
        summary: "Eliminar archivo",
        description:
          "Transiciona el archivo a DELETING, elimina el objeto de R2 y marca DELETED conservando metadatos y auditoría. Idempotente para archivos ya eliminados.",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => {
      const { id } = parseInput(fileIdParamsSchema, request.params);
      const file = await filesService.delete(
        resolveFileActor(request),
        resolveRequestProjectId(request),
        id,
        request.id,
      );
      return { success: true, data: file };
    },
  );

  app.get(
    "/api/v1/storage/stats",
    {
      preHandler: [requireFileAccess("stats")],
      schema: {
        tags: ["Storage"],
        summary: "Estadísticas reales de almacenamiento del proyecto",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => {
      const stats = await filesService.stats(resolveRequestProjectId(request));
      return { success: true, data: stats };
    },
  );
};
