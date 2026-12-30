"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FolderOpen,
  Loader2,
  Search,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FileThumbnail } from "@/components/file-thumbnail";
import {
  ErrorPanel,
  LoadingPanel,
  NoProjectState,
  PageToolbar,
} from "@/components/page-state";
import { useActiveProject } from "@/components/project-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  bffFetch,
  bffFetchBlob,
  triggerBlobDownload,
} from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { Paginated, StoredFile } from "@/lib/types";
import {
  CATEGORY_LABELS,
  OPTIMIZATION_STATUS_LABELS,
  STATUS_LABELS,
  categoryLabel,
  formatBytes,
  formatDateTime,
} from "@/lib/utils";

const PAGE_LIMIT = 15;

function fileStatusVariant(
  status: StoredFile["status"],
): "success" | "warning" | "destructive" | "secondary" {
  switch (status) {
    case "READY":
      return "success";
    case "PENDING":
    case "DELETING":
      return "warning";
    case "FAILED":
      return "destructive";
    default:
      return "secondary";
  }
}

function optimizationVariant(
  status: StoredFile["optimization_status"],
): "success" | "secondary" | "warning" | "default" {
  switch (status) {
    case "OPTIMIZED":
      return "success";
    case "NOT_REQUIRED":
      return "secondary";
    case "SKIPPED_NO_BENEFIT":
      return "default";
    default:
      return "warning";
  }
}

export default function FilesPage() {
  const {
    activeProject,
    isLoading: projectLoading,
    error: projectError,
    refetchProjects,
  } = useActiveProject();
  const projectId = activeProject?.id ?? null;

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [projectId]);

  const filesQuery = useQuery({
    queryKey: ["files", projectId, page, debouncedSearch, category, status],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_LIMIT),
      });
      if (debouncedSearch) {
        params.set("search", debouncedSearch);
      }
      if (category) {
        params.set("category", category);
      }
      if (status) {
        params.set("status", status);
      }
      return bffFetch<Paginated<StoredFile>>(`/files?${params.toString()}`, {
        projectId,
      });
    },
    enabled: Boolean(projectId),
    placeholderData: (previous) => previous,
  });

  const handleDownload = async (file: StoredFile) => {
    if (downloadingId) {
      return;
    }
    setDownloadingId(file.id);
    try {
      const result = await bffFetchBlob(
        `/files/${file.id}/download?representation=primary`,
        { projectId },
      );
      triggerBlobDownload(result.blob, result.filename ?? file.original_filename);
      toast.success("Descarga iniciada.");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setDownloadingId(null);
    }
  };

  const hasFilters = Boolean(
    searchInput.trim() || category || status,
  );

  if (projectLoading) {
    return <LoadingPanel label="Cargando archivos del proyecto…" />;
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

  const files = filesQuery.data?.items ?? [];
  const pagination = filesQuery.data?.pagination;
  const totalPages = Math.max(pagination?.total_pages ?? 1, 1);

  return (
    <div>
      <PageToolbar
        description={
          <>
            Explora los archivos almacenados en{" "}
            <span className="font-medium text-slate-700">{activeProject.name}</span>.
            Busca por nombre y filtra por categoría o estado.
          </>
        }
      >
        <Button asChild size="sm">
          <Link href="/upload">
            <Upload className="h-4 w-4" />
            Subir archivo
          </Link>
        </Button>
      </PageToolbar>

      <Card className="mb-5">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nombre de archivo…"
              className="pl-9"
              aria-label="Buscar archivos"
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Select
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                setPage(1);
              }}
              aria-label="Filtrar por categoría"
              className="sm:w-52"
            >
              <option value="">Todas las categorías</option>
              {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              aria-label="Filtrar por estado"
              className="sm:w-40"
            >
              <option value="">Todos los estados</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {hasFilters ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setSearchInput("");
                  setCategory("");
                  setStatus("");
                  setPage(1);
                }}
              >
                <X className="h-4 w-4" />
                Limpiar
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {filesQuery.isError ? (
        <ErrorPanel
          message={getErrorMessage(filesQuery.error)}
          onRetry={() => void filesQuery.refetch()}
        />
      ) : filesQuery.isLoading ? (
        <LoadingPanel label="Cargando archivos…" />
      ) : files.length === 0 ? (
        <Card>
          <CardHeader className="sr-only">
            <CardTitle>Lista de archivos</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <FolderOpen className="h-5 w-5" />
            </div>
            <div className="max-w-md">
              <p className="text-sm font-medium text-slate-900">
                {hasFilters
                  ? "No se encontraron archivos con esos filtros"
                  : "Aún no hay archivos en este proyecto"}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {hasFilters
                  ? "Prueba con otro término de búsqueda o limpia los filtros."
                  : "Sube el primer archivo para comenzar a almacenar y optimizar."}
              </p>
            </div>
            {hasFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearchInput("");
                  setCategory("");
                  setStatus("");
                  setPage(1);
                }}
              >
                Limpiar filtros
              </Button>
            ) : (
              <Button asChild size="sm">
                <Link href="/upload">
                  <Upload className="h-4 w-4" />
                  Subir archivo
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Archivo</TableHead>
                  <TableHead className="hidden md:table-cell">Categoría</TableHead>
                  <TableHead className="hidden lg:table-cell">Tipo</TableHead>
                  <TableHead>Tamaño</TableHead>
                  <TableHead className="hidden xl:table-cell">Optimización</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="hidden lg:table-cell">Creado</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {files.map((file) => (
                  <TableRow key={file.id}>
                    <TableCell>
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
                        <div className="min-w-0 max-w-[260px]">
                          <Link
                            href={`/files/${file.id}`}
                            className="block truncate text-sm font-medium text-slate-900 hover:text-blue-700"
                          >
                            {file.original_filename}
                          </Link>
                          <p className="mt-0.5 truncate text-xs text-slate-400">
                            {categoryLabel(file.category)} ·{" "}
                            {file.mime_type}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <span className="text-sm text-slate-600">
                        {categoryLabel(file.category)}
                      </span>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <span className="font-mono text-xs text-slate-500">
                        {file.extension}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="text-sm font-medium text-slate-800">
                        {formatBytes(file.stored_size_bytes)}
                      </div>
                      <div className="text-xs text-slate-400">
                        orig. {formatBytes(file.original_size_bytes)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden xl:table-cell">
                      <Badge variant={optimizationVariant(file.optimization_status)}>
                        {OPTIMIZATION_STATUS_LABELS[file.optimization_status] ??
                          file.optimization_status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={fileStatusVariant(file.status)}>
                        {STATUS_LABELS[file.status] ?? file.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <span className="text-xs text-slate-500">
                        {formatDateTime(file.created_at)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button asChild variant="ghost" size="icon" title="Ver detalle">
                          <Link href={`/files/${file.id}`} aria-label={`Ver detalle de ${file.original_filename}`}>
                            <Eye className="h-4 w-4" />
                          </Link>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title="Descargar representación principal"
                          onClick={() => void handleDownload(file)}
                          disabled={
                            file.status !== "READY" ||
                            downloadingId === file.id
                          }
                          aria-label={`Descargar ${file.original_filename}`}
                        >
                          {downloadingId === file.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Download className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {pagination && pagination.total > 0 ? (
        <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
          <p className="text-xs text-slate-500">
            Página {pagination.page} de {totalPages} ·{" "}
            {pagination.total.toLocaleString("es-EC")} archivos
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1 || filesQuery.isFetching}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Anterior
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= totalPages || filesQuery.isFetching}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
