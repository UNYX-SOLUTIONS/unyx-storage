export const UNYX_STORAGE_VERSION = "0.1.0";

export const SERVICE_NAMES = {
  api: "unyx-storage-api",
  web: "unyx-storage-web",
  db: "unyx-storage-db",
  s3: "unyx-storage-s3",
} as const;

export type ServiceName = (typeof SERVICE_NAMES)[keyof typeof SERVICE_NAMES];

export type DependencyStatus = "up" | "down";

export interface DependencyCheckResult {
  status: DependencyStatus;
  latency_ms: number;
  error?: string;
}

export interface StorageCheckResult extends DependencyCheckResult {
  bucket: string;
  endpoint: string;
}

export interface ReadinessChecks {
  database: DependencyCheckResult;
  storage: StorageCheckResult;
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
  uptime_seconds: number;
  timestamp: string;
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
