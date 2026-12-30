import { StorageProviderError } from "@unyx/shared";
import { describe, expect, it } from "vitest";
import { mapStorageError } from "../src/providers/storage/storage-error-mapper.js";

const context = {
  provider: "r2",
  operation: "upload" as const,
  key: "tests/s02/file.bin",
};

function sdkError(
  name: string,
  options: { statusCode?: number; code?: string; message?: string } = {},
) {
  return {
    name,
    code: options.code,
    message: options.message ?? "raw sdk message with sensitive-detail-123",
    $metadata:
      options.statusCode === undefined
        ? {}
        : { httpStatusCode: options.statusCode },
  };
}

describe("mapStorageError", () => {
  it("maps not-found errors", () => {
    expect(mapStorageError(sdkError("NoSuchKey"), {
      ...context,
      operation: "download",
    }).code).toBe("OBJECT_NOT_FOUND");
    expect(
      mapStorageError(sdkError("NotFound", { statusCode: 404 }), {
        ...context,
        operation: "getMetadata",
      }).code,
    ).toBe("OBJECT_NOT_FOUND");
  });

  it("maps access denied errors", () => {
    expect(
      mapStorageError(sdkError("AccessDenied", { statusCode: 403 }), context).code,
    ).toBe("ACCESS_DENIED");
    expect(
      mapStorageError(sdkError("InvalidAccessKeyId"), context).code,
    ).toBe("ACCESS_DENIED");
    expect(
      mapStorageError(sdkError("SignatureDoesNotMatch"), context).code,
    ).toBe("ACCESS_DENIED");
  });

  it("maps invalid configuration errors", () => {
    expect(mapStorageError(sdkError("NoSuchBucket"), context).code).toBe(
      "INVALID_CONFIGURATION",
    );
    expect(mapStorageError(sdkError("InvalidBucketName"), context).code).toBe(
      "INVALID_CONFIGURATION",
    );
  });

  it("maps network and timeout errors as retryable", () => {
    const network = mapStorageError(
      Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
      context,
    );
    expect(network.code).toBe("NETWORK_ERROR");
    expect(network.retryable).toBe(true);

    const timeout = mapStorageError(sdkError("TimeoutError"), context);
    expect(timeout.code).toBe("TIMEOUT");
    expect(timeout.retryable).toBe(true);

    const aborted = mapStorageError(sdkError("AbortError"), context);
    expect(aborted.code).toBe("TIMEOUT");
    expect(aborted.retryable).toBe(false);
  });

  it("maps rate limiting errors as retryable", () => {
    const throttled = mapStorageError(sdkError("SlowDown", { statusCode: 503 }), context);
    expect(throttled.code).toBe("RATE_LIMITED");
    expect(throttled.retryable).toBe(true);

    const tooMany = mapStorageError(sdkError("TooManyRequests", { statusCode: 429 }), context);
    expect(tooMany.code).toBe("RATE_LIMITED");
  });

  it("falls back to operation-specific or unknown errors", () => {
    expect(mapStorageError(sdkError("SomeError"), context).code).toBe("UPLOAD_FAILED");
    expect(
      mapStorageError(sdkError("SomeError"), {
        ...context,
        operation: "download",
      }).code,
    ).toBe("DOWNLOAD_FAILED");
    expect(
      mapStorageError(sdkError("SomeError"), {
        ...context,
        operation: "delete",
      }).code,
    ).toBe("DELETE_FAILED");
    expect(
      mapStorageError(sdkError("SomeError"), {
        ...context,
        operation: "list",
      }).code,
    ).toBe("UNKNOWN_ERROR");
  });

  it("returns safe messages without raw SDK details", () => {
    const mapped = mapStorageError(
      sdkError("SomeError", {
        message: "postgresql://user:supersecret@host/db and secret-access-key-xyz",
      }),
      context,
    );

    expect(mapped).toBeInstanceOf(StorageProviderError);
    expect(mapped.message).not.toContain("supersecret");
    expect(mapped.message).not.toContain("secret-access-key-xyz");
    expect(mapped.key).toBe(context.key);
    expect(mapped.provider).toBe("r2");
  });

  it("passes through existing StorageProviderError instances", () => {
    const original = new StorageProviderError({
      code: "RATE_LIMITED",
      provider: "r2",
      message: "limited",
    });
    expect(mapStorageError(original, context)).toBe(original);
  });
});
