import { NextResponse, type NextRequest } from "next/server";
import {
  API_INTERNAL_URL,
  REFRESH_COOKIE,
  clearSessionCookies,
  forgetRotatedSession,
  rejectCrossOrigin,
} from "@/lib/session";

export async function POST(request: NextRequest) {
  const csrf = rejectCrossOrigin(request);
  if (csrf) {
    return csrf;
  }

  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    forgetRotatedSession(refreshToken);
    try {
      await fetch(`${API_INTERNAL_URL}/api/v1/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        cache: "no-store",
      });
    } catch {
      // El cierre de sesión local continúa aunque la API no esté disponible.
    }
  }

  const response = NextResponse.json(
    { success: true, data: { logged_out: true } },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
  clearSessionCookies(response);
  return response;
}
