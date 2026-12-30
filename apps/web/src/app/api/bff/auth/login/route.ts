import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  API_INTERNAL_URL,
  errorResponse,
  rejectCrossOrigin,
  setSessionCookies,
} from "@/lib/session";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256),
});

interface BackendAuthResponse {
  success?: boolean;
  data?: {
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    user: unknown;
  };
  error?: { code?: string; message?: string; request_id?: string };
}

export async function POST(request: NextRequest) {
  const csrf = rejectCrossOrigin(request);
  if (csrf) {
    return csrf;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "El cuerpo de la solicitud no es JSON válido.");
  }

  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      "Ingresa un correo electrónico y una contraseña válidos.",
    );
  }

  let backendResponse: Response;
  try {
    backendResponse = await fetch(`${API_INTERNAL_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
    });
  } catch {
    return errorResponse(
      502,
      "AUTH_BACKEND_UNAVAILABLE",
      "No se pudo conectar con el servicio de autenticación.",
    );
  }

  let payload: BackendAuthResponse | null = null;
  try {
    payload = (await backendResponse.json()) as BackendAuthResponse;
  } catch {
    payload = null;
  }

  if (!backendResponse.ok || !payload?.success || !payload.data) {
    const status = backendResponse.ok ? 502 : backendResponse.status;
    const response = NextResponse.json(
      {
        success: false,
        error: {
          code: payload?.error?.code ?? "AUTH_FAILED",
          message:
            payload?.error?.message ??
            "No se pudo iniciar sesión. Intenta nuevamente.",
          ...(payload?.error?.request_id
            ? { request_id: payload.error.request_id }
            : {}),
        },
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
    return response;
  }

  const auth = payload.data;
  const response = NextResponse.json(
    {
      success: true,
      data: {
        user: auth.user,
        token_type: auth.token_type,
        expires_in: auth.expires_in,
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );

  setSessionCookies(response, {
    access_token: auth.access_token,
    refresh_token: auth.refresh_token,
    expires_in: auth.expires_in,
  });

  return response;
}
