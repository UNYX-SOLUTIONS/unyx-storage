import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

export const ACCESS_COOKIE = "unyx_access";
export const REFRESH_COOKIE = "unyx_refresh";

export const API_INTERNAL_URL = (
  process.env.API_INTERNAL_URL ?? "http://localhost:4000"
).replace(/\/+$/, "");

export const REFRESH_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export function cookieSecure(): boolean {
  return process.env.COOKIE_SECURE === "true";
}

export function setSessionCookies(
  response: NextResponse,
  tokens: TokenPair,
): void {
  const secure = cookieSecure();
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: tokens.access_token,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: Math.max(60, tokens.expires_in),
  });
  response.cookies.set({
    name: REFRESH_COOKIE,
    value: tokens.refresh_token,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/api/bff",
    maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookies(response: NextResponse): void {
  const secure = cookieSecure();
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set({
    name: REFRESH_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/api/bff",
    maxAge: 0,
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  options: { clearCookies?: boolean } = {},
): NextResponse {
  const response = NextResponse.json(
    { success: false, error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
  if (options.clearCookies) {
    clearSessionCookies(response);
  }
  return response;
}

function firstHeaderValue(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const first = value.split(",")[0]?.trim();
  return first && first.length > 0 ? first : null;
}

/**
 * Defensa CSRF complementaria a SameSite=Lax: rechaza mutaciones cuyo Origin
 * no coincida con el origen público del panel. Se usan Host y los encabezados
 * de proxy (X-Forwarded-Host / X-Forwarded-Proto) porque request.url puede
 * reflejar la dirección interna del servidor Next.js detrás del proxy inverso.
 * Los clientes sin Origin (cURL, pruebas servidor-a-servidor con cookies)
 * siguen permitidos.
 */
export function rejectCrossOrigin(request: Request): NextResponse | null {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    return null;
  }

  try {
    const originUrl = new URL(origin);
    const host =
      firstHeaderValue(request.headers.get("x-forwarded-host")) ??
      firstHeaderValue(request.headers.get("host")) ??
      new URL(request.url).host;
    const forwardedProto = firstHeaderValue(
      request.headers.get("x-forwarded-proto"),
    );
    const protocol = forwardedProto
      ? `${forwardedProto.replace(/:$/, "")}:`
      : new URL(request.url).protocol;
    const expectedOrigin = `${protocol}//${host}`;
    if (originUrl.origin !== expectedOrigin) {
      return errorResponse(
        403,
        "CSRF_REJECTED",
        "Origen no permitido para operaciones del panel.",
      );
    }
  } catch {
    return errorResponse(403, "CSRF_REJECTED", "Origen inválido.");
  }

  return null;
}

async function refreshBackendSession(
  refreshToken: string,
): Promise<TokenPair | null> {
  try {
    const response = await fetch(`${API_INTERNAL_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as {
      success?: boolean;
      data?: TokenPair;
    };
    if (!payload.success || !payload.data?.access_token || !payload.data?.refresh_token) {
      return null;
    }
    return payload.data;
  } catch {
    return null;
  }
}

const REFRESH_REUSE_GRACE_MS = 60_000;
const MAX_RECENT_ROTATIONS = 100;

const inFlightRefreshes = new Map<string, Promise<TokenPair | null>>();
const recentRotations = new Map<
  string,
  { tokens: TokenPair; expiresAt: number }
>();

function refreshKey(refreshToken: string): string {
  return createHash("sha256").update(refreshToken).digest("hex");
}

function pruneRotations(now: number): void {
  for (const [key, entry] of recentRotations) {
    if (entry.expiresAt <= now) {
      recentRotations.delete(key);
    }
  }
  while (recentRotations.size > MAX_RECENT_ROTATIONS) {
    const oldestKey = recentRotations.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    recentRotations.delete(oldestKey);
  }
}

/**
 * Rotación de refresh token con deduplicación por proceso: varias peticiones
 * concurrentes del panel que reciben 401 comparten una sola llamada a la API.
 * Además se conserva brevemente el resultado para peticiones que aún traen el
 * token anterior (ya rotado) en su cookie.
 */
export async function rotateBackendSession(
  refreshToken: string,
): Promise<TokenPair | null> {
  const key = refreshKey(refreshToken);
  const now = Date.now();
  const recent = recentRotations.get(key);
  if (recent && recent.expiresAt > now) {
    return recent.tokens;
  }

  const existing = inFlightRefreshes.get(key);
  if (existing) {
    return existing;
  }

  const pending = refreshBackendSession(refreshToken)
    .then((tokens) => {
      if (tokens) {
        const timestamp = Date.now();
        pruneRotations(timestamp);
        recentRotations.set(key, {
          tokens,
          expiresAt: timestamp + REFRESH_REUSE_GRACE_MS,
        });
      }
      return tokens;
    })
    .finally(() => {
      inFlightRefreshes.delete(key);
    });

  inFlightRefreshes.set(key, pending);
  return pending;
}

export function forgetRotatedSession(refreshToken: string): void {
  recentRotations.delete(refreshKey(refreshToken));
}
