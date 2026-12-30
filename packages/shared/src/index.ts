import type {
  StorageIntegrationCheck,
  StorageIntegrationStatus,
  StorageProviderName,
} from "./storage.js";
import type { OriginalRetentionPolicy } from "./optimization.js";

export const UNYX_STORAGE_VERSION = "0.1.0";

export const SERVICE_NAMES = {
  api: "unyx-storage-api",
  web: "unyx-storage-web",
  db: "unyx-storage-db",
} as const;

export type ServiceName = (typeof SERVICE_NAMES)[keyof typeof SERVICE_NAMES];

export type DependencyStatus = "up" | "down";

export interface DependencyCheckResult {
  status: DependencyStatus;
  latency_ms: number;
  error?: string;
}

export interface ReadinessChecks {
  database: DependencyCheckResult;
  storage: StorageIntegrationCheck;
}

export type ReadinessStatus = "ready" | "not_ready";

export interface ReadinessResponse {
  status: ReadinessStatus;
  service: ServiceName;
  timestamp: string;
  checks: ReadinessChecks;
}

export interface HealthResponse {
  status: "ok";
  service: ServiceName;
  version: string;
}

export interface ServiceInfoLimits {
  max_upload_size_mb: number;
  max_image_pixels: number;
  max_processing_concurrency: number;
  max_processing_queue: number;
  optimization_min_saving_percent: number;
  optimization_timeout_seconds: number;
  signed_url_expiration_seconds: number;
}

export interface ServiceInfoOptimizationProfile {
  name: string;
  max_dimension_px: number | null;
  output_format: "webp" | "original";
  quality: number | null;
  lossless: boolean;
  retention_policy: OriginalRetentionPolicy;
  generate_thumbnail: boolean;
}

export interface ServiceInfoResponse {
  service: ServiceName;
  version: string;
  environment: "development" | "test" | "production";
  storage: {
    provider: StorageProviderName;
    integration_status: StorageIntegrationStatus;
    verified: boolean;
  };
  limits: ServiceInfoLimits;
  supported_formats: string[];
  optimization_profiles: ServiceInfoOptimizationProfile[];
}

export interface ApiErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id?: string;
  };
}

export interface ApiSuccessBody<T> {
  success: true;
  data: T;
}

export * from "./storage.js";
export * from "./auth.js";
export * from "./optimization.js";
