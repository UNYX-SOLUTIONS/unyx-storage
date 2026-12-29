export {
  createS3Client,
  type S3ConnectionOptions,
} from "./client.js";
export {
  bucketExists,
  ensureBucket,
  headBucket,
  type BucketRequestOptions,
  type EnsureBucketResult,
} from "./buckets.js";
