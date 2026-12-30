export interface User {
  id: string;
  email: string;
  name: string;
  role: "SUPER_ADMIN" | "ADMIN" | "VIEWER";
  status: "ACTIVE" | "DISABLED";
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  status: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
  storage_prefix: string;
  storage_quota_bytes: string | null;
  max_file_size_bytes: string;
  allowed_mime_types: string[];
  default_visibility: "PRIVATE" | "PUBLIC";
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface ProjectDetail {
  project: Project;
  project_role: "OWNER" | "MANAGER" | "READER";
}

export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  role: "OWNER" | "MANAGER" | "READER";
  created_at: string;
  user: User;
}

export interface FileVariant {
  id: string;
  variant_type: "ORIGINAL" | "OPTIMIZED" | "THUMBNAIL" | "PREVIEW";
  mime_type: string;
  size_bytes: string;
  sha256: string;
  width: number | null;
  height: number | null;
  quality: number | null;
  created_at: string;
}

export type FileRepresentation = "primary" | "original" | "optimized" | "thumbnail";

export interface StoredFile {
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
  retention_policy: "OPTIMIZED_ONLY" | "KEEP_ORIGINAL" | "ORIGINAL_ONLY";
  primary_representation: "ORIGINAL" | "OPTIMIZED";
  optimization_status:
    | "NOT_REQUIRED"
    | "OPTIMIZED"
    | "SKIPPED_NO_BENEFIT"
    | "FALLBACK_ORIGINAL"
    | "FAILED";
  optimization_error: string | null;
  processing_time_ms: number | null;
  compression_percent: number | null;
  category: string;
  external_module: string | null;
  external_entity_type: string | null;
  external_entity_id: string | null;
  metadata: Record<string, unknown> | null;
  status: "PENDING" | "READY" | "FAILED" | "DELETING" | "DELETED";
  visibility: "PRIVATE" | "PUBLIC";
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  variants: FileVariant[];
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  total_pages: number;
}

export interface Paginated<T> {
  items: T[];
  pagination: Pagination;
}

export interface StorageStats {
  project_id: string;
  file_count: number;
  ready_file_count: number;
  optimized_file_count: number;
  stored_bytes: string;
  original_bytes: string;
  primary_bytes: string;
  variant_bytes: string;
  net_savings_bytes: string;
  quota_bytes: string | null;
  remaining_bytes: string | null;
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

export interface ApiKey {
  id: string;
  project_id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  status: "ACTIVE" | "REVOKED";
  expires_at: string | null;
  last_used_at: string | null;
  created_by: string;
  rotated_from_id: string | null;
  created_at: string;
  revoked_at: string | null;
}

export interface ServiceInfo {
  service: string;
  version: string;
  environment: string;
  storage: {
    provider: string;
    integration_status: string;
    verified: boolean;
  };
  limits: {
    max_upload_size_mb: number;
    max_image_pixels: number;
    max_processing_concurrency: number;
    max_processing_queue: number;
    optimization_min_saving_percent: number;
    optimization_timeout_seconds: number;
    signed_url_expiration_seconds: number;
  };
  supported_formats: string[];
  optimization_profiles: Array<{
    name: string;
    max_dimension_px: number | null;
    output_format: "webp" | "original";
    quality: number | null;
    lossless: boolean;
    retention_policy: string;
    generate_thumbnail: boolean;
  }>;
}

export interface BackendStatus {
  reachable: boolean;
  health: {
    status: string;
    service: string;
    version: string;
  } | null;
  readiness: {
    status: "ready" | "not_ready";
    timestamp: string;
    checks: {
      database: { status: "up" | "down"; latency_ms: number; error?: string };
      storage: {
        provider: string;
        status: "up" | "down" | "not_verified";
        integration_status?: string;
        verified?: boolean;
        required?: boolean;
        latency_ms?: number;
        message?: string;
        error?: string;
      };
    };
  } | null;
}

export interface OptimizedPreviewMetrics {
  preview_id: string;
  expires_at: string;
  persisted: false;
  profile: {
    name: string;
    max_dimension_px: number | null;
    output_format: "webp" | "original";
    quality: number | null;
    lossless: boolean;
    generate_thumbnail: boolean;
  };
  original: {
    filename: string;
    mime_type: string;
    size_bytes: string;
    width: number;
    height: number;
    has_alpha: boolean;
  };
  optimized: {
    mime_type: string;
    size_bytes: string;
    width: number;
    height: number;
    has_alpha: boolean;
    sha256: string;
    quality: number | null;
    lossless: boolean;
    compression_percent: number | null;
    saving_bytes: string;
  };
  thumbnail: {
    mime_type: string;
    size_bytes: string;
    width: number;
    height: number;
    sha256: string;
  } | null;
  processing_time_ms: number;
  resized: { max_dimension_px: number | null };
}
