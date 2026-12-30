import {
  StorageProviderError,
  type StorageProviderErrorCode,
} from "@unyx/shared";

export type StorageOperation =
  | "upload"
  | "download"
  | "delete"
  | "exists"
  | "getMetadata"
  | "list"
  | "createSignedDownloadUrl"
  | "createSignedUploadUrl";

export interface StorageErrorContext {
  provider: string;
  operation: StorageOperation;
  key?: string;
}

interface ErrorDetails {
  name?: string;
  code?: string;
  statusCode?: number;
  message?: string;
}

const NOT_FOUND_NAMES = new Set(["NoSuchKey", "NotFound", "NoSuchObject"]);
const BUCKET_CONFIG_NAMES = new Set([
  "NoSuchBucket",
  "InvalidBucketName",
  "InvalidArgument",
]);
const ACCESS_DENIED_NAMES = new Set([
  "AccessDenied",
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "AllAccessDisabled",
  "AccountProblem",
  "Forbidden",
  "Unauthorized",
]);
const TIMEOUT_NAMES = new Set([
  "TimeoutError",
  "RequestTimeout",
  "RequestTimeoutException",
  "AbortError",
  "Timeout",
]);
const RATE_LIMIT_NAMES = new Set([
  "SlowDown",
  "Throttling",
  "ThrottlingException",
  "RequestLimitExceeded",
  "TooManyRequests",
  "ProvisionedThroughputExceededException",
]);
const NETWORK_NAMES = new Set([
  "NetworkingError",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractErrorDetails(error: unknown): ErrorDetails {
  const record = asRecord(error);
  if (!record) {
    return { message: typeof error === "string" ? error : undefined };
  }

  const metadata = asRecord(record.$metadata);
  const statusCode =
    typeof metadata?.httpStatusCode === "number"
      ? metadata.httpStatusCode
      : typeof record.statusCode === "number"
        ? record.statusCode
        : undefined;

  return {
    name: typeof record.name === "string" ? record.name : undefined,
    code: typeof record.code === "string" ? record.code : undefined,
    statusCode,
    message: typeof record.message === "string" ? record.message : undefined,
  };
}

const SAFE_MESSAGES: Record<StorageProviderErrorCode, string> = {
  OBJECT_NOT_FOUND: "Storage object was not found.",
  ACCESS_DENIED: "Storage access was denied.",
  INVALID_CONFIGURATION: "Storage provider configuration is invalid.",
  NETWORK_ERROR: "Storage provider network request failed.",
  TIMEOUT: "Storage provider operation timed out or was aborted.",
  RATE_LIMITED: "Storage provider rate limit exceeded.",
  UPLOAD_FAILED: "Storage upload failed.",
  DOWNLOAD_FAILED: "Storage download failed.",
  DELETE_FAILED: "Storage delete failed.",
  UNKNOWN_ERROR: "Storage provider operation failed.",
};

function fallbackCodeForOperation(operation: StorageOperation): StorageProviderErrorCode {
  switch (operation) {
    case "upload":
      return "UPLOAD_FAILED";
    case "download":
      return "DOWNLOAD_FAILED";
    case "delete":
      return "DELETE_FAILED";
    default:
      return "UNKNOWN_ERROR";
  }
}

function classifyError(
  details: ErrorDetails,
  operation: StorageOperation,
): { code: StorageProviderErrorCode; retryable: boolean } {
  const name = details.name ?? "";
  const code = details.code ?? "";
  const statusCode = details.statusCode;

  if (
    NOT_FOUND_NAMES.has(name) ||
    NOT_FOUND_NAMES.has(code) ||
    statusCode === 404
  ) {
    return { code: "OBJECT_NOT_FOUND", retryable: false };
  }

  if (BUCKET_CONFIG_NAMES.has(name) || BUCKET_CONFIG_NAMES.has(code)) {
    return { code: "INVALID_CONFIGURATION", retryable: false };
  }

  if (
    ACCESS_DENIED_NAMES.has(name) ||
    ACCESS_DENIED_NAMES.has(code) ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return { code: "ACCESS_DENIED", retryable: false };
  }

  if (TIMEOUT_NAMES.has(name) || TIMEOUT_NAMES.has(code) || code === "ETIMEDOUT") {
    return {
      code: "TIMEOUT",
      retryable: name !== "AbortError" && code !== "AbortError",
    };
  }

  if (
    RATE_LIMIT_NAMES.has(name) ||
    RATE_LIMIT_NAMES.has(code) ||
    statusCode === 429 ||
    statusCode === 503
  ) {
    return { code: "RATE_LIMITED", retryable: true };
  }

  if (NETWORK_NAMES.has(name) || NETWORK_NAMES.has(code)) {
    return { code: "NETWORK_ERROR", retryable: true };
  }

  return {
    code: fallbackCodeForOperation(operation),
    retryable: typeof statusCode === "number" && statusCode >= 500,
  };
}

export function mapStorageError(
  error: unknown,
  context: StorageErrorContext,
): StorageProviderError {
  if (error instanceof StorageProviderError) {
    return error;
  }

  const details = extractErrorDetails(error);
  const classification = classifyError(details, context.operation);
  const message = `${SAFE_MESSAGES[classification.code]} (${context.operation})`;

  return new StorageProviderError({
    code: classification.code,
    provider: context.provider,
    message,
    ...(context.key ? { key: context.key } : {}),
    retryable: classification.retryable,
    cause: error,
  });
}
