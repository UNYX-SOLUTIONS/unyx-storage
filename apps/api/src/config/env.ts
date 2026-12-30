import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const repoEnvFile = fileURLToPath(new URL("../../../../.env", import.meta.url));

if (existsSync(repoEnvFile) && process.env.UNYX_SKIP_ENV_FILE !== "1") {
  loadEnvFile(repoEnvFile);
}

const requiredString = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.string().min(1),
);

const requiredSecret = (field: string) =>
  requiredString.refine(
    (value) => value.length >= 32,
    `${field} must be at least 32 characters`,
  );

const optionalString = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().optional());

const optionalEmail = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().email().optional());

const optionalUrl = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().url().optional());

const optionalBoolean = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) {
    return undefined;
  }
  if (["true", "1", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "off"].includes(normalized)) {
    return false;
  }
  return value;
}, z.boolean().optional());

export type TrustProxySetting = boolean | string | string[];

const trustProxyTokenPattern =
  /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|[0-9a-fA-F:]+(?:\/\d{1,3})?)$/;

function parseTrustProxySetting(raw: string | undefined): TrustProxySetting {
  const value = (raw ?? "").trim();
  if (value.length === 0 || value.toLowerCase() === "false") {
    return false;
  }
  if (value.toLowerCase() === "true") {
    return true;
  }
  const tokens = value
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (
    tokens.length === 0 ||
    tokens.some((token) => !trustProxyTokenPattern.test(token))
  ) {
    throw new Error(
      "Invalid environment configuration: TRUST_PROXY must be false, true, or a comma-separated list of IP/CIDR values",
    );
  }
  return tokens;
}

