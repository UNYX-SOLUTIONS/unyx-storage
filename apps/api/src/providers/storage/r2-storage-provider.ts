import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type GetObjectCommandOutput,
  type HeadObjectCommandOutput,
  type ListObjectsV2CommandInput,
  type PutObjectCommandInput,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  StorageProviderError,
  type DownloadOptions,
  type DownloadResult,
  type SignedUrlOptions,
  type SignedUrlResult,
  type StorageListOptions,
  type StorageListResult,
  type StorageMetadata,
  type StorageObject,
  type UploadOptions,
} from "@unyx/shared";
import { mapStorageError } from "./storage-error-mapper.js";
import type { StorageProvider } from "./storage-provider.js";

const PROVIDER_NAME = "r2";
const MIN_SIGNED_URL_TTL_SECONDS = 30;
const MAX_SIGNED_URL_TTL_SECONDS = 604_800;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_TRANSFER_TIMEOUT_MS = 120_000;
const DEFAULT_PART_SIZE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
const DEFAULT_MULTIPART_CONCURRENCY = 2;
const DEFAULT_LIST_MAX_KEYS = 100;

export interface R2StorageProviderOptions {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle?: boolean;
  defaultSignedUrlExpirationSeconds?: number;
  maxUploadSizeBytes?: number;
  multipartThresholdBytes?: number;
  partSizeBytes?: number;
  multipartConcurrency?: number;
  requestTimeoutMs?: number;
  transferTimeoutMs?: number;
  /** Cliente inyectado para pruebas; en producción se crea uno propio. */
  client?: S3Client;
}

function normalizeEtag(etag: string | undefined): string | undefined {
  return etag?.replace(/^"|"$/g, "");
}

function normalizeMetadata(
  metadata: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!metadata) {
    return undefined;
  }

  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata)) {
    normalized[key.toLowerCase()] = value;
  }
  return normalized;
}

function validatePositiveInteger(
  value: number,
  field: string,
): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new StorageProviderError({
      code: "INVALID_CONFIGURATION",
      provider: PROVIDER_NAME,
      message: `R2 storage provider "${field}" must be a positive integer.`,
    });
  }
}

function validateOptions(options: R2StorageProviderOptions): void {
  const requiredStrings: Array<keyof R2StorageProviderOptions> = [
    "endpoint",
    "region",
    "accessKeyId",
    "secretAccessKey",
    "bucket",
  ];

  for (const field of requiredStrings) {
    const value = options[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new StorageProviderError({
        code: "INVALID_CONFIGURATION",
        provider: PROVIDER_NAME,
        message: "R2 storage provider configuration is incomplete.",
      });
    }
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(options.endpoint);
  } catch {
    throw new StorageProviderError({
      code: "INVALID_CONFIGURATION",
      provider: PROVIDER_NAME,
      message: "R2 storage endpoint is not a valid URL.",
    });
  }

  if (endpointUrl.protocol !== "https:") {
    throw new StorageProviderError({
      code: "INVALID_CONFIGURATION",
      provider: PROVIDER_NAME,
      message: "R2 storage endpoint must use HTTPS.",
    });
  }

  if (!endpointUrl.hostname.endsWith(".r2.cloudflarestorage.com")) {
    throw new StorageProviderError({
      code: "INVALID_CONFIGURATION",
      provider: PROVIDER_NAME,
      message: "R2 storage endpoint must be a Cloudflare R2 endpoint.",
    });
  }

  if (options.maxUploadSizeBytes !== undefined) {
    validatePositiveInteger(options.maxUploadSizeBytes, "maxUploadSizeBytes");
  }
  if (options.multipartThresholdBytes !== undefined) {
    validatePositiveInteger(
      options.multipartThresholdBytes,
      "multipartThresholdBytes",
    );
  }
  if (options.partSizeBytes !== undefined) {
    validatePositiveInteger(options.partSizeBytes, "partSizeBytes");
  }
  if (options.multipartConcurrency !== undefined) {
    validatePositiveInteger(options.multipartConcurrency, "multipartConcurrency");
  }
  if (options.requestTimeoutMs !== undefined) {
    validatePositiveInteger(options.requestTimeoutMs, "requestTimeoutMs");
  }
  if (options.transferTimeoutMs !== undefined) {
    validatePositiveInteger(options.transferTimeoutMs, "transferTimeoutMs");
  }

  const signedExpiration = options.defaultSignedUrlExpirationSeconds ?? 300;
  if (
    !Number.isInteger(signedExpiration) ||
    signedExpiration < MIN_SIGNED_URL_TTL_SECONDS ||
    signedExpiration > MAX_SIGNED_URL_TTL_SECONDS
  ) {
    throw new StorageProviderError({
      code: "INVALID_CONFIGURATION",
      provider: PROVIDER_NAME,
      message: "R2 signed URL expiration configuration is invalid.",
    });
  }
}

