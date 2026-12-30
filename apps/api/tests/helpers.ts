import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVICE_NAMES, type ReadinessResponse } from "@unyx/shared";
import type { AppConfig } from "../src/config/env.js";

export const testConfig: AppConfig = {
  nodeEnv: "test",
  apiHost: "127.0.0.1",
  apiPort: 4000,
  logLevel: "silent",
  databaseUrl:
    "postgresql://unyx_storage:test_password@127.0.0.1:5433/unyx_storage?schema=public",
  storage: {
    provider: "r2",
    r2: {
      endpoint: "https://test-account.r2.cloudflarestorage.com",
      region: "auto",
      accessKeyId: "test-access-key-id",
      secretAccessKey: "test-secret-access-key",
      bucket: "unyx-storage-dev",
    },
  },
  limits: {
    maxUploadSizeMb: 25,
    maxImagePixels: 40_000_000,
    maxProcessingConcurrency: 2,
    signedUrlExpirationSeconds: 300,
  },
  optimization: {
    minSavingPercent: 5,
    timeoutSeconds: 30,
    maxQueue: 10,
  },
  previewStore: {
    ttlMs: 10 * 60 * 1000,
    maxEntries: 20,
    maxTotalBytes: 128 * 1024 * 1024,
  },
  auth: {
    jwtSecret: "test-jwt-secret-0123456789abcdef0123456789abcdef",
    jwtIssuer: "unyx-storage",
    jwtAudience: "unyx-storage-admin",
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 604800,
    apiKeyHashSecret: "test-api-key-hash-secret-0123456789abcdef0123456789",
  },
  trustProxy: false,
  swaggerEnabled: true,
  corsOrigins: ["http://localhost:3000"],
  rateLimit: { max: 1000, windowMs: 60_000 },
  apiRateLimit: { max: 1000, windowMs: 60_000 },
  loginRateLimit: { max: 1000, windowMs: 60_000 },
  refreshRateLimit: { max: 1000, windowMs: 60_000 },
  adminRateLimit: { max: 1000, windowMs: 60_000 },
  uploadTempDir: join(tmpdir(), "unyx-storage-test-tmp"),
  readinessTimeoutMs: 1000,
  readinessCacheTtlMs: 5000,
};

const upStorageCheck = {
  provider: "r2",
  status: "up" as const,
  integration_status: "integrated" as const,
  verified: true,
  required: true,
  latency_ms: 3.4,
  message: "Storage connectivity check succeeded.",
};

export const readyResponse: ReadinessResponse = {
  status: "ready",
  service: SERVICE_NAMES.api,
  timestamp: "2026-01-01T00:00:00.000Z",
  checks: {
    database: { status: "up", latency_ms: 1.25 },
    storage: upStorageCheck,
  },
};

export const notReadyResponse: ReadinessResponse = {
  status: "not_ready",
  service: SERVICE_NAMES.api,
  timestamp: "2026-01-01T00:00:00.000Z",
  checks: {
    database: {
      status: "down",
      latency_ms: 1000,
      error: "connection refused",
    },
    storage: upStorageCheck,
  },
};

export const storageDownResponse: ReadinessResponse = {
  status: "not_ready",
  service: SERVICE_NAMES.api,
  timestamp: "2026-01-01T00:00:00.000Z",
  checks: {
    database: { status: "up", latency_ms: 1.25 },
    storage: {
      provider: "r2",
      status: "down",
      integration_status: "integrated",
      verified: false,
      required: true,
      latency_ms: 1000,
      message: "Storage connectivity check failed.",
      error: "Storage provider operation timed out or was aborted. (list)",
    },
  },
};
