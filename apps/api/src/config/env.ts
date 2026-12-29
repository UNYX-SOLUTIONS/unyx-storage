import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const repoEnvFile = fileURLToPath(new URL("../../../../.env", import.meta.url));

if (existsSync(repoEnvFile) && process.env.UNYX_SKIP_ENV_FILE !== "1") {
  loadEnvFile(repoEnvFile);
}

const booleanString = z
  .string()
  .default("true")
  .transform((value) => ["true", "1", "yes", "on"].includes(value.trim().toLowerCase()));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY: z.string().min(1, "S3_ACCESS_KEY is required"),
  S3_SECRET_KEY: z.string().min(1, "S3_SECRET_KEY is required"),
  S3_BUCKET: z.string().min(3).max(63).default("unyx-storage"),
  S3_FORCE_PATH_STYLE: booleanString,
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(3000),
});

export interface S3Config {
  endpoint: string;
  region: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  forcePathStyle: boolean;
}

export interface RateLimitConfig {
  max: number;
  windowMs: number;
}

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  host: string;
  port: number;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  databaseUrl: string;
  databasePoolMax: number;
  s3: S3Config;
  corsOrigins: string[];
  rateLimit: RateLimitConfig;
  readinessTimeoutMs: number;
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

  return {
    nodeEnv: raw.NODE_ENV,
    host: raw.HOST,
    port: raw.PORT,
    logLevel: raw.LOG_LEVEL,
    databaseUrl: raw.DATABASE_URL,
    databasePoolMax: raw.DATABASE_POOL_MAX,
    s3: {
      endpoint: raw.S3_ENDPOINT,
      region: raw.S3_REGION,
      accessKey: raw.S3_ACCESS_KEY,
      secretKey: raw.S3_SECRET_KEY,
      bucket: raw.S3_BUCKET,
      forcePathStyle: raw.S3_FORCE_PATH_STYLE,
    },
    corsOrigins,
    rateLimit: {
      max: raw.RATE_LIMIT_MAX,
      windowMs: raw.RATE_LIMIT_WINDOW_MS,
    },
    readinessTimeoutMs: raw.READINESS_TIMEOUT_MS,
  };
}
