import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  API_HOST: "127.0.0.1",
  API_PORT: "4100",
  LOG_LEVEL: "warn",
  DATABASE_URL: "postgresql://unyx_storage:local_password@localhost:5433/unyx_storage?schema=public",
  STORAGE_PROVIDER: "r2",
  R2_ACCOUNT_ID: "",
  R2_ENDPOINT: "https://account123.r2.cloudflarestorage.com",
  R2_REGION: "auto",
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
  R2_BUCKET_NAME: "unyx-storage-dev",
  MAX_UPLOAD_SIZE_MB: "25",
  MAX_IMAGE_PIXELS: "40000000",
  MAX_PROCESSING_CONCURRENCY: "2",
  SIGNED_URL_EXPIRATION_SECONDS: "300",
  JWT_SECRET: "env-jwt-secret-0123456789abcdef0123456789abcdef",
  API_KEY_HASH_SECRET: "env-api-key-hash-secret-0123456789abcdef0123456789",
};

describe("environment configuration", () => {
  it("loads and coerces a valid environment", () => {
    const config = loadConfig(baseEnv);

    expect(config.nodeEnv).toBe("test");
    expect(config.apiHost).toBe("127.0.0.1");
    expect(config.apiPort).toBe(4100);
    expect(config.logLevel).toBe("warn");
    expect(config.databaseUrl).toBe(baseEnv.DATABASE_URL);
    expect(config.storage.provider).toBe("r2");
    expect(config.storage.r2.endpoint).toBe("https://account123.r2.cloudflarestorage.com");
    expect(config.storage.r2.region).toBe("auto");
    expect(config.storage.r2.bucket).toBe("unyx-storage-dev");
    expect(config.storage.r2.accountId).toBeUndefined();
    expect(config.limits).toEqual({
      maxUploadSizeMb: 25,
      maxImagePixels: 40_000_000,
      maxProcessingConcurrency: 2,
      signedUrlExpirationSeconds: 300,
    });
  });

  it("derives R2_ENDPOINT from R2_ACCOUNT_ID when endpoint is empty", () => {
    const config = loadConfig({
      ...baseEnv,
      R2_ENDPOINT: "",
      R2_ACCOUNT_ID: "abc123account",
    });

    expect(config.storage.r2.endpoint).toBe(
      "https://abc123account.r2.cloudflarestorage.com",
    );
    expect(config.storage.r2.accountId).toBe("abc123account");
  });

  it("applies defaults for optional limits", () => {
    const env = { ...baseEnv };
    delete env.MAX_UPLOAD_SIZE_MB;
    delete env.MAX_IMAGE_PIXELS;
    delete env.MAX_PROCESSING_CONCURRENCY;
    delete env.SIGNED_URL_EXPIRATION_SECONDS;

    const config = loadConfig(env);

    expect(config.limits).toEqual({
      maxUploadSizeMb: 25,
      maxImagePixels: 40_000_000,
      maxProcessingConcurrency: 2,
      signedUrlExpirationSeconds: 300,
    });
  });

  it("rejects a missing DATABASE_URL", () => {
    const env = { ...baseEnv };
    delete env.DATABASE_URL;

    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
  });

  it("rejects a missing R2 secret", () => {
    const env = { ...baseEnv };
    delete env.R2_SECRET_ACCESS_KEY;

    expect(() => loadConfig(env)).toThrow(/R2_SECRET_ACCESS_KEY/);
    expect(() => loadConfig(env)).not.toThrow(/test-secret-access-key/);
  });

  it("rejects a non-R2 endpoint", () => {
    expect(() =>
      loadConfig({ ...baseEnv, R2_ENDPOINT: "https://s3.example.com" }),
    ).toThrow(/R2_ENDPOINT/);
  });

  it("rejects an endpoint that is not HTTPS", () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        R2_ENDPOINT: "http://account123.r2.cloudflarestorage.com",
      }),
    ).toThrow(/HTTPS/);
  });

  it("rejects a bucket that is not the development bucket outside production", () => {
    expect(() =>
      loadConfig({ ...baseEnv, R2_BUCKET_NAME: "unyx-storage-prod" }),
    ).toThrow(/unyx-storage-dev/);

    const productionConfig = loadConfig({
      ...baseEnv,
      NODE_ENV: "production",
      R2_BUCKET_NAME: "unyx-storage-prod",
    });
    expect(productionConfig.storage.r2.bucket).toBe("unyx-storage-prod");
  });

  it("uses a 5 second readiness cache by default and accepts overrides", () => {
    expect(loadConfig(baseEnv).readinessCacheTtlMs).toBe(5000);
    expect(
      loadConfig({ ...baseEnv, READINESS_CACHE_TTL_MS: "1500" })
        .readinessCacheTtlMs,
    ).toBe(1500);
  });

  it("loads S03 authentication and rate limit configuration", () => {
    const config = loadConfig(baseEnv);

    expect(config.auth.jwtIssuer).toBe("unyx-storage");
    expect(config.auth.jwtAudience).toBe("unyx-storage-admin");
    expect(config.auth.accessTokenTtlSeconds).toBe(900);
    expect(config.auth.refreshTokenTtlSeconds).toBe(604800);
    expect(config.apiRateLimit).toEqual({ max: 120, windowMs: 60_000 });
    expect(config.loginRateLimit).toEqual({ max: 5, windowMs: 60_000 });
    expect(config.refreshRateLimit).toEqual({ max: 30, windowMs: 60_000 });
    expect(config.adminRateLimit).toEqual({ max: 300, windowMs: 60_000 });
  });

  it("rejects short or identical authentication secrets", () => {
    expect(() =>
      loadConfig({ ...baseEnv, JWT_SECRET: "short-secret" }),
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      loadConfig({
        ...baseEnv,
        JWT_SECRET: "same-secret-0123456789abcdef0123456789abcdef",
        API_KEY_HASH_SECRET: "same-secret-0123456789abcdef0123456789abcdef",
      }),
    ).toThrow(/API_KEY_HASH_SECRET/);
  });

  it("rejects r2 configuration without endpoint or account id", () => {
    expect(() =>
      loadConfig({ ...baseEnv, R2_ENDPOINT: "", R2_ACCOUNT_ID: "" }),
    ).toThrow(/R2_ENDPOINT or R2_ACCOUNT_ID/);
  });

  it("rejects invalid numeric limits", () => {
    expect(() =>
      loadConfig({ ...baseEnv, MAX_UPLOAD_SIZE_MB: "0" }),
    ).toThrow(/MAX_UPLOAD_SIZE_MB/);
    expect(() =>
      loadConfig({ ...baseEnv, MAX_PROCESSING_CONCURRENCY: "0" }),
    ).toThrow(/MAX_PROCESSING_CONCURRENCY/);
  });

  it("parses TRUST_PROXY safely and rejects invalid values", () => {
    expect(loadConfig(baseEnv).trustProxy).toBe(false);
    expect(loadConfig({ ...baseEnv, TRUST_PROXY: "true" }).trustProxy).toBe(true);
    expect(
      loadConfig({
        ...baseEnv,
        TRUST_PROXY: "172.18.0.2, 10.10.0.0/24, ::1",
      }).trustProxy,
    ).toEqual(["172.18.0.2", "10.10.0.0/24", "::1"]);
    expect(() =>
      loadConfig({ ...baseEnv, TRUST_PROXY: "traefik-container" }),
    ).toThrow(/TRUST_PROXY/);
  });

  it("disables Swagger by default in production and allows explicit override", () => {
    expect(loadConfig(baseEnv).swaggerEnabled).toBe(true);
    const production = loadConfig({
      ...baseEnv,
      NODE_ENV: "production",
      R2_BUCKET_NAME: "unyx-storage-prod",
    });
    expect(production.swaggerEnabled).toBe(false);
    expect(
      loadConfig({
        ...baseEnv,
        NODE_ENV: "production",
        R2_BUCKET_NAME: "unyx-storage-prod",
        SWAGGER_ENABLED: "true",
      }).swaggerEnabled,
    ).toBe(true);
    expect(
      loadConfig({ ...baseEnv, SWAGGER_ENABLED: "0" }).swaggerEnabled,
    ).toBe(false);
  });

  it("loads configurable PreviewStore limits with safe defaults", () => {
    const defaults = loadConfig(baseEnv);
    expect(defaults.previewStore).toEqual({
      ttlMs: 600_000,
      maxEntries: 20,
      maxTotalBytes: 128 * 1024 * 1024,
    });
    const custom = loadConfig({
      ...baseEnv,
      PREVIEW_STORE_TTL_SECONDS: "120",
      PREVIEW_STORE_MAX_ENTRIES: "5",
      PREVIEW_STORE_MAX_TOTAL_BYTES: "67108864",
    });
    expect(custom.previewStore).toEqual({
      ttlMs: 120_000,
      maxEntries: 5,
      maxTotalBytes: 64 * 1024 * 1024,
    });
    expect(() =>
      loadConfig({ ...baseEnv, PREVIEW_STORE_MAX_ENTRIES: "0" }),
    ).toThrow(/PREVIEW_STORE_MAX_ENTRIES/);
  });

  it("rejects the development R2 bucket in production", () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: "production",
        R2_BUCKET_NAME: "unyx-storage-dev",
      }),
    ).toThrow(/development bucket in production/);
  });
});
