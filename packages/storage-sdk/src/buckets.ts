import {
  CreateBucketCommand,
  HeadBucketCommand,
  type S3Client,
} from "@aws-sdk/client-s3";

export interface BucketRequestOptions {
  abortSignal?: AbortSignal;
}

export interface EnsureBucketResult {
  bucket: string;
  action: "created" | "exists";
}

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("$metadata" in error)) {
    return undefined;
  }

  const metadata = (error as { $metadata?: { httpStatusCode?: number } })
    .$metadata;

  return metadata?.httpStatusCode;
}

function getErrorName(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return undefined;
  }

  return String((error as { name?: unknown }).name);
}

function isMissingBucketError(error: unknown): boolean {
  const status = getHttpStatus(error);
  const name = getErrorName(error);

  return status === 404 || name === "NotFound" || name === "NoSuchBucket";
}

export async function headBucket(
  client: S3Client,
  bucket: string,
  options: BucketRequestOptions = {},
): Promise<void> {
  await client.send(
    new HeadBucketCommand({ Bucket: bucket }),
    options.abortSignal ? { abortSignal: options.abortSignal } : undefined,
  );
}

export async function bucketExists(
  client: S3Client,
  bucket: string,
  options: BucketRequestOptions = {},
): Promise<boolean> {
  try {
    await headBucket(client, bucket, options);
    return true;
  } catch (error) {
    if (isMissingBucketError(error)) {
      return false;
    }
    throw error;
  }
}

export async function ensureBucket(
  client: S3Client,
  bucket: string,
): Promise<EnsureBucketResult> {
  if (await bucketExists(client, bucket)) {
    return { bucket, action: "exists" };
  }

  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    return { bucket, action: "created" };
  } catch (error) {
    const name = getErrorName(error);
    if (
      name === "BucketAlreadyOwnedByYou" ||
      name === "BucketAlreadyExists"
    ) {
      if (await bucketExists(client, bucket)) {
        return { bucket, action: "exists" };
      }
    }
    throw error;
  }
}
