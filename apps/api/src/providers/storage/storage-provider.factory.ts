import { StorageProviderError } from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { R2StorageProvider } from "./r2-storage-provider.js";
import type { StorageProvider } from "./storage-provider.js";

export function createStorageProvider(config: AppConfig): StorageProvider {
  const provider: string = config.storage.provider;

  switch (provider) {
    case "r2":
      return new R2StorageProvider({
        endpoint: config.storage.r2.endpoint,
        region: config.storage.r2.region,
        accessKeyId: config.storage.r2.accessKeyId,
        secretAccessKey: config.storage.r2.secretAccessKey,
        bucket: config.storage.r2.bucket,
        defaultSignedUrlExpirationSeconds:
          config.limits.signedUrlExpirationSeconds,
        maxUploadSizeBytes: config.limits.maxUploadSizeMb * 1024 * 1024,
        multipartConcurrency: config.limits.maxProcessingConcurrency,
      });
    default:
      throw new StorageProviderError({
        code: "INVALID_CONFIGURATION",
        provider,
        message: `Unsupported storage provider: ${provider}`,
      });
  }
}
