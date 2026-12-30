"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  Database,
  FlaskConical,
  FolderOpen,
  HardDrive,
  ImageIcon,
  Sparkles,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FileThumbnail } from "@/components/file-thumbnail";
import {
  ErrorPanel,
  LoadingPanel,
  NoProjectState,
  PageToolbar,
  RestrictedNotice,
} from "@/components/page-state";
import { useActiveProject } from "@/components/project-provider";
import { useSession } from "@/components/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type {
  BackendStatus,
  Paginated,
  StorageStats,
  StoredFile,
} from "@/lib/types";
import {
  OPTIMIZATION_STATUS_LABELS,
  PROJECT_STATUS_LABELS,
  categoryLabel,
  formatBytes,
  formatDateTime,
  formatPercent,
} from "@/lib/utils";

function optimizationBadgeVariant(
  status: StoredFile["optimization_status"],
): "success" | "secondary" | "warning" | "destructive" | "default" {
  switch (status) {
    case "OPTIMIZED":
      return "success";
    case "NOT_REQUIRED":
      return "secondary";
    case "SKIPPED_NO_BENEFIT":
      return "default";
    case "FALLBACK_ORIGINAL":
    case "FAILED":
      return "warning";
    default:
      return "secondary";
  }
}

function ChartCard({
  title,
  description,
  data,
  color,
}: {
  title: string;
  description: string;
  data: Array<{ name: string; bytes: number; count: number }>;
  color: string;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="flex h-60 items-center justify-center text-sm text-slate-400">
            Sin datos para mostrar.
          </div>
        ) : mounted ? (
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
              >
                <CartesianGrid horizontal={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: "#64748b" }}
                  tickFormatter={(value: number) => formatBytes(value)}
                  stroke="#cbd5e1"
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={128}
                  tick={{ fontSize: 11, fill: "#475569" }}
                  stroke="#cbd5e1"
                />
                <Tooltip
                  formatter={(value) => [formatBytes(Number(value)), "Almacenado"]}
                  contentStyle={{
                    borderRadius: 10,
                    border: "1px solid #e2e8f0",
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="bytes" fill={color} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="h-60 w-full animate-pulse rounded-lg bg-slate-50" />
        )}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const { user } = useSession();
  const {
    activeProject,
    isLoading: projectLoading,
    error: projectError,
    refetchProjects,
  } = useActiveProject();
  const projectId = activeProject?.id ?? null;

  const statsQuery = useQuery({
    queryKey: ["stats", projectId],
    queryFn: () =>
      bffFetch<StorageStats>("/storage/stats", { projectId }),
    enabled: Boolean(projectId),
  });

  const recentFilesQuery = useQuery({
    queryKey: ["files", "recent", projectId],
    queryFn: () =>
      bffFetch<Paginated<StoredFile>>("/files?limit=6", { projectId }),
    enabled: Boolean(projectId),
  });

  const statusQuery = useQuery({
    queryKey: ["status"],
    queryFn: () => bffFetch<BackendStatus>("/status"),
    refetchInterval: 30_000,
  });

  if (projectLoading) {
    return <LoadingPanel label="Cargando proyectos y resumen…" />;
  }

  if (projectError) {
    return (
      <ErrorPanel
        message={getErrorMessage(projectError)}
        onRetry={() => void refetchProjects()}
      />
    );
  }

  if (!activeProject) {
    return <NoProjectState />;
  }

  const stats = statsQuery.data;
  const status = statusQuery.data;
  const recentFiles = recentFilesQuery.data?.items ?? [];

  const originalBytes = stats ? Number(stats.original_bytes) : 0;
  const netSavings = stats ? Number(stats.net_savings_bytes) : 0;
  const storedBytes = stats ? Number(stats.stored_bytes) : 0;
  const quotaBytes = stats?.quota_bytes ? Number(stats.quota_bytes) : null;
  const quotaPercent =
    quotaBytes && quotaBytes > 0
      ? Math.min(100, Math.max(0, (storedBytes / quotaBytes) * 100))
      : null;
  const savingsPercent =
    originalBytes > 0 ? (netSavings / originalBytes) * 100 : null;

  const categoryData = (stats?.by_category ?? []).map((item) => ({
    name: categoryLabel(item.category),
    bytes: Number(item.stored_bytes),
    count: item.file_count,
  }));
  const mimeData = (stats?.by_mime_type ?? []).map((item) => ({
    name: item.mime_type,
    bytes: Number(item.stored_bytes),
    count: item.file_count,
  }));

  const readinessStatus = status?.readiness?.status ?? null;
  const serviceOperational =
    Boolean(status?.reachable) && readinessStatus === "ready";
  const serviceLabel = !status
    ? "Consultando…"
    : !status.reachable
      ? "Sin conexión"
      : serviceOperational
        ? "Operativo"
        : "Revisar dependencias";

  return (
    <div>
      <PageToolbar
        description={
          <>
            Hola, <span className="font-medium text-slate-700">{user.name}</span>.
            Resumen operativo de <span className="font-medium text-slate-700">{activeProject.name}</span>.
          </>
        }
      >
        <Button asChild size="sm">
          <Link href="/upload">
            <Upload className="h-4 w-4" />
            Subir archivo
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href="/lab">
            <FlaskConical className="h-4 w-4" />
            Laboratorio
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link href="/files">
            Ver archivos
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </PageToolbar>

      {activeProject.status !== "ACTIVE" ? (
        <div className="mb-6">
          <RestrictedNotice
            title={`Proyecto ${PROJECT_STATUS_LABELS[activeProject.status] ?? activeProject.status}`}
            message="Las operaciones de escritura (subida, edición, laboratorio y nuevas API Keys) están bloqueadas. La lectura, descarga y estadísticas siguen disponibles."
          />
        </div>
      ) : null}

      {statsQuery.isError ? (
        <ErrorPanel
          message={getErrorMessage(statsQuery.error)}
          onRetry={() => void statsQuery.refetch()}
        />
      ) : statsQuery.isLoading || !stats ? (
        <LoadingPanel label="Calculando estadísticas reales…" />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardDescription className="font-medium text-slate-600">
                  Archivos almacenados
                </CardDescription>
                <FolderOpen className="h-4 w-4 text-blue-600" />
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold tracking-tight text-slate-900">
                  {stats.file_count.toLocaleString("es-EC")}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {stats.ready_file_count.toLocaleString("es-EC")} listos ·{" "}
                  {stats.optimized_file_count.toLocaleString("es-EC")} optimizados
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardDescription className="font-medium text-slate-600">
                  Almacenamiento usado
                </CardDescription>
                <HardDrive className="h-4 w-4 text-indigo-600" />
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold tracking-tight text-slate-900">
                  {formatBytes(stats.stored_bytes)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Cuota:{" "}
                  {stats.quota_bytes
                    ? formatBytes(stats.quota_bytes)
                    : "Sin límite definido"}
                </p>
                {quotaPercent !== null ? (
                  <div className="mt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={
                          quotaPercent >= 90
                            ? "h-full rounded-full bg-rose-500"
                            : quotaPercent >= 75
                              ? "h-full rounded-full bg-amber-500"
                              : "h-full rounded-full bg-blue-600"
                        }
                        style={{ width: `${quotaPercent}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {quotaPercent.toFixed(1)}% de la cuota utilizada
                    </p>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardDescription className="font-medium text-slate-600">
                  Ahorro neto
                </CardDescription>
                <Sparkles className="h-4 w-4 text-emerald-600" />
              </CardHeader>
              <CardContent>
                <p
                  className={
                    netSavings >= 0
                      ? "text-2xl font-semibold tracking-tight text-emerald-600"
                      : "text-2xl font-semibold tracking-tight text-amber-600"
                  }
                >
                  {formatBytes(stats.net_savings_bytes)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {formatPercent(savingsPercent)} frente a{" "}
                  {formatBytes(stats.original_bytes)} originales
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Principal {formatBytes(stats.primary_bytes)} · variantes{" "}
                  {formatBytes(stats.variant_bytes)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardDescription className="font-medium text-slate-600">
                  Estado del servicio
                </CardDescription>
                <Activity className="h-4 w-4 text-slate-500" />
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-2">
                  <span
                    className={
                      !status
                        ? "h-2.5 w-2.5 rounded-full bg-slate-300"
                        : serviceOperational
                          ? "h-2.5 w-2.5 rounded-full bg-emerald-500"
                          : "h-2.5 w-2.5 rounded-full bg-rose-500"
                    }
                  />
                  <p className="text-2xl font-semibold tracking-tight text-slate-900">
                    {serviceLabel}
                  </p>
                </div>
                <div className="mt-2 space-y-1 text-xs text-slate-500">
                  <p className="flex items-center gap-1.5">
                    <Database className="h-3.5 w-3.5" />
                    PostgreSQL:{" "}
                    {status?.readiness?.checks.database.status === "up" ? (
                      <span className="font-medium text-emerald-600">
                        disponible ({status.readiness.checks.database.latency_ms} ms)
                      </span>
                    ) : (
                      <span className="font-medium text-rose-600">
                        {statusQuery.isLoading
                          ? "consultando…"
                          : status?.reachable === false
                            ? "API no disponible"
                            : "no disponible"}
                      </span>
                    )}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5" />
                    Cloudflare R2:{" "}
                    {status?.readiness?.checks.storage.status === "up" ? (
                      <span className="font-medium text-emerald-600">
                        verificado
                      </span>
                    ) : (
                      <span className="font-medium text-amber-600">
                        {statusQuery.isLoading
                          ? "consultando…"
                          : status?.reachable === false
                            ? "sin verificar"
                            : (status?.readiness?.checks.storage.status ??
                              "sin verificar")}
                      </span>
                    )}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="mt-6 grid gap-4 xl:grid-cols-2">
            <ChartCard
              title="Almacenamiento por categoría"
              description="Bytes físicos almacenados (principal + variantes retenidas)."
              data={categoryData}
              color="#2563eb"
            />
            <ChartCard
              title="Almacenamiento por tipo MIME"
              description="Distribución real de los objetos almacenados en el proyecto."
              data={mimeData}
              color="#0d9488"
            />
          </div>
        </>
      )}

      <Card className="mt-6">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Archivos recientes</CardTitle>
            <CardDescription>
              Últimos archivos registrados en {activeProject.name}.
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/files">Ver todos</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {recentFilesQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-slate-500">
              Cargando archivos recientes…
            </div>
          ) : recentFilesQuery.isError ? (
            <div className="py-6 text-sm text-rose-600">
              {getErrorMessage(recentFilesQuery.error)}
            </div>
          ) : recentFiles.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <FolderOpen className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Aún no hay archivos en este proyecto
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Sube el primer archivo para comenzar a medir el
                  almacenamiento.
                </p>
              </div>
              <Button asChild size="sm">
                <Link href="/upload">
                  <Upload className="h-4 w-4" />
                  Subir archivo
                </Link>
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentFiles.map((file) => (
                <li
                  key={file.id}
                  className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <FileThumbnail
                      fileId={file.id}
                      filename={file.original_filename}
                      mimeType={file.mime_type}
                      projectId={projectId}
                      status={file.status}
                      hasThumbnail={file.variants.some(
                        (variant) => variant.variant_type === "THUMBNAIL",
                      )}
                    />
                    <div className="min-w-0">
                      <Link
                        href={`/files/${file.id}`}
                        className="block truncate text-sm font-medium text-slate-900 hover:text-blue-700"
                      >
                        {file.original_filename}
                      </Link>
                      <p className="mt-0.5 truncate text-xs text-slate-500">
                        {categoryLabel(file.category)} ·{" "}
                        {formatDateTime(file.created_at)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge
                      variant={optimizationBadgeVariant(file.optimization_status)}
                    >
                      {OPTIMIZATION_STATUS_LABELS[file.optimization_status] ??
                        file.optimization_status}
                    </Badge>
                    <span className="w-20 text-right text-xs font-medium text-slate-600">
                      {formatBytes(file.stored_size_bytes)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
