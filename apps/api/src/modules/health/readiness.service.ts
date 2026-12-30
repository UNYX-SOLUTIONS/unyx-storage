import { performance } from "node:perf_hooks";
import type { PrismaClient } from "@prisma/client";
import {
  SERVICE_NAMES,
  type DependencyCheckResult,
  type ReadinessResponse,
  type StorageIntegrationCheck,
} from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { createPrismaClient } from "../../config/prisma.js";
import {
  createStorageProvider,
  type StorageProvider,
} from "../../providers/storage/index.js";
import { sanitizeLogString } from "../../utils/log-sanitizer.js";

export type ReadinessChecker = () => Promise<ReadinessResponse>;

export interface ReadinessService {
  check: ReadinessChecker;
  close: () => Promise<void>;
}

export interface CreateReadinessServiceOptions {
  storageProvider?: StorageProvider;
  storageCacheTtlMs?: number;
  prisma?: PrismaClient;
}

export interface CachedStorageCheckOptions {
  timeoutMs: number;
  cacheTtlMs: number;
  includeDetails: boolean;
}

const STORAGE_READINESS_PREFIX = "tests/readiness/";

function roundLatency(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeError(
  error: unknown,
  includeDetails: boolean,
): string | undefined {
  if (!includeDetails) {
    return undefined;
  }

  let rawMessage: string;

  if (error instanceof AggregateError) {
    const nested = error.errors
      .map((inner) => sanitizeError(inner, true))
      .filter((message): message is string => Boolean(message));
    rawMessage = nested.join("; ") || error.message || error.name;
  } else if (error instanceof Error) {
    const code =
      "code" in error && typeof error.code === "string" && error.code.length > 0
        ? `${error.code}: `
        : "";
    rawMessage = `${code}${error.message || error.name}`;
  } else {
    rawMessage = String(error);
  }

  return sanitizeLogString(rawMessage).slice(0, 300);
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

/**
 * Comprobación de bajo costo y solo lectura contra el almacenamiento:
 * ListObjectsV2 con MaxKeys=1 sobre un prefijo reservado. No crea ni modifica
 * objetos y no usa operaciones administrativas. El resultado se cachea
 * brevemente para evitar consultar R2 en cada /ready.
 */
export function createCachedStorageCheck(
  provider: StorageProvider,
  options: CachedStorageCheckOptions,
): () => Promise<StorageIntegrationCheck> {
  let cached:
    | { expiresAt: number; result: StorageIntegrationCheck }
    | undefined;
  let inflight: Promise<StorageIntegrationCheck> | undefined;

  async function perform(): Promise<StorageIntegrationCheck> {
    const startedAt = performance.now();

    try {
      await provider.list({
        prefix: STORAGE_READINESS_PREFIX,
        maxKeys: 1,
        abortSignal: AbortSignal.timeout(options.timeoutMs),
      });

      return {
        provider: provider.name,
        status: "up",
        integration_status: "integrated",
        verified: true,
        required: true,
        latency_ms: roundLatency(performance.now() - startedAt),
        message: "Storage connectivity check succeeded.",
      };
    } catch (error) {
      const message = sanitizeError(error, options.includeDetails);
      return {
        provider: provider.name,
        status: "down",
        integration_status: "integrated",
        verified: false,
        required: true,
        latency_ms: roundLatency(performance.now() - startedAt),
        message: "Storage connectivity check failed.",
        ...(message ? { error: message } : {}),
      };
    }
  }

  return async () => {
    const now = Date.now();

    if (options.cacheTtlMs > 0 && cached && now < cached.expiresAt) {
      return cached.result;
    }

    if (inflight) {
      return inflight;
    }

    const promise = perform()
      .then((result) => {
        if (options.cacheTtlMs > 0) {
          cached = {
            expiresAt: Date.now() + options.cacheTtlMs,
            result,
          };
        }
        return result;
      })
      .finally(() => {
        inflight = undefined;
      });

    inflight = promise;
    return promise;
  };
}

export function createReadinessService(
  config: AppConfig,
  options: CreateReadinessServiceOptions = {},
): ReadinessService {
  const includeDetails = config.nodeEnv !== "production";
  const timeoutMs = config.readinessTimeoutMs;
  const ownsProvider = options.storageProvider === undefined;
  const provider = options.storageProvider ?? createStorageProvider(config);
  const ownsPrisma = options.prisma === undefined;
  const prisma = options.prisma ?? createPrismaClient(config);

  const checkStorage = createCachedStorageCheck(provider, {
    timeoutMs,
    cacheTtlMs: options.storageCacheTtlMs ?? config.readinessCacheTtlMs,
    includeDetails,
  });

  async function checkDatabase(): Promise<DependencyCheckResult> {
    const startedAt = performance.now();

    try {
      await withTimeout(
        prisma.$queryRaw`SELECT 1`,
        timeoutMs,
        "Database readiness check",
      );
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

  async function check(): Promise<ReadinessResponse> {
    const [database, storage] = await Promise.all([
      checkDatabase(),
      checkStorage(),
    ]);

    return {
      status:
        database.status === "up" && storage.status === "up"
          ? "ready"
          : "not_ready",
      service: SERVICE_NAMES.api,
      timestamp: new Date().toISOString(),
      checks: {
        database,
        storage,
      },
    };
  }

  async function close(): Promise<void> {
    if (ownsPrisma) {
      await prisma.$disconnect();
    }
    if (ownsProvider) {
      provider.destroy?.();
    }
  }

  return { check, close };
}
