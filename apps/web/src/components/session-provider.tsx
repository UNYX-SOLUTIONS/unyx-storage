"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, LogOut, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { ApiClientError, bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { User } from "@/lib/types";

interface SessionContextValue {
  user: User;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession debe usarse dentro de SessionProvider.");
  }
  return context;
}

function FullScreenMessage({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 text-blue-600">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
        <h1 className="text-base font-semibold text-slate-900">{title}</h1>
        {description ? (
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        ) : null}
        {children ? <div className="mt-4">{children}</div> : null}
      </div>
    </div>
  );
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const sessionQuery = useQuery({
    queryKey: ["session"],
    queryFn: () => bffFetch<{ user: User }>("/auth/me"),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => {
      if (error instanceof ApiClientError && [401, 403].includes(error.status)) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const error = sessionQuery.error;
  const isAuthError =
    error instanceof ApiClientError && (error.status === 401 || error.status === 403);

  useEffect(() => {
    if (isAuthError) {
      queryClient.removeQueries({ queryKey: ["session"] });
      router.replace("/login");
    }
  }, [isAuthError, queryClient, router]);

  const logout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await bffFetch("/auth/logout", { method: "POST" });
    } catch {
      // La limpieza local y la redirección continúan aunque falle la API.
    } finally {
      queryClient.clear();
      setLoggingOut(false);
      router.replace("/login");
    }
  }, [queryClient, router]);

  const value = useMemo<SessionContextValue | null>(
    () =>
      sessionQuery.data?.user
        ? { user: sessionQuery.data.user, logout }
        : null,
    [sessionQuery.data?.user, logout],
  );

  if (sessionQuery.isLoading) {
    return (
      <FullScreenMessage
        title="Verificando sesión"
        description="Validando tu acceso al panel administrativo…"
      />
    );
  }

  if (isAuthError) {
    return (
      <FullScreenMessage
        title="Redirigiendo al inicio de sesión"
        description="Tu sesión expiró o no es válida."
      />
    );
  }

  if (error || !value) {
    return (
      <FullScreenMessage
        title="No se pudo cargar la sesión"
        description={getErrorMessage(error)}
      >
        <div className="flex justify-center gap-2">
          <Button
            variant="outline"
            onClick={() => void sessionQuery.refetch()}
            disabled={sessionQuery.isFetching}
          >
            {sessionQuery.isFetching ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <AlertTriangle className="h-4 w-4" />
            )}
            Reintentar
          </Button>
          <Button
            variant="ghost"
            onClick={() => void logout()}
            disabled={loggingOut}
          >
            <LogOut className="h-4 w-4" />
            Cerrar sesión
          </Button>
        </div>
      </FullScreenMessage>
    );
  }

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
