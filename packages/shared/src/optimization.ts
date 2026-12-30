export const ORIGINAL_RETENTION_POLICIES = [
  "OPTIMIZED_ONLY",
  "KEEP_ORIGINAL",
  "ORIGINAL_ONLY",
] as const;

export type OriginalRetentionPolicy =
  (typeof ORIGINAL_RETENTION_POLICIES)[number];

export const OPTIMIZATION_STATUSES = [
  "NOT_REQUIRED",
  "OPTIMIZED",
  "SKIPPED_NO_BENEFIT",
  "FALLBACK_ORIGINAL",
  "FAILED",
] as const;

export type OptimizationStatus = (typeof OPTIMIZATION_STATUSES)[number];

export interface OptimizationProfileContract {
  maxDimensionPx: number | null;
  outputFormat: "webp" | "original";
  quality: number | null;
  lossless: boolean;
  policy: OriginalRetentionPolicy;
  generateThumbnail: boolean;
  thumbnailMaxDimensionPx: number | null;
  thumbnailQuality: number | null;
}

const ORIGINAL_ONLY: OptimizationProfileContract = {
  maxDimensionPx: null,
  outputFormat: "original",
  quality: null,
  lossless: true,
  policy: "ORIGINAL_ONLY",
  generateThumbnail: false,
  thumbnailMaxDimensionPx: null,
  thumbnailQuality: null,
};

export const OPTIMIZATION_PROFILES = {
  product_image: {
    maxDimensionPx: 1920,
    outputFormat: "webp",
    quality: 85,
    lossless: false,
    policy: "OPTIMIZED_ONLY",
    generateThumbnail: true,
    thumbnailMaxDimensionPx: 400,
    thumbnailQuality: 80,
  },
  warehouse_evidence: {
    maxDimensionPx: 1600,
    outputFormat: "webp",
    quality: 85,
    lossless: false,
    policy: "OPTIMIZED_ONLY",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  damage_evidence: {
    maxDimensionPx: 2400,
    outputFormat: "webp",
    quality: 90,
    lossless: false,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  delivery_photo: {
    maxDimensionPx: 1920,
    outputFormat: "webp",
    quality: 90,
    lossless: false,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  payment_receipt: {
    maxDimensionPx: 2400,
    outputFormat: "webp",
    quality: 95,
    lossless: false,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  delivery_signature: {
    maxDimensionPx: null,
    outputFormat: "webp",
    quality: null,
    lossless: true,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  thumbnail: {
    maxDimensionPx: 400,
    outputFormat: "webp",
    quality: 80,
    lossless: false,
    policy: "OPTIMIZED_ONLY",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  general_document: { ...ORIGINAL_ONLY },
  invoice: { ...ORIGINAL_ONLY },
  credit_document: { ...ORIGINAL_ONLY },
  technical_sheet: {
    maxDimensionPx: 2400,
    outputFormat: "webp",
    quality: 90,
    lossless: false,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  catalog: {
    maxDimensionPx: 1920,
    outputFormat: "webp",
    quality: 85,
    lossless: false,
    policy: "KEEP_ORIGINAL",
    generateThumbnail: false,
    thumbnailMaxDimensionPx: null,
    thumbnailQuality: null,
  },
  original: { ...ORIGINAL_ONLY },
} as const satisfies Record<string, OptimizationProfileContract>;

export type OptimizationProfileName = keyof typeof OPTIMIZATION_PROFILES;

export const CATEGORIES_RECOMMENDED_FOR_ORIGINAL_RETENTION = [
  "payment_receipt",
  "delivery_photo",
  "delivery_signature",
  "warehouse_evidence",
  "damage_evidence",
  "invoice",
  "credit_document",
] as const;

/** Contrato de métricas reales de optimización (S05). */
export interface OptimizationSummaryContract {
  profile: OptimizationProfileName;
  originalWidth: number | null;
  originalHeight: number | null;
  optimizedWidth: number | null;
  optimizedHeight: number | null;
  originalSizeBytes: string;
  optimizedSizeBytes: string | null;
  compressionPercent: number | null;
  outputFormat: string;
  originalRetentionPolicy: OriginalRetentionPolicy;
  optimizationStatus: OptimizationStatus;
  processingTimeMs: number | null;
}
