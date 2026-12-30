import type {
  OptimizationStatus,
  OriginalRetentionPolicy,
} from "@unyx/shared";
import type { OptimizationProfileName } from "@unyx/shared";

export interface OptimizationProfileDefinition {
  name: OptimizationProfileName;
  maxDimensionPx: number | null;
  outputFormat: "webp" | "original";
  quality: number | null;
  lossless: boolean;
  policy: OriginalRetentionPolicy;
  generateThumbnail: boolean;
  thumbnailMaxDimensionPx: number | null;
  thumbnailQuality: number | null;
}

export interface ImageMetadataInfo {
  width: number;
  height: number;
  format: string;
  hasAlpha: boolean;
  orientation: number;
}

export interface OptimizedRepresentation {
  buffer: Buffer;
  mimeType: "image/webp";
  extension: "webp";
  width: number;
  height: number;
  hasAlpha: boolean;
  sizeBytes: number;
  sha256: string;
  quality: number | null;
  lossless: boolean;
}

export interface OptimizationInput {
  inputPath: string;
  category: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
}

export interface OptimizationOutcome {
  profile: OptimizationProfileDefinition;
  policy: OriginalRetentionPolicy;
  status: OptimizationStatus;
  original: ImageMetadataInfo | null;
  originalMimeType: string;
  originalExtension: string;
  originalSizeBytes: number;
  originalSha256: string;
  primary: "ORIGINAL" | "OPTIMIZED";
  originalRetained: boolean;
  primaryMimeType: string;
  primaryExtension: string;
  primarySizeBytes: number;
  primarySha256: string;
  primaryWidth: number | null;
  primaryHeight: number | null;
  optimized: OptimizedRepresentation | null;
  thumbnail: OptimizedRepresentation | null;
  physicalStoredBytes: number;
  compressionPercent: number | null;
  processingTimeMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export class OptimizationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OptimizationError";
    this.code = code;
  }
}