const bucketName = z
  .string()
  .trim()
  .min(3, "R2_BUCKET_NAME must have at least 3 characters")
  .max(63, "R2_BUCKET_NAME must have at most 63 characters")
  .regex(
    /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
    "R2_BUCKET_NAME must be a valid S3 bucket name",
  )
  .default("unyx-storage-dev");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_HOST: z.string().trim().min(1).default("0.0.0.0"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TRUST_PROXY: optionalString,
    SWAGGER_ENABLED: optionalBoolean,
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: requiredString.refine(
      (value) =>
        value.startsWith("postgresql://") || value.startsWith("postgres://"),
      "DATABASE_URL must be a PostgreSQL connection string",
    ),
    STORAGE_PROVIDER: z.enum(["r2"]).default("r2"),
    R2_ACCOUNT_ID: optionalString,
    R2_ENDPOINT: optionalUrl,
    R2_REGION: z.string().trim().min(1).default("auto"),
    R2_ACCESS_KEY_ID: requiredString,
    R2_SECRET_ACCESS_KEY: requiredString,
    R2_BUCKET_NAME: bucketName,
    MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(1024).default(25),
    MAX_IMAGE_PIXELS: z.coerce.number().int().min(1).default(40_000_000),
    MAX_PROCESSING_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    SIGNED_URL_EXPIRATION_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(604_800)
      .default(300),

    JWT_SECRET: requiredSecret("JWT_SECRET"),
    JWT_ISSUER: z.string().trim().min(1).default("unyx-storage"),
    JWT_AUDIENCE: z.string().trim().min(1).default("unyx-storage-admin"),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(1).max(86_400).default(900),
    REFRESH_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(31_536_000)
      .default(604_800),
    API_KEY_HASH_SECRET: requiredSecret("API_KEY_HASH_SECRET"),
    ADMIN_EMAIL: optionalEmail,
    ADMIN_PASSWORD: optionalString,

    AUTH_LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(5),
    AUTH_LOGIN_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),
    AUTH_REFRESH_RATE_LIMIT: z.coerce.number().int().min(1).default(30),
    AUTH_REFRESH_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),
    ADMIN_RATE_LIMIT: z.coerce.number().int().min(1).default(300),
    ADMIN_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),
    API_RATE_LIMIT: z.coerce.number().int().min(1).default(120),
    API_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),

    CORS_ORIGINS: z.string().default("http://localhost:3000"),
    UPLOAD_TEMP_DIR: optionalString,
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
    READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(3000),
    READINESS_CACHE_TTL_MS: z.coerce.number().int().min(0).max(300_000).default(5000),
    OPTIMIZATION_MIN_SAVING_PERCENT: z.coerce.number().min(0).max(100).default(5),
    OPTIMIZATION_TIMEOUT_SECONDS: z.coerce.number().min(1).max(300).default(30),
    MAX_PROCESSING_QUEUE: z.coerce.number().int().min(0).max(1000).default(10),
    PREVIEW_STORE_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(600),
    PREVIEW_STORE_MAX_ENTRIES: z.coerce.number().int().min(1).max(1000).default(20),
    PREVIEW_STORE_MAX_TOTAL_BYTES: z.coerce
      .number()
      .int()
      .min(1_048_576)
      .max(2_147_483_648)
      .default(134_217_728),
  })
  .superRefine((data, context) => {
    if (data.JWT_SECRET === data.API_KEY_HASH_SECRET) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["API_KEY_HASH_SECRET"],
        message: "API_KEY_HASH_SECRET must be different from JWT_SECRET",
      });
    }

    if (data.STORAGE_PROVIDER !== "r2") {
      return;
    }

    if (!data.R2_ENDPOINT && !data.R2_ACCOUNT_ID) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["R2_ENDPOINT"],
        message: "R2_ENDPOINT or R2_ACCOUNT_ID is required when STORAGE_PROVIDER=r2",
      });
      return;
    }

    if (data.NODE_ENV !== "production" && data.R2_BUCKET_NAME !== "unyx-storage-dev") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["R2_BUCKET_NAME"],
        message: "R2_BUCKET_NAME must be unyx-storage-dev outside production",
      });
    }
    if (data.NODE_ENV === "production" && data.R2_BUCKET_NAME === "unyx-storage-dev") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["R2_BUCKET_NAME"],
        message:
          "R2_BUCKET_NAME must not use the development bucket in production (use unyx-storage-prod)",
      });
    }

    if (data.R2_ENDPOINT) {
      const endpointUrl = new URL(data.R2_ENDPOINT);
      if (endpointUrl.protocol !== "https:") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["R2_ENDPOINT"],
          message: "R2_ENDPOINT must use HTTPS",
        });
      }
      if (!endpointUrl.hostname.endsWith(".r2.cloudflarestorage.com")) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["R2_ENDPOINT"],
          message:
            "R2_ENDPOINT must use a Cloudflare R2 endpoint (*.r2.cloudflarestorage.com)",
        });
      }
    }
  });

