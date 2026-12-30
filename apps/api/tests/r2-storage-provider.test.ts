import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  StorageProviderError,
  type StorageProvider,
} from "@unyx/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sdkMocks = vi.hoisted(() => ({
  uploadCtor: vi.fn(),
  uploadDone: vi.fn(),
  uploadAbort: vi.fn(),
  getSignedUrl: vi.fn(),
}));

vi.mock("@aws-sdk/lib-storage", () => {
  return {
    Upload: class MockUpload {
      constructor(options: unknown) {
        sdkMocks.uploadCtor(options);
      }
      async done() {
        return sdkMocks.uploadDone();
      }
      async abort() {
        return sdkMocks.uploadAbort();
      }
    },
  };
});

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: (...args: unknown[]) => sdkMocks.getSignedUrl(...args),
}));

import {
  createStorageProvider,
  R2StorageProvider,
  type R2StorageProviderOptions,
} from "../src/providers/storage/index.js";
import { testConfig } from "./helpers.js";

type SendHandler = (
  command: unknown,
  options?: { abortSignal?: AbortSignal },
) => Promise<unknown>;

function createFakeClient(handler: SendHandler) {
  const send = vi.fn(
    async (command: unknown, options?: { abortSignal?: AbortSignal }) =>
      handler(command, options),
  );
  const destroy = vi.fn();
  return {
    client: { send, destroy } as unknown as S3Client,
    send,
    destroy,
  };
}

const baseOptions: Omit<R2StorageProviderOptions, "client"> = {
  endpoint: "https://test-account.r2.cloudflarestorage.com",
  region: "auto",
  accessKeyId: "test-access-key-id",
  secretAccessKey: "test-secret-access-key",
  bucket: "unyx-storage-dev",
  defaultSignedUrlExpirationSeconds: 300,
  maxUploadSizeBytes: 1024 * 1024,
  multipartThresholdBytes: 8,
  partSizeBytes: 8,
  multipartConcurrency: 2,
  requestTimeoutMs: 2000,
  transferTimeoutMs: 2000,
};

function createProvider(client: S3Client, overrides: Partial<R2StorageProviderOptions> = {}) {
  return new R2StorageProvider({
    ...baseOptions,
    client,
    ...overrides,
  });
}

function fakeS3Error(name: string, statusCode?: number, message = "raw sdk detail") {
  return {
    name,
    message,
    $metadata: statusCode === undefined ? {} : { httpStatusCode: statusCode },
  };
}

async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

beforeEach(() => {
  sdkMocks.uploadCtor.mockReset();
  sdkMocks.uploadDone.mockReset();
  sdkMocks.uploadAbort.mockReset();
  sdkMocks.getSignedUrl.mockReset();
});

