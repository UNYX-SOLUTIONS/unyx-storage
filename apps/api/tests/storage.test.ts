import { StorageProviderError } from "@unyx/shared";
import { describe, expect, it } from "vitest";
import { getStorageInfo } from "../src/modules/storage/storage-status.js";
import { testConfig } from "./helpers.js";

describe("storage status (S02)", () => {
  it("reports R2 as integrated and verified", () => {
    expect(getStorageInfo(testConfig)).toEqual({
      provider: "r2",
      integration_status: "integrated",
      verified: true,
    });
  });

  it("creates structured StorageProviderError instances", () => {
    const cause = new Error("network failure");
    const error = new StorageProviderError({
      code: "UPLOAD_FAILED",
      provider: "r2",
      message: "upload failed",
      key: "projects/demo/file.png",
      retryable: true,
      cause,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("StorageProviderError");
    expect(error.code).toBe("UPLOAD_FAILED");
    expect(error.provider).toBe("r2");
    expect(error.key).toBe("projects/demo/file.png");
    expect(error.retryable).toBe(true);
    expect(error.cause).toBe(cause);
  });
});
