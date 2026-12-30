"use client";

import {
  AlertTriangle,
  FolderKanban,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export function PageToolbar({
  description,
  children,
}: {
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 text-sm text-slate-500">{description}</div>
      {children ? (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}

export function LoadingPanel({ label = "Cargando información…" }: { label?: string }) {
  return (
    <Card>
      <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        {label}
      </CardContent>
    </Card>
  );
}

export function ErrorPanel({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="border-rose-200 bg-rose-50/50">
      <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-600">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="max-w-md">
          <p className="text-sm font-medium text-slate-900">
            No se pudo completar la operación
          </p>
          <p className="mt-1 text-sm text-slate-600">{message}</p>
        </div>
        {onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" />
            Reintentar
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function NoProjectState() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
          <FolderKanban className="h-5 w-5" />
        </div>
        <div className="max-w-md">
          <p className="text-sm font-medium text-slate-900">
            No tienes proyectos disponibles
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Tu cuenta no tiene membresías activas en ningún proyecto. Solicita
            acceso a un administrador de UNYX Storage para continuar.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

export function RestrictedNotice({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-amber-800">{message}</p>
      </div>
    </div>
  );
}