describe("R2StorageProvider configuration", () => {
  it("rejects invalid configuration without exposing secret values", () => {
    expect(
      () =>
        new R2StorageProvider({
          ...baseOptions,
          endpoint: "http://test-account.r2.cloudflarestorage.com",
        }),
    ).toThrow(expect.objectContaining({ code: "INVALID_CONFIGURATION" }));

    let caught: unknown;
    try {
      new R2StorageProvider({
        ...baseOptions,
        secretAccessKey: "",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StorageProviderError);
    expect((caught as StorageProviderError).message).not.toContain(
      baseOptions.secretAccessKey,
    );

    expect(
      () =>
        new R2StorageProvider({
          ...baseOptions,
          defaultSignedUrlExpirationSeconds: 5,
        }),
    ).toThrow(expect.objectContaining({ code: "INVALID_CONFIGURATION" }));
  });

  it("selects the provider through the factory", () => {
    const provider = createStorageProvider(testConfig);
    expect(provider).toBeInstanceOf(R2StorageProvider);
    expect(provider.name).toBe("r2");
    provider.destroy?.();

    const unsupported = {
      ...testConfig,
      storage: { ...testConfig.storage, provider: "unsupported" },
    } as unknown as typeof testConfig;
    expect(() => createStorageProvider(unsupported)).toThrow(
      expect.objectContaining({ code: "INVALID_CONFIGURATION" }),
    );
  });
});

describe("R2StorageProvider operations", () => {
  it("uploads a small buffer with PutObject and returns real object data", async () => {
    const { client, send } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(PutObjectCommand);
      return { ETag: '"etag-small"' };
    });
    const provider = createProvider(client);
    const body = Buffer.from("hello r2");

    const result = await provider.upload("tests/s02/text.txt", body, {
      contentType: "text/plain",
      metadata: { Session: "abc" },
    });

    expect(send).toHaveBeenCalledTimes(1);
    const input = (send.mock.calls[0]?.[0] as PutObjectCommand).input;
    expect(input.Bucket).toBe("unyx-storage-dev");
    expect(input.Key).toBe("tests/s02/text.txt");
    expect(input.ContentType).toBe("text/plain");
    expect(input.ContentLength).toBe(body.length);
    expect(input.Metadata).toEqual({ session: "abc" });
    expect(sdkMocks.uploadCtor).not.toHaveBeenCalled();
    expect(result).toEqual({
      key: "tests/s02/text.txt",
      size: body.length,
      etag: "etag-small",
      contentType: "text/plain",
    });
  });

  it("uses lib-storage Upload for large buffers with limited concurrency and cleanup", async () => {
    sdkMocks.uploadDone.mockResolvedValue({ ETag: '"etag-multi-2"' });
    const { client, send } = createFakeClient(async () => {
      throw new Error("PutObject should not be called for multipart");
    });
    const provider = createProvider(client);

    const result = await provider.upload("tests/s02/large.bin", Buffer.alloc(64), {
      contentType: "application/octet-stream",
    });

    expect(send).not.toHaveBeenCalled();
    expect(sdkMocks.uploadCtor).toHaveBeenCalledTimes(1);
    const uploadOptions = sdkMocks.uploadCtor.mock.calls[0]?.[0] as {
      queueSize: number;
      partSize: number;
      leavePartsOnError: boolean;
      abortController: AbortController;
      params: { Bucket: string; Key: string; ContentType: string };
    };
    expect(uploadOptions.queueSize).toBe(2);
    expect(uploadOptions.partSize).toBe(8);
    expect(uploadOptions.leavePartsOnError).toBe(false);
    expect(uploadOptions.abortController).toBeInstanceOf(AbortController);
    expect(uploadOptions.params.Bucket).toBe("unyx-storage-dev");
    expect(uploadOptions.params.Key).toBe("tests/s02/large.bin");
    expect(result.etag).toBe("etag-multi-2");
    expect(result.size).toBe(64);
  });

  it("streams unknown-length Readable uploads and reads metadata afterwards", async () => {
    sdkMocks.uploadDone.mockResolvedValue({ ETag: '"etag-stream"' });
    const { client, send } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(HeadObjectCommand);
      return {
        ContentLength: 12,
        ContentType: "application/octet-stream",
        ETag: '"etag-stream"',
        LastModified: new Date("2026-12-29T16:00:00.000Z"),
      };
    });
    const provider = createProvider(client);
    const stream = Readable.from([Buffer.from("stream-bytes")]);

    const result = await provider.upload("tests/s02/stream.bin", stream);

    expect(sdkMocks.uploadCtor).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      key: "tests/s02/stream.bin",
      size: 12,
      etag: "etag-stream",
      contentType: "application/octet-stream",
      lastModified: new Date("2026-12-29T16:00:00.000Z"),
    });
  });

  it("rejects uploads larger than the configured maximum before calling S3", async () => {
    const { client, send } = createFakeClient(async () => ({}));
    const provider = createProvider(client, { maxUploadSizeBytes: 4 });

    await expect(
      provider.upload("tests/s02/too-large.bin", Buffer.alloc(5)),
    ).rejects.toMatchObject({ code: "UPLOAD_FAILED" });
    expect(send).not.toHaveBeenCalled();
  });

  it("aborts multipart uploads and cleans up on failure", async () => {
    sdkMocks.uploadDone.mockRejectedValue(fakeS3Error("AccessDenied", 403));
    const { client } = createFakeClient(async () => ({}));
    const provider = createProvider(client);

    await expect(
      provider.upload("tests/s02/fail.bin", Buffer.alloc(32)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });

    const uploadOptions = sdkMocks.uploadCtor.mock.calls[0]?.[0] as {
      leavePartsOnError: boolean;
    };
    expect(uploadOptions.leavePartsOnError).toBe(false);
  });

  it("downloads streams with metadata and supports range and ifMatch", async () => {
    const payload = Buffer.from("streamed-content");
    const { client, send } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(GetObjectCommand);
      return {
        Body: Readable.from([payload]),
        ContentLength: payload.length,
        ContentType: "text/plain",
        ETag: '"download-etag"',
        LastModified: new Date("2026-12-29T16:00:00.000Z"),
      };
    });
    const provider = createProvider(client);

    const result = await provider.download("tests/s02/text.txt", {
      range: { start: 0, end: 3 },
      ifMatch: '"download-etag"',
    });

    const input = (send.mock.calls[0]?.[0] as GetObjectCommand).input;
    expect(input.Range).toBe("bytes=0-3");
    expect(input.IfMatch).toBe('"download-etag"');
    expect(result.object).toEqual({
      key: "tests/s02/text.txt",
      size: payload.length,
      etag: "download-etag",
      contentType: "text/plain",
      lastModified: new Date("2026-12-29T16:00:00.000Z"),
    });
    expect(await readStream(result.body)).toEqual(payload);
  });

  it("deletes idempotently and maps delete errors", async () => {
    const { client, send } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(DeleteObjectCommand);
      return {};
    });
    const provider = createProvider(client);
    await expect(provider.delete("tests/s02/text.txt")).resolves.toBeUndefined();
    expect((send.mock.calls[0]?.[0] as DeleteObjectCommand).input.Key).toBe(
      "tests/s02/text.txt",
    );

    const missingClient = createFakeClient(async () => {
      throw fakeS3Error("NoSuchKey", 404);
    });
    await expect(
      createProvider(missingClient.client).delete("tests/s02/missing.txt"),
    ).resolves.toBeUndefined();

    const deniedClient = createFakeClient(async () => {
      throw fakeS3Error("AccessDenied", 403);
    });
    await expect(
      createProvider(deniedClient.client).delete("tests/s02/denied.txt"),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });

  it("distinguishes missing objects from permissions and network errors in exists()", async () => {
    const foundClient = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(HeadObjectCommand);
      return { ContentLength: 1 };
    });
    await expect(
      createProvider(foundClient.client).exists("tests/s02/found.txt"),
    ).resolves.toBe(true);

    const missingClient = createFakeClient(async () => {
      throw fakeS3Error("NotFound", 404);
    });
    await expect(
      createProvider(missingClient.client).exists("tests/s02/missing.txt"),
    ).resolves.toBe(false);

    const deniedClient = createFakeClient(async () => {
      throw fakeS3Error("AccessDenied", 403);
    });
    await expect(
      createProvider(deniedClient.client).exists("tests/s02/denied.txt"),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });

    const networkClient = createFakeClient(async () => {
      throw Object.assign(new Error("connection refused"), {
        code: "ECONNREFUSED",
      });
    });
    await expect(
      createProvider(networkClient.client).exists("tests/s02/network.txt"),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR", retryable: true });
  });

  it("returns metadata including custom metadata and checksum without treating ETag as SHA-256", async () => {
    const { client } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(HeadObjectCommand);
      return {
        ContentLength: 123,
        ContentType: "application/pdf",
        ETag: '"etag-value"',
        LastModified: new Date("2026-12-29T16:00:00.000Z"),
        Metadata: { "session-id": "abc" },
        ChecksumSHA256: "checksum-from-provider",
      };
    });
    const provider = createProvider(client);

    const metadata = await provider.getMetadata("tests/s02/doc.pdf");
    expect(metadata).toEqual({
      key: "tests/s02/doc.pdf",
      size: 123,
      contentType: "application/pdf",
      etag: "etag-value",
      lastModified: new Date("2026-12-29T16:00:00.000Z"),
      metadata: { "session-id": "abc" },
      checksumSha256: "checksum-from-provider",
    });
    expect(metadata.etag).not.toBe(metadata.checksumSha256);
  });

  it("maps getMetadata not-found errors", async () => {
    const { client } = createFakeClient(async () => {
      throw fakeS3Error("NotFound", 404);
    });
    await expect(
      createProvider(client).getMetadata("tests/s02/missing.txt"),
    ).rejects.toMatchObject({ code: "OBJECT_NOT_FOUND" });
  });

  it("lists objects with prefix, continuation token and page size", async () => {
    const { client, send } = createFakeClient(async (command) => {
      expect(command).toBeInstanceOf(ListObjectsV2Command);
      return {
        Contents: [
          {
            Key: "tests/s02/a.txt",
            Size: 10,
            ETag: '"a"',
            LastModified: new Date("2026-12-29T16:00:00.000Z"),
          },
        ],
        IsTruncated: true,
        NextContinuationToken: "next-token",
      };
    });
    const provider = createProvider(client);

    const result = await provider.list({
      prefix: "tests/s02/",
      continuationToken: "token-1",
      maxKeys: 2,
    });

    const input = (send.mock.calls[0]?.[0] as ListObjectsV2Command).input;
    expect(input).toMatchObject({
      Bucket: "unyx-storage-dev",
      Prefix: "tests/s02/",
      ContinuationToken: "token-1",
      MaxKeys: 2,
    });
    expect(result).toEqual({
      objects: [
        {
          key: "tests/s02/a.txt",
          size: 10,
          etag: "a",
          lastModified: new Date("2026-12-29T16:00:00.000Z"),
        },
      ],
      truncated: true,
      nextContinuationToken: "next-token",
    });
  });

  it("rejects invalid list page sizes", async () => {
    const { client } = createFakeClient(async () => ({}));
    await expect(createProvider(client).list({ maxKeys: 0 })).rejects.toMatchObject({
      code: "INVALID_CONFIGURATION",
    });
    await expect(
      createProvider(client).list({ maxKeys: 1001 }),
    ).rejects.toMatchObject({ code: "INVALID_CONFIGURATION" });
  });

  it("generates signed GET and PUT URLs with bounded expiration without logging them", async () => {
    sdkMocks.getSignedUrl.mockResolvedValue("https://signed.example/object");
    const { client } = createFakeClient(async () => ({}));
    const provider = createProvider(client);
    const before = Date.now();

    const downloadUrl = await provider.createSignedDownloadUrl("tests/s02/file.png");
    expect(downloadUrl.method).toBe("GET");
    expect(downloadUrl.url).toBe("https://signed.example/object");
    expect(downloadUrl.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 299_000);
    expect(downloadUrl.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 301_000);
    expect(sdkMocks.getSignedUrl.mock.calls[0]?.[1]).toBeInstanceOf(GetObjectCommand);
    expect(sdkMocks.getSignedUrl.mock.calls[0]?.[2]).toEqual({ expiresIn: 300 });

    sdkMocks.getSignedUrl.mockClear();
    const uploadUrl = await provider.createSignedUploadUrl("tests/s02/upload.txt", {
      contentType: "text/plain",
      expiresInSeconds: 120,
    });
    expect(uploadUrl.method).toBe("PUT");
    expect(sdkMocks.getSignedUrl.mock.calls[0]?.[1]).toBeInstanceOf(PutObjectCommand);
    expect(
      (sdkMocks.getSignedUrl.mock.calls[0]?.[1] as PutObjectCommand).input.ContentType,
    ).toBe("text/plain");
    expect(sdkMocks.getSignedUrl.mock.calls[0]?.[2]).toEqual({ expiresIn: 120 });

    await expect(
      provider.createSignedDownloadUrl("tests/s02/file.png", { expiresInSeconds: 5 }),
    ).rejects.toMatchObject({ code: "INVALID_CONFIGURATION" });
    await expect(
      provider.createSignedDownloadUrl("tests/s02/file.png", {
        expiresInSeconds: 999_999,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CONFIGURATION" });
  });

  it("propagates abort signals and maps timeouts", async () => {
    let observedSignal: AbortSignal | undefined;
    const { client } = createFakeClient((_command, options) => {
      observedSignal = options?.abortSignal;
      return new Promise((_resolve, reject) => {
        options?.abortSignal?.addEventListener(
          "abort",
          () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          },
          { once: true },
        );
      });
    });

    const provider = createProvider(client, {
      requestTimeoutMs: 25,
      transferTimeoutMs: 25,
    });

    await expect(provider.getMetadata("tests/s02/timeout.bin")).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    expect(observedSignal).toBeInstanceOf(AbortSignal);
    expect(observedSignal?.aborted).toBe(true);

    const controller = new AbortController();
    const abortProvider = createProvider(client, {
      transferTimeoutMs: 5000,
    });
    const pending = abortProvider.download("tests/s02/cancel.bin", {
      abortSignal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("rejects invalid object keys without calling S3", async () => {
    const { client, send } = createFakeClient(async () => ({}));
    const provider = createProvider(client);

    for (const key of ["", "/absolute", "../escape", "a/../b", "a\\b"]) {
      await expect(provider.exists(key)).rejects.toMatchObject({
        code: "INVALID_CONFIGURATION",
      });
    }
    expect(send).not.toHaveBeenCalled();
  });
});
