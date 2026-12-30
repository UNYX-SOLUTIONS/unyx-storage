import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  API_INTERNAL_URL,
  REFRESH_COOKIE,
  errorResponse,
  rejectCrossOrigin,
  rotateBackendSession,
  setSessionCookies,
  type TokenPair,
} from "@/lib/session";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ path?: string[] }>;
}

const PASS_THROUGH_RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "content-length",
  "cache-control",
  "x-request-id",
  "x-unyx-sha256",
  "idempotency-replayed",
];

const PASS_THROUGH_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "if-none-match",
  "x-project-id",
  "idempotency-key",
];

function buildBackendUrl(path: string[], search: string): string | null {
  if (path.length === 0) {
    return null;
  }
  const encoded: string[] = [];
  for (const segment of path) {
    if (!segment || segment === "." || segment === "..") {
      return null;
    }
    encoded.push(encodeURIComponent(segment));
  }
  return `${API_INTERNAL_URL}/api/v1/${encoded.join("/")}${search}`;
}

async function forwardResponse(
  backend: Response,
  refreshedTokens?: TokenPair,
): Promise<NextResponse> {
  const headers = new Headers();
  for (const name of PASS_THROUGH_RESPONSE_HEADERS) {
    const value = backend.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  if (!headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }

  const response = new NextResponse(backend.body, {
    status: backend.status,
    headers,
  });
  if (refreshedTokens) {
    setSessionCookies(response, refreshedTokens);
  }
  return response;
}

function buildRequestHeaders(
  request: NextRequest,
  accessToken: string,
): Headers {
  const headers = new Headers();
  headers.set("Authorization", `Bearer ${accessToken}`);
  for (const name of PASS_THROUGH_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return headers;
}

async function handle(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const csrf = rejectCrossOrigin(request);
  if (csrf) {
    return csrf;
  }

  const { path = [] } = await context.params;
  if (path[0] === "auth" && ["login", "logout", "refresh"].includes(path[1] ?? "")) {
    return errorResponse(404, "NOT_FOUND", "Ruta no encontrada.");
  }

  const backendUrl = buildBackendUrl(path, request.nextUrl.search);
  if (!backendUrl) {
    return errorResponse(404, "NOT_FOUND", "Ruta no encontrada.");
  }

  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!accessToken && !refreshToken) {
    return errorResponse(401, "SESSION_REQUIRED", "Sesión requerida.");
  }

  const method = request.method.toUpperCase();
  let body: ArrayBuffer | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const raw = await request.arrayBuffer();
    if (raw.byteLength > 0) {
      body = raw;
    }
  }

  const callBackend = async (token: string): Promise<Response> => {
    return fetch(backendUrl, {
      method,
      headers: buildRequestHeaders(request, token),
      body: body && body.byteLength > 0 ? body : undefined,
      cache: "no-store",
      redirect: "manual",
    });
  };

  try {
    let backendResponse: Response | undefined;
    if (accessToken) {
      backendResponse = await callBackend(accessToken);
    }

    const needsRefresh = !backendResponse || backendResponse.status === 401;
    if (!needsRefresh && backendResponse) {
      return await forwardResponse(backendResponse);
    }

    if (!refreshToken) {
      if (backendResponse) {
        return await forwardResponse(backendResponse);
      }
      return errorResponse(401, "SESSION_REQUIRED", "Sesión requerida.");
    }

    const refreshed = await rotateBackendSession(refreshToken);
    if (!refreshed) {
      return errorResponse(
        401,
        "SESSION_EXPIRED",
        "Tu sesión expiró. Inicia sesión nuevamente.",
        { clearCookies: true },
      );
    }

    const retried = await callBackend(refreshed.access_token);
    if (retried.status === 401) {
      return errorResponse(
        401,
        "SESSION_EXPIRED",
        "Tu sesión expiró. Inicia sesión nuevamente.",
        { clearCookies: true },
      );
    }

    return await forwardResponse(retried, refreshed);
  } catch {
    return errorResponse(
      502,
      "API_UNAVAILABLE",
      "No se pudo conectar con la API de UNYX Storage.",
    );
  }
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
