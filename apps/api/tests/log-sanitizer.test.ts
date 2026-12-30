import { describe, expect, it } from "vitest";
import {
  sanitizeLogString,
  sanitizeUrlForLogging,
} from "../src/utils/log-sanitizer.js";

describe("log sanitizer", () => {
  it("redacts sensitive query parameters from relative URLs", () => {
    const sanitized = decodeURIComponent(
      sanitizeUrlForLogging(
        "/api/v1/files/abc?X-Amz-Signature=signature123&X-Amz-Credential=credential123&token=token123&page=2",
      ),
    );

    expect(sanitized).toContain("[REDACTED]");
    expect(sanitized).toContain("page=2");
    expect(sanitized).not.toContain("signature123");
    expect(sanitized).not.toContain("credential123");
    expect(sanitized).not.toContain("token123");
  });

  it("redacts signed URL parameters while keeping the endpoint path", () => {
    const sanitized = decodeURIComponent(
      sanitizeUrlForLogging(
        "https://account.r2.cloudflarestorage.com/unyx-storage-dev/file.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef&X-Amz-Credential=abc%2F123&X-Amz-Expires=300",
      ),
    );

    expect(sanitized).toContain(
      "https://account.r2.cloudflarestorage.com/unyx-storage-dev/file.png",
    );
    expect(sanitized).not.toContain("deadbeef");
    expect(sanitized).not.toContain("abc/123");
    expect(sanitized).toContain("X-Amz-Expires=300");
  });

  it("redacts PostgreSQL connection strings", () => {
    const sanitized = sanitizeLogString(
      "failed to connect to postgresql://unyx_storage:supersecret@localhost:5433/unyx_storage?schema=public",
    );

    expect(sanitized).toContain("postgresql://[REDACTED]");
    expect(sanitized).not.toContain("supersecret");
    expect(sanitized).not.toContain("unyx_storage:supersecret");
  });

  it("redacts bearer tokens and key/value secrets", () => {
    const sanitized = sanitizeLogString(
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature password=hunter2 secret_access_key=abcd1234",
    );

    expect(sanitized).toContain("Bearer [REDACTED]");
    expect(sanitized).toContain("password=[REDACTED]");
    expect(sanitized).toContain("secret_access_key=[REDACTED]");
    expect(sanitized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(sanitized).not.toContain("hunter2");
    expect(sanitized).not.toContain("abcd1234");
  });
});
