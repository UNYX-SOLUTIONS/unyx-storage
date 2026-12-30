import {
  StorageProviderError,
  type StorageListOptions,
  type StorageListResult,
  type StorageProvider,
} from "@unyx/shared";
import { describe, expect, it, vi } from "vitest";
import { createCachedStorageCheck } from "../src/modules/health/readiness.service.js";

function createFakeProvider(
  list: (options?: StorageListOptions) => Promise<StorageListResult>,
): StorageProvider {
  return {
    name: "r2",
    upload: vi.fn(),
    download: vi.fn(),
    delete: vi.fn(),
    exists: vi.fn(),
    getMetadata: vi.fn(),
    list,
    createSignedUploadUrl: vi.fn(),
    createSignedDownloadUrl: vi.fn(),
  } as unknown as StorageProvider;
}

describe("cached storage readiness check", () => {
  it("uses a read-only low-cost list call and reports up when R2 responds", async () => {
    const list = vi.fn(async () => ({ objects: [], truncated: false }));
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 500,
      cacheTtlMs: 1000,
      includeDetails: true,
    });

    const result = await check();

    expect(result).toMatchObject({
      provider: "r2",
      status: "up",
      integration_status: "integrated",
      verified: true,
      required: true,
      message: "Storage connectivity check succeeded.",
    });
    expect(typeof result.latency_ms).toBe("number");
    expect(list).toHaveBeenCalledTimes(1);
    const options = list.mock.calls[0]?.[0] as StorageListOptions;
    expect(options.prefix).toBe("tests/readiness/");
    expect(options.maxKeys).toBe(1);
    expect(options.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("caches the result during the configured TTL", async () => {
    const list = vi.fn(async () => ({ objects: [], truncated: false }));
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 500,
      cacheTtlMs: 1000,
      includeDetails: true,
    });

    const first = await check();
    const second = await check();

    expect(list).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it("shares in-flight checks between concurrent readiness calls", async () => {
    let resolveList: ((value: StorageListResult) => void) | undefined;
    const list = vi.fn(
      () =>
        new Promise<StorageListResult>((resolve) => {
          resolveList = resolve;
        }),
    );
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 500,
      cacheTtlMs: 1000,
      includeDetails: true,
    });

    const first = check();
    const second = check();
    expect(list).toHaveBeenCalledTimes(1);

    resolveList?.({ objects: [], truncated: false });
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.status).toBe("up");
    expect(secondResult.status).toBe("up");
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("refreshes the cached result after the TTL expires", async () => {
    const list = vi.fn(async () => ({ objects: [], truncated: false }));
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 500,
      cacheTtlMs: 20,
      includeDetails: true,
    });

    await check();
    await check();
    expect(list).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => setTimeout(resolve, 30));
    await check();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("reports down with sanitized error details in non-production", async () => {
    const list = vi.fn(async () => {
      throw new StorageProviderError({
        code: "TIMEOUT",
        provider: "r2",
        message: "Storage provider operation timed out or was aborted. (list)",
      });
    });
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 50,
      cacheTtlMs: 1000,
      includeDetails: true,
    });

    const result = await check();

    expect(result).toMatchObject({
      provider: "r2",
      status: "down",
      integration_status: "integrated",
      verified: false,
      required: true,
      message: "Storage connectivity check failed.",
    });
    expect(result.error).toContain("Storage provider operation timed out");
    expect(result.error).not.toContain("secret");
  });

  it("omits error details in production", async () => {
    const list = vi.fn(async () => {
      throw new StorageProviderError({
        code: "ACCESS_DENIED",
        provider: "r2",
        message: "Storage access was denied. (list)",
      });
    });
    const check = createCachedStorageCheck(createFakeProvider(list), {
      timeoutMs: 50,
      cacheTtlMs: 1000,
      includeDetails: false,
    });

    const result = await check();

    expect(result.status).toBe("down");
    expect(result.error).toBeUndefined();
  });
});
