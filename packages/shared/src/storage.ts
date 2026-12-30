import type { Readable } from "node:stream";

export type StorageProviderName = string;

export interface StorageObject {
  key: string;
  size: number;
  etag?: string;
  lastModified?: Date;
  contentType?: string;
}

export interface StorageMetadata extends StorageObject {
  checksumSha256?: string;
  metadata?: Record<string, string>;
}

export interface UploadOptions {
  contentType?: string;
  contentLength?: number;
  cacheControl?: string;
  checksumSha256?: string;
  metadata?: Record<string, string>;
  abortSignal?: AbortSignal;
}

export interface ByteRange {
  start: number;
  end?: number;
}

export interface DownloadOptions {
  range?: ByteRange;
  ifMatch?: string;
  abortSignal?: AbortSignal;
}

export interface DownloadResult {
  object: StorageObject;
  body: Readable;
}

export interface StorageListOptions {
  prefix?: string;
  continuationToken?: string;
  maxKeys?: number;
  abortSignal?: AbortSignal;
}

export interface StorageListResult {
  objects: StorageObject[];
  truncated: boolean;
  nextContinuationToken?: string;
}

export interface SignedUrlOptions {
  expiresInSeconds?: number;
  contentType?: string;
}

export interface SignedUrlResult {
  url: string;
  method: "GET" | "PUT";
  expiresAt: Date;
}

export type StorageProviderErrorCode =
  | "OBJECT_NOT_FOUND"
  | "ACCESS_DENIED"
  | "INVALID_CONFIGURATION"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "UPLOAD_FAILED"
  | "DOWNLOAD_FAILED"
  | "DELETE_FAILED"
  | "UNKNOWN_ERROR";

export interface StorageProviderErrorOptions {
  code: StorageProviderErrorCode;
  provider: string;
  message: string;
  key?: string;
  retryable?: boolean;
  cause?: unknown;
}

export class StorageProviderError extends Error {
  readonly code: StorageProviderErrorCode;
  readonly provider: string;
  readonly key?: string;
  readonly retryable: boolean;

  constructor(options: StorageProviderErrorOptions) {
    super(
      options.message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "StorageProviderError";
    this.code = options.code;
    this.provider = options.provider;
    this.key = options.key;
    this.retryable = options.retryable ?? false;
  }
}

export type StorageIntegrationStatus = "pending_integration" | "integrated";

export type StorageCheckStatus = "not_verified" | "up" | "down";

export interface StorageIntegrationCheck {
  provider: StorageProviderName;
  status: StorageCheckStatus;
  integration_status: StorageIntegrationStatus;
  verified: boolean;
  required: boolean;
  message: string;
  latency_ms?: number;
  error?: string;
}