function createDeadlineSignal(
  timeoutMs: number,
  userSignal?: AbortSignal,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return userSignal ? AbortSignal.any([userSignal, timeoutSignal]) : timeoutSignal;
}

export class R2StorageProvider implements StorageProvider {
  readonly name = PROVIDER_NAME;

  private readonly client: S3Client;
  private readonly ownsClient: boolean;
  private readonly bucket: string;
  private readonly defaultSignedUrlExpirationSeconds: number;
  private readonly maxUploadSizeBytes?: number;
  private readonly multipartThresholdBytes: number;
  private readonly partSizeBytes: number;
  private readonly multipartConcurrency: number;
  private readonly requestTimeoutMs: number;
  private readonly transferTimeoutMs: number;

  constructor(options: R2StorageProviderOptions) {
    validateOptions(options);

    this.bucket = options.bucket;
    this.ownsClient = options.client === undefined;
    this.client =
      options.client ??
      new S3Client({
        endpoint: options.endpoint,
        region: options.region,
        forcePathStyle: options.forcePathStyle ?? true,
        credentials: {
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
        },
        maxAttempts: 2,
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
    this.defaultSignedUrlExpirationSeconds =
      options.defaultSignedUrlExpirationSeconds ?? 300;
    this.maxUploadSizeBytes = options.maxUploadSizeBytes;
    this.multipartThresholdBytes =
      options.multipartThresholdBytes ?? DEFAULT_MULTIPART_THRESHOLD_BYTES;
    this.partSizeBytes = options.partSizeBytes ?? DEFAULT_PART_SIZE_BYTES;
    this.multipartConcurrency =
      options.multipartConcurrency ?? DEFAULT_MULTIPART_CONCURRENCY;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.transferTimeoutMs =
      options.transferTimeoutMs ?? DEFAULT_TRANSFER_TIMEOUT_MS;
  }

  private assertKey(key: string): void {
    const normalized = key.trim();
    if (
      normalized.length === 0 ||
      normalized !== key ||
      key.startsWith("/") ||
      key.includes("\\") ||
      key.split("/").some((segment) => segment === ".." || segment === ".")
    ) {
      throw new StorageProviderError({
        code: "INVALID_CONFIGURATION",
        provider: this.name,
        message: "Storage object key is invalid.",
      });
    }
  }

  private timeoutSignal(
    timeoutMs: number,
    userSignal?: AbortSignal,
  ): AbortSignal {
    return createDeadlineSignal(timeoutMs, userSignal);
  }

  async upload(
    key: string,
    body: Readable | Uint8Array,
    options: UploadOptions = {},
  ): Promise<StorageObject> {
    this.assertKey(key);

    try {
      const isMemoryBody = body instanceof Uint8Array;
      const knownSize = isMemoryBody ? body.byteLength : options.contentLength;

      if (
        this.maxUploadSizeBytes !== undefined &&
        knownSize !== undefined &&
        knownSize > this.maxUploadSizeBytes
      ) {
        throw new StorageProviderError({
          code: "UPLOAD_FAILED",
          provider: this.name,
          message: "Upload exceeds the maximum allowed object size.",
          key,
        });
      }

      const metadata = normalizeMetadata(options.metadata);
      const shouldUseMultipart =
        !isMemoryBody ||
        (knownSize !== undefined && knownSize > this.multipartThresholdBytes);

      if (!shouldUseMultipart) {
        const command = new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body as Uint8Array,
          ContentLength: options.contentLength ?? body.byteLength,
          ...(options.contentType ? { ContentType: options.contentType } : {}),
          ...(options.cacheControl ? { CacheControl: options.cacheControl } : {}),
          ...(options.checksumSha256
            ? { ChecksumSHA256: options.checksumSha256 }
            : {}),
          ...(metadata ? { Metadata: metadata } : {}),
        });

        const signal = this.timeoutSignal(
          this.transferTimeoutMs,
          options.abortSignal,
        );
        const response = await this.client.send(command, { abortSignal: signal });

        return {
          key,
          size: body.byteLength,
          ...(response.ETag ? { etag: normalizeEtag(response.ETag) } : {}),
          ...(options.contentType ? { contentType: options.contentType } : {}),
        };
      }

      const signal = this.timeoutSignal(
        this.transferTimeoutMs,
        options.abortSignal,
      );
      const abortController = new AbortController();
      const abortUpload = (): void => {
        if (!abortController.signal.aborted) {
          abortController.abort(signal.reason);
        }
      };

      if (signal.aborted) {
        abortUpload();
      } else {
        signal.addEventListener("abort", abortUpload, { once: true });
      }

      try {
        const params: PutObjectCommandInput = {
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ...(options.contentLength !== undefined
            ? { ContentLength: options.contentLength }
            : {}),
          ...(options.contentType ? { ContentType: options.contentType } : {}),
          ...(options.cacheControl ? { CacheControl: options.cacheControl } : {}),
          ...(options.checksumSha256
            ? { ChecksumSHA256: options.checksumSha256 }
            : {}),
          ...(metadata ? { Metadata: metadata } : {}),
        };

        const upload = new Upload({
          client: this.client,
          params,
          queueSize: this.multipartConcurrency,
          partSize: this.partSizeBytes,
          leavePartsOnError: false,
          abortController,
        });

        const result = await upload.done();
        const responseSize = knownSize;

        if (responseSize !== undefined) {
          return {
            key,
            size: responseSize,
            ...(result.ETag ? { etag: normalizeEtag(result.ETag) } : {}),
            ...(options.contentType ? { contentType: options.contentType } : {}),
          };
        }

        const metadataResult = await this.getMetadataAfterUpload(key);
        return {
          key,
          size: metadataResult.size,
          ...(metadataResult.etag ? { etag: metadataResult.etag } : {}),
          ...(metadataResult.contentType
            ? { contentType: metadataResult.contentType }
            : {}),
          ...(metadataResult.lastModified
            ? { lastModified: metadataResult.lastModified }
            : {}),
        };
      } finally {
        signal.removeEventListener("abort", abortUpload);
      }
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "upload",
        key,
      });
    }
  }

  private async getMetadataAfterUpload(key: string): Promise<StorageMetadata> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: this.timeoutSignal(this.requestTimeoutMs) },
      );
      return this.metadataFromHead(key, response);
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "getMetadata",
        key,
      });
    }
  }

  private metadataFromHead(
    key: string,
    response: HeadObjectCommandOutput,
  ): StorageMetadata {
    const metadata = response.Metadata
      ? Object.fromEntries(
          Object.entries(response.Metadata).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined;

    return {
      key,
      size: response.ContentLength ?? 0,
      ...(response.ContentType ? { contentType: response.ContentType } : {}),
      ...(response.ETag ? { etag: normalizeEtag(response.ETag) } : {}),
      ...(response.LastModified
        ? { lastModified: response.LastModified }
        : {}),
      ...(response.ChecksumSHA256
        ? { checksumSha256: response.ChecksumSHA256 }
        : {}),
      ...(metadata ? { metadata } : {}),
    };
  }

  async download(
    key: string,
    options: DownloadOptions = {},
  ): Promise<DownloadResult> {
    this.assertKey(key);

    if (options.range) {
      const { start, end } = options.range;
      if (
        !Number.isInteger(start) ||
        start < 0 ||
        (end !== undefined && (!Number.isInteger(end) || end < start))
      ) {
        throw new StorageProviderError({
          code: "INVALID_CONFIGURATION",
          provider: this.name,
          message: "Download byte range is invalid.",
          key,
        });
      }
    }

    try {
      const rangeHeader = options.range
        ? `bytes=${options.range.start}-${options.range.end ?? ""}`
        : undefined;

      const response: GetObjectCommandOutput = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ...(rangeHeader ? { Range: rangeHeader } : {}),
          ...(options.ifMatch ? { IfMatch: options.ifMatch } : {}),
        }),
        {
          abortSignal: this.timeoutSignal(
            this.transferTimeoutMs,
            options.abortSignal,
          ),
        },
      );

      if (!response.Body) {
        throw new StorageProviderError({
          code: "DOWNLOAD_FAILED",
          provider: this.name,
          message: "Storage provider returned an empty response body.",
          key,
        });
      }

      const body = response.Body as unknown as Readable;

      return {
        object: {
          key,
          size: response.ContentLength ?? 0,
          ...(response.ETag ? { etag: normalizeEtag(response.ETag) } : {}),
          ...(response.LastModified
            ? { lastModified: response.LastModified }
            : {}),
          ...(response.ContentType
            ? { contentType: response.ContentType }
            : {}),
        },
        body,
      };
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "download",
        key,
      });
    }
  }

  /**
   * La eliminación es idempotente: si el objeto no existe, se resuelve sin
   * error (igual que S3 DeleteObject).
   */
  async delete(key: string): Promise<void> {
    this.assertKey(key);

    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: this.timeoutSignal(this.requestTimeoutMs) },
      );
    } catch (error) {
      const mapped = mapStorageError(error, {
        provider: this.name,
        operation: "delete",
        key,
      });
      if (mapped.code === "OBJECT_NOT_FOUND") {
        return;
      }
      throw mapped;
    }
  }

  async exists(key: string): Promise<boolean> {
    this.assertKey(key);

    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: this.timeoutSignal(this.requestTimeoutMs) },
      );
      return true;
    } catch (error) {
      const mapped = mapStorageError(error, {
        provider: this.name,
        operation: "exists",
        key,
      });
      if (mapped.code === "OBJECT_NOT_FOUND") {
        return false;
      }
      throw mapped;
    }
  }

  async getMetadata(key: string): Promise<StorageMetadata> {
    this.assertKey(key);

    try {
      const response = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: this.timeoutSignal(this.requestTimeoutMs) },
      );
      return this.metadataFromHead(key, response);
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "getMetadata",
        key,
      });
    }
  }

  async list(options: StorageListOptions = {}): Promise<StorageListResult> {
    const maxKeys = options.maxKeys ?? DEFAULT_LIST_MAX_KEYS;
    if (!Number.isInteger(maxKeys) || maxKeys < 1 || maxKeys > 1000) {
      throw new StorageProviderError({
        code: "INVALID_CONFIGURATION",
        provider: this.name,
        message: "List maxKeys must be an integer between 1 and 1000.",
      });
    }

    const input: ListObjectsV2CommandInput = {
      Bucket: this.bucket,
      MaxKeys: maxKeys,
      ...(options.prefix !== undefined ? { Prefix: options.prefix } : {}),
      ...(options.continuationToken
        ? { ContinuationToken: options.continuationToken }
        : {}),
    };

    try {
      const response = await this.client.send(new ListObjectsV2Command(input), {
        abortSignal: this.timeoutSignal(
          this.requestTimeoutMs,
          options.abortSignal,
        ),
      });

      const objects: StorageObject[] = (response.Contents ?? [])
        .filter((item): item is NonNullable<typeof item> => Boolean(item?.Key))
        .map((item) => ({
          key: item.Key as string,
          size: item.Size ?? 0,
          ...(item.ETag ? { etag: normalizeEtag(item.ETag) } : {}),
          ...(item.LastModified ? { lastModified: item.LastModified } : {}),
        }));

      return {
        objects,
        truncated: Boolean(response.IsTruncated),
        ...(response.NextContinuationToken
          ? { nextContinuationToken: response.NextContinuationToken }
          : {}),
      };
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "list",
      });
    }
  }

  private resolveSignedExpiration(expiresInSeconds?: number): number {
    const expiresIn =
      expiresInSeconds ?? this.defaultSignedUrlExpirationSeconds;

    if (
      !Number.isInteger(expiresIn) ||
      expiresIn < MIN_SIGNED_URL_TTL_SECONDS ||
      expiresIn > MAX_SIGNED_URL_TTL_SECONDS
    ) {
      throw new StorageProviderError({
        code: "INVALID_CONFIGURATION",
        provider: this.name,
        message: "Signed URL expiration must be between 30 and 604800 seconds.",
      });
    }

    return expiresIn;
  }

  async createSignedDownloadUrl(
    key: string,
    options: SignedUrlOptions = {},
  ): Promise<SignedUrlResult> {
    this.assertKey(key);
    const expiresIn = this.resolveSignedExpiration(options.expiresInSeconds);

    try {
      const url = await getSignedUrl(
        this.client,
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        { expiresIn },
      );
      return {
        url,
        method: "GET",
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      };
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "createSignedDownloadUrl",
        key,
      });
    }
  }

  async createSignedUploadUrl(
    key: string,
    options: SignedUrlOptions = {},
  ): Promise<SignedUrlResult> {
    this.assertKey(key);
    const expiresIn = this.resolveSignedExpiration(options.expiresInSeconds);

    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(options.contentType ? { ContentType: options.contentType } : {}),
      });
      const url = await getSignedUrl(this.client, command, { expiresIn });
      return {
        url,
        method: "PUT",
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      };
    } catch (error) {
      throw mapStorageError(error, {
        provider: this.name,
        operation: "createSignedUploadUrl",
        key,
      });
    }
  }

  destroy(): void {
    if (this.ownsClient) {
      this.client.destroy();
    }
  }
}
