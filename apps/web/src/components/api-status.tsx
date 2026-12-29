"use client";

import type { HealthResponse, ReadinessResponse } from "@unyx/shared";
import { Check, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

type CheckStatus = "loading" | "ok" | "down" | "unknown";

interface StatusItem {
  status: CheckStatus;
  detail: string;
}

interface StatusState {
  loading: boolean;
  api: StatusItem;
  database: StatusItem;
  storage: StatusItem;
  lastChecked: string | null;
}

const initialState: StatusState = {
  loading: true,
  api: { status: "loading", detail: "Consultando /health" },
  database: { status: "loading", detail: "Consultando /ready" },
  storage: { status: "loading", detail: "Consultando /ready" },
  lastChecked: null,
};

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === "loading") {
    return (
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-400"
      />
    );
  }

  if (status === "ok") {
    return <Check aria-hidden="true" className="h-5 w-5 text-emerald-400" />;
  }

  if (status === "down") {
    return <X aria-hidden="true" className="h-5 w-5 text-rose-400" />;
  }

  return <span aria-hidden="true" className="h-2 w-2 rounded-full bg-slate-500" />;
}

function StatusCard({
  label,
  endpoint,
  item,
}: {
  label: string;
  endpoint: string;
  item: StatusItem;
}) {
  const badgeStyles: Record<CheckStatus, string> = {
    loading: "bg-cyan-500/10 text-cyan-300 ring-cyan-500/30",
    ok: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30",
    down: "bg-rose-500/10 text-rose-300 ring-rose-500/30",
    unknown: "bg-slate-500/10 text-slate-400 ring-slate-500/30",
  };

  const badgeLabel: Record<CheckStatus, string> = {
    loading: "Verificando",
    ok: "Operativo",
    down: "No disponible",
    unknown: "Sin datos",
  };

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 backdrop-blur">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-300">{label}</p>
          <p className="mt-1 font-mono text-xs text-slate-500">{endpoint}</p>
        </div>
        <StatusIcon status={item.status} />
      </div>
      <div className="mt-5 flex items-center justify-between gap-3">
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${badgeStyles[item.status]}`}
        >
          {badgeLabel[item.status]}
        </span>
        <span className="truncate text-right text-xs text-slate-500" title={item.detail}>
          {item.detail}
        </span>
      </div>
    </div>
  );
}

export function ApiStatus() {
  const [state, setState] = useState<StatusState>(initialState);

  const refresh = useCallback(async () => {
    setState((current) => ({
      ...current,
      loading: true,
      api: { status: "loading", detail: "Consultando /health" },
      database: { status: "loading", detail: "Consultando /ready" },
      storage: { status: "loading", detail: "Consultando /ready" },
    }));

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);

    try {
      const [healthResponse, readyResponse] = await Promise.all([
        fetch(`${API_URL}/health`, { cache: "no-store", signal: controller.signal }),
        fetch(`${API_URL}/ready`, { cache: "no-store", signal: controller.signal }),
      ]);

      const health = (await healthResponse
        .json()
        .catch(() => null)) as Partial<HealthResponse> | null;
      const ready = (await readyResponse
        .json()
        .catch(() => null)) as Partial<ReadinessResponse> | null;

      const apiOk = healthResponse.ok && health?.status === "ok";
      const databaseUp = ready?.checks?.database?.status === "up";
      const storageUp = ready?.checks?.storage?.status === "up";
      const databaseError = ready?.checks?.database?.error;
      const storageError = ready?.checks?.storage?.error;

      setState({
        loading: false,
        api: {
          status: apiOk ? "ok" : "down",
          detail: apiOk
            ? `${health?.service ?? "unyx-storage-api"} v${health?.version ?? "?"}`
            : `HTTP ${healthResponse.status}`,
        },
        database: {
          status: databaseUp ? "ok" : "down",
          detail: databaseUp
            ? `${ready?.checks?.database?.latency_ms ?? 0} ms`
            : (databaseError ?? `HTTP ${readyResponse.status}`),
        },
        storage: {
          status: storageUp ? "ok" : "down",
          detail: storageUp
            ? `${ready?.checks?.storage?.latency_ms ?? 0} ms · ${ready?.checks?.storage?.bucket ?? ""}`
            : (storageError ?? `HTTP ${readyResponse.status}`),
        },
        lastChecked: new Date().toLocaleTimeString("es-ES"),
      });
    } catch {
      setState({
        loading: false,
        api: {
          status: "down",
          detail: "No se pudo conectar con la API",
        },
        database: { status: "unknown", detail: "Sin conexión con la API" },
        storage: { status: "unknown", detail: "Sin conexión con la API" },
        lastChecked: new Date().toLocaleTimeString("es-ES"),
      });
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          {state.lastChecked
            ? `Última verificación: ${state.lastChecked}`
            : "Verificando servicios..."}
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={state.loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw
            aria-hidden="true"
            className={`h-4 w-4 ${state.loading ? "animate-spin" : ""}`}
          />
          Actualizar
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <StatusCard label="API REST" endpoint="GET /health" item={state.api} />
        <StatusCard label="PostgreSQL" endpoint="SELECT 1" item={state.database} />
        <StatusCard
          label="Almacenamiento S3"
          endpoint="HeadBucket"
          item={state.storage}
        />
      </div>
    </div>
  );
}
