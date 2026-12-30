import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, API_INTERNAL_URL, REFRESH_COOKIE } from "@/lib/session";

interface HealthPayload {
  status?: string;
  service?: string;
  version?: string;
}

interface ReadinessPayload {
  status?: "ready" | "not_ready";
  service?: string;
  timestamp?: string;
  checks?: {
    database?: { status?: "up" | "down"; latency_ms?: number; error?: string };
    storage?: {
      provider?: string;
      status?: "up" | "down" | "not_verified";
      integration_status?: string;
      verified?: boolean;
      required?: boolean;
      message?: string;
      latency_ms?: number;
      error?: string;
    };
  };
}

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_INTERNAL_URL}${path}`, {
      cache: "no-store",
    });
    try {
      return (await response.json()) as T;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const hasSession = Boolean(
    request.cookies.get(ACCESS_COOKIE)?.value ??
      request.cookies.get(REFRESH_COOKIE)?.value,
  );
  if (!hasSession) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "SESSION_REQUIRED", message: "Sesión requerida." },
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const [health, readiness] = await Promise.all([
    fetchJson<HealthPayload>("/health"),
    fetchJson<ReadinessPayload>("/ready"),
  ]);

  const reachable = Boolean(health || readiness);
  const data = {
    reachable,
    health: health?.status === "ok"
      ? {
          status: health.status,
          service: health.service ?? "unyx-storage-api",
          version: health.version ?? "unknown",
        }
      : null,
    readiness: readiness?.checks
      ? {
          status: readiness.status === "ready" ? "ready" : "not_ready",
          timestamp: readiness.timestamp ?? new Date().toISOString(),
          checks: {
            database: {
              status: readiness.checks.database?.status === "up" ? "up" : "down",
              latency_ms: Number(readiness.checks.database?.latency_ms ?? 0),
              ...(readiness.checks.database?.error
                ? { error: readiness.checks.database.error }
                : {}),
            },
            storage: {
              provider: readiness.checks.storage?.provider ?? "unknown",
              status:
                readiness.checks.storage?.status === "up"
                  ? "up"
                  : readiness.checks.storage?.status === "down"
                    ? "down"
                    : "not_verified",
              integration_status:
                readiness.checks.storage?.integration_status ?? "unknown",
              verified: Boolean(readiness.checks.storage?.verified),
              required: Boolean(readiness.checks.storage?.required),
              message: readiness.checks.storage?.message ?? "",
              ...(readiness.checks.storage?.latency_ms !== undefined
                ? { latency_ms: readiness.checks.storage.latency_ms }
                : {}),
              ...(readiness.checks.storage?.error
                ? { error: readiness.checks.storage.error }
                : {}),
            },
          },
        }
      : null,
  };

  return NextResponse.json(
    { success: true, data },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
