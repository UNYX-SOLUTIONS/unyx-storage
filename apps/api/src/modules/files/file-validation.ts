import { open } from "node:fs/promises";
import { fileTypeFromFile } from "file-type";
import { AppError } from "../../utils/app-error.js";
import {
  CATEGORY_PATTERN,
  EXTERNAL_REFERENCE_PATTERN,
  IDEMPOTENCY_KEY_PATTERN,
  MAX_FILENAME_LENGTH,
  MAX_METADATA_BYTES,
  SUPPORTED_FILE_TYPES,
  type SupportedFileMimeType,
} from "./file.constants.js";

export interface DetectedFileType {
  mimeType: SupportedFileMimeType;
  canonicalExtension: string;
  allowedExtensions: readonly string[];
}

function normalizeDeclaredMime(value: string | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return normalized.length > 0 ? normalized : null;
}

async function looksLikePdf(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(5);
    const { bytesRead } = await handle.read(buffer, 0, 5, 0);
    return bytesRead === 5 && buffer.toString("ascii") === "%PDF-";
  } finally {
    await handle.close();
  }
}

export async function detectFileType(filePath: string): Promise<DetectedFileType> {
  let detected: { mime?: string; ext?: string } | undefined;
  try {
    detected = await fileTypeFromFile(filePath);
  } catch {
    detected = undefined;
  }

  let mime = detected?.mime?.toLowerCase();
  if (!mime && (await looksLikePdf(filePath))) {
    mime = "application/pdf";
  }

  if (!mime) {
    throw new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "File content type could not be detected or is not supported.",
    );
  }

  if (mime === "image/heic" || mime === "image/heif") {
    throw new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "HEIC/HEIF is not enabled in this phase.",
    );
  }

  if (!(mime in SUPPORTED_FILE_TYPES)) {
    throw new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Only JPEG, PNG, WebP and PDF files are accepted.",
    );
  }

  const mimeType = mime as SupportedFileMimeType;
  const config = SUPPORTED_FILE_TYPES[mimeType];
  return {
    mimeType,
    canonicalExtension: config.extension,
    allowedExtensions: config.allowedExtensions,
  };
}

export function validateDeclaredMime(
  declaredMime: string | undefined,
  detectedMime: SupportedFileMimeType,
): void {
  const normalized = normalizeDeclaredMime(declaredMime);
  if (!normalized) {
    throw new AppError(
      400,
      "MIME_TYPE_REQUIRED",
      "A declared MIME type is required for the uploaded file.",
    );
  }
  if (normalized !== detectedMime) {
    throw new AppError(
      415,
      "MIME_MISMATCH",
      "Declared MIME type does not match the detected file content.",
    );
  }
}

export function sanitizeOriginalFilename(rawFilename: string | undefined): string {
  if (typeof rawFilename !== "string") {
    throw new AppError(400, "INVALID_FILENAME", "A file name is required.");
  }

  const baseName = rawFilename.split(/[\\/]/).pop() ?? "";
  const sanitized = baseName
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, MAX_FILENAME_LENGTH);

  if (sanitized.length === 0 || sanitized === "." || sanitized === "..") {
    throw new AppError(400, "INVALID_FILENAME", "Invalid file name.");
  }

  return sanitized;
}

export function validateFilenameExtension(
  filename: string,
  detected: DetectedFileType,
): void {
  const lastDot = filename.lastIndexOf(".");
  const extension =
    lastDot >= 0 ? filename.slice(lastDot + 1).toLowerCase() : "";
  if (!extension || !detected.allowedExtensions.includes(extension)) {
    throw new AppError(
      400,
      "INVALID_FILE_EXTENSION",
      "File extension does not match the detected file content.",
    );
  }
}

export function validateProjectMimeType(
  allowedMimeTypes: string[],
  detectedMime: SupportedFileMimeType,
): void {
  if (!allowedMimeTypes.includes(detectedMime)) {
    throw new AppError(
      415,
      "MIME_TYPE_NOT_ALLOWED",
      "This MIME type is not allowed for the project.",
    );
  }
}

export function validateCategory(rawCategory: string | undefined): string {
  const category = (rawCategory ?? "general_document").trim().toLowerCase();
  if (!CATEGORY_PATTERN.test(category)) {
    throw new AppError(
      400,
      "INVALID_CATEGORY",
      "Category must match ^[a-z][a-z0-9_]{1,63}$.",
    );
  }
  return category;
}

export function normalizeExternalReference(
  value: string | undefined,
  fieldName: string,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (!EXTERNAL_REFERENCE_PATTERN.test(trimmed)) {
    throw new AppError(
      400,
      "INVALID_EXTERNAL_REFERENCE",
      `${fieldName} has an invalid format.`,
    );
  }
  return trimmed;
}

export function parseMetadataObject(
  rawMetadata: unknown,
): Record<string, unknown> | undefined {
  if (rawMetadata === undefined || rawMetadata === null || rawMetadata === "") {
    return undefined;
  }

  let value: unknown = rawMetadata;
  if (typeof rawMetadata === "string") {
    try {
      value = JSON.parse(rawMetadata);
    } catch {
      throw new AppError(
        400,
        "INVALID_METADATA",
        "metadata must be a valid JSON object.",
      );
    }
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppError(
      400,
      "INVALID_METADATA",
      "metadata must be a JSON object.",
    );
  }

  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, "utf8") > MAX_METADATA_BYTES) {
    throw new AppError(
      400,
      "METADATA_TOO_LARGE",
      "metadata exceeds the maximum allowed size.",
    );
  }

  return value as Record<string, unknown>;
}

export function validateIdempotencyKey(
  rawKey: string | undefined,
): string | undefined {
  if (rawKey === undefined) {
    return undefined;
  }
  const key = rawKey.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new AppError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency-Key must be 8-128 characters using letters, digits, '.', '_', ':' or '-'.",
    );
  }
  return key;
}