export interface R2Config {
  accountId?: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export interface StorageConfig {
  provider: "r2";
  r2: R2Config;
}

export interface LimitsConfig {
  maxUploadSizeMb: number;
  maxImagePixels: number;
  maxProcessingConcurrency: number;
  signedUrlExpirationSeconds: number;
}

export interface RateLimitConfig {
  max: number;
  windowMs: number;
}

export interface OptimizationConfig {
  minSavingPercent: number;
  timeoutSeconds: number;
  maxQueue: number;
}

export interface PreviewStoreConfig {
  ttlMs: number;
  maxEntries: number;
  maxTotalBytes: number;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  apiKeyHashSecret: string;
}

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  apiHost: string;
  apiPort: number;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  databaseUrl: string;
  storage: StorageConfig;
  limits: LimitsConfig;
  optimization: OptimizationConfig;
  previewStore: PreviewStoreConfig;
  auth: AuthConfig;
  trustProxy: TrustProxySetting;
  swaggerEnabled: boolean;
  corsOrigins: string[];
  rateLimit: RateLimitConfig;
  apiRateLimit: RateLimitConfig;
  loginRateLimit: RateLimitConfig;
  refreshRateLimit: RateLimitConfig;
  adminRateLimit: RateLimitConfig;
  uploadTempDir: string;
  readinessTimeoutMs: number;
  readinessCacheTtlMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "env";
        return `${path}: ${issue.message}`;
      })
      .join("; ");

    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const raw = parsed.data;
  const corsOrigins = raw.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (corsOrigins.length === 0) {
    throw new Error(
      "Invalid environment configuration: CORS_ORIGINS must contain at least one origin",
    );
  }

  const r2Endpoint =
    raw.R2_ENDPOINT ??
    `https://${raw.R2_ACCOUNT_ID as string}.r2.cloudflarestorage.com`;

  return {
    nodeEnv: raw.NODE_ENV,
    apiHost: raw.API_HOST,
    apiPort: raw.API_PORT,
    logLevel: raw.LOG_LEVEL,
    databaseUrl: raw.DATABASE_URL,
    storage: {
      provider: raw.STORAGE_PROVIDER,
      r2: {
        ...(raw.R2_ACCOUNT_ID ? { accountId: raw.R2_ACCOUNT_ID } : {}),
        endpoint: r2Endpoint,
        region: raw.R2_REGION,
        accessKeyId: raw.R2_ACCESS_KEY_ID,
        secretAccessKey: raw.R2_SECRET_ACCESS_KEY,
        bucket: raw.R2_BUCKET_NAME,
      },
    },
    limits: {
      maxUploadSizeMb: raw.MAX_UPLOAD_SIZE_MB,
      maxImagePixels: raw.MAX_IMAGE_PIXELS,
      maxProcessingConcurrency: raw.MAX_PROCESSING_CONCURRENCY,
      signedUrlExpirationSeconds: raw.SIGNED_URL_EXPIRATION_SECONDS,
    },
    optimization: {
      minSavingPercent: raw.OPTIMIZATION_MIN_SAVING_PERCENT,
      timeoutSeconds: raw.OPTIMIZATION_TIMEOUT_SECONDS,
      maxQueue: raw.MAX_PROCESSING_QUEUE,
    },
    previewStore: {
      ttlMs: raw.PREVIEW_STORE_TTL_SECONDS * 1000,
      maxEntries: raw.PREVIEW_STORE_MAX_ENTRIES,
      maxTotalBytes: raw.PREVIEW_STORE_MAX_TOTAL_BYTES,
    },
    auth: {
      jwtSecret: raw.JWT_SECRET,
      jwtIssuer: raw.JWT_ISSUER,
      jwtAudience: raw.JWT_AUDIENCE,
      accessTokenTtlSeconds: raw.JWT_ACCESS_TTL_SECONDS,
      refreshTokenTtlSeconds: raw.REFRESH_TOKEN_TTL_SECONDS,
      apiKeyHashSecret: raw.API_KEY_HASH_SECRET,
    },
    trustProxy: parseTrustProxySetting(raw.TRUST_PROXY),
    swaggerEnabled:
      raw.SWAGGER_ENABLED !== undefined
        ? raw.SWAGGER_ENABLED
        : raw.NODE_ENV !== "production",
    corsOrigins,
    rateLimit: {
      max: raw.RATE_LIMIT_MAX,
      windowMs: raw.RATE_LIMIT_WINDOW_MS,
    },
    apiRateLimit: {
      max: raw.API_RATE_LIMIT,
      windowMs: raw.API_RATE_WINDOW_SECONDS * 1000,
    },
    loginRateLimit: {
      max: raw.AUTH_LOGIN_RATE_LIMIT,
      windowMs: raw.AUTH_LOGIN_RATE_WINDOW_SECONDS * 1000,
    },
    refreshRateLimit: {
      max: raw.AUTH_REFRESH_RATE_LIMIT,
      windowMs: raw.AUTH_REFRESH_RATE_WINDOW_SECONDS * 1000,
    },
    adminRateLimit: {
      max: raw.ADMIN_RATE_LIMIT,
      windowMs: raw.ADMIN_RATE_WINDOW_SECONDS * 1000,
    },
    uploadTempDir: raw.UPLOAD_TEMP_DIR ?? join(tmpdir(), "unyx-storage-tmp"),
    readinessTimeoutMs: raw.READINESS_TIMEOUT_MS,
    readinessCacheTtlMs: raw.READINESS_CACHE_TTL_MS,
  };
}
