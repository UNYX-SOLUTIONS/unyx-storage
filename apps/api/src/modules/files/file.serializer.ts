import type {
  FileVariant,
  FileVariantType,
  OptimizationStatus,
  PrimaryRepresentationType,
  RetentionPolicy,
  StorageVisibility,
  StoredFile,
  StoredFileStatus,
} from "@prisma/client";
import { calculateCompressionPercent } from "../optimization/optimization-metrics.js";

export interface FileVariantResponse {
  id: string;
  variant_type: FileVariantType;
  mime_type: string;
  size_bytes: string;
  sha256: string;
  width: number | null;
  height: number | null;
  quality: number | null;
  created_at: Date;
}

export interface StoredFileResponse {
  id: string;
  original_filename: string;
  original_mime_type: string;
  original_extension: string;
  mime_type: string;
  extension: string;
  original_size_bytes: string;
  stored_size_bytes: string;
  stored_physical_bytes: string;
  original_sha256: string;
  stored_sha256: string | null;
  original_width: number | null;
  original_height: number | null;
  stored_width: number | null;
  stored_height: number | null;
  original_retained: boolean;
  optimization_profile: string;
  retention_policy: RetentionPolicy;
  primary_representation: PrimaryRepresentationType;
  optimization_status: OptimizationStatus;
  optimization_error: string | null;
  processing_time_ms: number | null;
  compression_percent: number | null;
  category: string;
  external_module: string | null;
  external_entity_type: string | null;
  external_entity_id: string | null;
  metadata: unknown;
  status: StoredFileStatus;
  visibility: StorageVisibility;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  variants: FileVariantResponse[];
}

export function toFileVariantResponse(variant: FileVariant): FileVariantResponse {
  return {
    id: variant.id,
    variant_type: variant.variantType,
    mime_type: variant.mimeType,
    size_bytes: variant.sizeBytes.toString(),
    sha256: variant.sha256,
    width: variant.width,
    height: variant.height,
    quality: variant.quality,
    created_at: variant.createdAt,
  };
}

/**
 * Respuesta pública de un archivo. No expone bucket, Object Key ni proveedor
 * físico: el ERP debe conservar y usar el id estable.
 */
export function toStoredFileResponse(
  file: StoredFile,
  variants: FileVariant[] = [],
): StoredFileResponse {
  return {
    id: file.id,
    original_filename: file.originalFilename,
    original_mime_type: file.originalMimeType,
    original_extension: file.originalExtension,
    mime_type: file.mimeType,
    extension: file.extension,
    original_size_bytes: file.originalSizeBytes.toString(),
    stored_size_bytes: file.storedSizeBytes.toString(),
    stored_physical_bytes: file.storedPhysicalBytes.toString(),
    original_sha256: file.originalSha256,
    stored_sha256: file.storedSha256,
    original_width: file.originalWidth,
    original_height: file.originalHeight,
    stored_width: file.storedWidth,
    stored_height: file.storedHeight,
    original_retained: file.originalRetained,
    optimization_profile: file.optimizationProfile,
    retention_policy: file.retentionPolicy,
    primary_representation: file.primaryRepresentation,
    optimization_status: file.optimizationStatus,
    optimization_error: file.optimizationError,
    processing_time_ms: file.processingTimeMs,
    compression_percent:
      file.primaryRepresentation === "OPTIMIZED"
        ? calculateCompressionPercent(
            Number(file.originalSizeBytes),
            Number(file.storedSizeBytes),
          )
        : null,
    category: file.category,
    external_module: file.externalModule,
    external_entity_type: file.externalEntityType,
    external_entity_id: file.externalEntityId,
    metadata: file.metadata,
    status: file.status,
    visibility: file.visibility,
    created_at: file.createdAt,
    updated_at: file.updatedAt,
    deleted_at: file.deletedAt,
    variants: variants.map(toFileVariantResponse),
  };
}
