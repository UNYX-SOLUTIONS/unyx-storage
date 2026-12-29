import { performance } from "node:perf_hooks";
import {
  SERVICE_NAMES,
  type DependencyCheckResult,
  type ReadinessResponse,
  type StorageCheckResult,
} from "@unyx/shared";
import { createS3Client, headBucket } from "@unyx/storage-sdk";
import { Pool } from "pg";
import type { AppConfig } from "../config/env.js";

export type ReadinessChecker = () => Promise<ReadinessResponse>;

export interface ReadinessService {
  check: ReadinessChecker;
  close: () => Promise<void>;
}

function roundLatency(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeError(error: unknown, includeDetails: boolean): string | undefined {
  if (!includeDetails) {
    return undefined;
  }

  if (error instanceof AggregateError) {
    const nested = error.errors
      .map((inner) => sanitizeError(inner, true))
      .filter((message): message is string => Boolean(message));
    const combined = nested.join("; ") || error.message || error.name;
    return combined.slice(0, 300);
  }

  if (error instanceof Error) {
    const code =
      "code" in error && typeof error.code === "string" && error.code.length > 0
        ? `${error.code}: `
        : "";
    return `${code}${error.message || error.name}`.slice(0, 300);
  }

  return String(error).slice(0, 300);
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function createReadinessService(config: AppConfig): ReadinessService {
  const includeDetails = config.nodeEnv !== "production";
  const timeoutMs = config.readinessTimeoutMs;

  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
    idleTimeoutMillis: 10_000,
  });

  // Prevent an idle client error from becoming an unhandled EventEmitter error.
  pool.on("error", () => undefined);

  const s3Client = createS3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    accessKey: config.s3.accessKey,
    secretKey: config.s3.secretKey,
    forcePathStyle: config.s3.forcePathStyle,
  });

  async function checkDatabase(): Promise<DependencyCheckResult> {
    const startedAt = performance.now();

    try {
      await withTimeout(pool.query("SELECT 1"), timeoutMs, "Database readiness check");
      return {
        status: "up",
        latency_ms: roundLatency(performance.now() - startedAt),
      };
    } catch (error) {
      const message = sanitizeError(error, includeDetails);
      return {
        status: "down",
        latency_ms: roundLatency(performance.now() - startedAt),
        ...(message ? { error: message } : {}),
      };
    }
  }

  async function checkStorage(): Promise<StorageCheckResult> {
    const startedAt = performance.now();

    try {
      await withTimeout(
        headBucket(s3Client, config.s3.bucket, {
          abortSignal: AbortSignal.timeout(timeoutMs),
        }),
        timeoutMs,
        "Storage readiness check",
      );

      return {
        status: "up",
        latency_ms: roundLatency(performance.now() - startedAt),
        bucket: config.s3.bucket,
        endpoint: config.s3.endpoint,
      };
    } catch (error) {
      const message = sanitizeError(error, includeDetails);
      return {
        status: "down",
        latency_ms: roundLatency(performance.now() - startedAt),
        bucket: config.s3.bucket,
        endpoint: config.s3.endpoint,
        ...(message ? { error: message } : {}),
      };
    }
  }

  async function check(): Promise<ReadinessResponse> {
    const [database, storage] = await Promise.all([checkDatabase(), checkStorage()]);

    return {
      status:
        database.status === "up" && storage.status === "up" ? "ready" : "not_ready",
      service: SERVICE_NAMES.api,
      timestamp: new Date().toISOString(),
      checks: {
        database,
        storage,
      },
    };
  }

  async function close(): Promise<void> {
    s3Client.destroy();
    await pool.end();
  }

  return { check, close };
}
