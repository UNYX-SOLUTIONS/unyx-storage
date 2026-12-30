export const SUPPORTED_FILE_TYPES = {
  "image/jpeg": { extension: "jpg", allowedExtensions: ["jpg", "jpeg"] },
  "image/png": { extension: "png", allowedExtensions: ["png"] },
  "image/webp": { extension: "webp", allowedExtensions: ["webp"] },
  "application/pdf": { extension: "pdf", allowedExtensions: ["pdf"] },
} as const;

export type SupportedFileMimeType = keyof typeof SUPPORTED_FILE_TYPES;

export const RECOMMENDED_CATEGORIES = [
  "product_image",
  "payment_receipt",
  "delivery_photo",
  "delivery_signature",
  "warehouse_evidence",
  "damage_evidence",
  "invoice",
  "credit_document",
  "technical_sheet",
  "catalog",
  "general_document",
] as const;

export const CATEGORY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
export const EXTERNAL_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
export const MAX_METADATA_BYTES = 16 * 1024;
export const MAX_FILENAME_LENGTH = 255;
