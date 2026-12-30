"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileText,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { FilePreview } from "@/components/file-preview";
import {
  ErrorPanel,
  LoadingPanel,
  NoProjectState,
  RestrictedNotice,
} from "@/components/page-state";
import { useActiveProject } from "@/components/project-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  bffFetch,
  bffFetchBlob,
  triggerBlobDownload,
} from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { FileRepresentation, FileVariant, StoredFile } from "@/lib/types";
import {
  CATEGORY_LABELS,
  OPTIMIZATION_STATUS_LABELS,
  POLICY_LABELS,
  STATUS_LABELS,
  categoryLabel,
  formatBytes,
  formatDateTime,
  formatPercent,
} from "@/lib/utils";

interface SignedUrlResult {
  file_id: string;
  representation: string;
  url: string;
  expires_at: string;
  expires_in_seconds: number;
  method: string;
}

function variantToRepresentation(
  type: FileVariant["variant_type"],
): FileRepresentation | null {
  switch (type) {
    case "ORIGINAL":
      return "original";
    case "OPTIMIZED":
      return "optimized";
    case "THUMBNAIL":
      return "thumbnail";
    default:
      return null;
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast.success("Copiado al portapapeles.");
          window.setTimeout(() => setCopied(false), 1800);
        } catch {
          toast.error("No se pudo copiar al portapapeles.");
        }
      }}
      className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-emerald-600" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
    </button>
  );
}

function InfoRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export default function FileDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const fileId = typeof params.id === "string" ? params.id : "";

  const {
    activeProject,
    canManage,
    isOwner,
    isProjectActive,
    detailLoading,
    isLoading: projectLoading,
    error: projectError,
    refetchProjects,
  } = useActiveProject();
  const projectId = activeProject?.id ?? null;

  const [downloading, setDownloading] = useState<string | null>(null);
  const [signedUrlOpen, setSignedUrlOpen] = useState(false);
  const [signedUrlLoading, setSignedUrlLoading] = useState(false);
  const [signedUrlResult, setSignedUrlResult] = useState<SignedUrlResult | null>(
    null,
  );
  const [signedUrlError, setSignedUrlError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [editCategory, setEditCategory] = useState("general_document");
  const [editModule, setEditModule] = useState("");
  const [editEntityType, setEditEntityType] = useState("");
  const [editEntityId, setEditEntityId] = useState("");
  const [editMetadata, setEditMetadata] = useState("{}");
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);

  const fileQuery = useQuery({
    queryKey: ["file", projectId, fileId],
    queryFn: () => bffFetch<StoredFile>(`/files/${fileId}`, { projectId }),
    enabled: Boolean(projectId && fileId),
    retry: false,
  });

  const file = fileQuery.data;

  useEffect(() => {
    if (!file) {
      return;
    }
    setEditCategory(file.category);
    setEditModule(file.external_module ?? "");
    setEditEntityType(file.external_entity_type ?? "");
    setEditEntityId(file.external_entity_id ?? "");
    setEditMetadata(JSON.stringify(file.metadata ?? {}, null, 2));
    // Se sincroniza solo cuando el archivo o su versión cambian.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.id, file?.updated_at]);

  const handleDownload = async (
    representation: FileRepresentation,
    filenameFallback: string,
  ) => {
    if (!file || file.status !== "READY" || downloading) {
      return;
    }
    setDownloading(representation);
    try {
      const result = await bffFetchBlob(
        `/files/${file.id}/download?representation=${representation}`,
        { projectId },
      );
      triggerBlobDownload(result.blob, result.filename ?? filenameFallback);
      toast.success("Descarga iniciada.");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setDownloading(null);
    }
  };

  const openSignedUrl = async () => {
    if (!file || file.status !== "READY") {
      return;
    }
    setSignedUrlOpen(true);
    setSignedUrlLoading(true);
    setSignedUrlError(null);
    setSignedUrlResult(null);
    try {
      const result = await bffFetch<SignedUrlResult>(
        `/files/${file.id}/signed-url`,
        {
          method: "POST",
          body: { representation: "primary" },
          projectId,
        },
      );
      setSignedUrlResult(result);
    } catch (error) {
      setSignedUrlError(getErrorMessage(error));
    } finally {
      setSignedUrlLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!file || deleting || !isOwner || !isProjectActive) {
      return;
    }
    setDeleting(true);
    try {
      await bffFetch<StoredFile>(`/files/${file.id}`, {
        method: "DELETE",
        projectId,
      });
      toast.success("Archivo eliminado del almacenamiento.");
      setDeleteOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["files"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
      ]);
      router.push("/files");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveMetadata = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || savingMetadata || !canManage || !isProjectActive) {
      return;
    }
    setMetadataError(null);

    let metadataValue: Record<string, unknown> | null = null;
    if (editMetadata.trim()) {
      try {
        const parsed: unknown = JSON.parse(editMetadata);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          throw new Error("not-object");
        }
        metadataValue = parsed as Record<string, unknown>;
      } catch {
        setMetadataError(
          "Los metadatos deben ser un objeto JSON válido o quedar vacíos.",
        );
        return;
      }
    }

    setSavingMetadata(true);
    try {
      const updated = await bffFetch<StoredFile>(
        `/files/${file.id}/metadata`,
        {
          method: "PATCH",
          projectId,
          body: {
            category: editCategory,
            external_module: editModule.trim() || null,
            external_entity_type: editEntityType.trim() || null,
            external_entity_id: editEntityId.trim() || null,
            metadata: metadataValue,
          },
        },
      );
      queryClient.setQueryData(["file", projectId, fileId], updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["files"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
      ]);
      toast.success("Metadatos actualizados.");
    } catch (error) {
      setMetadataError(getErrorMessage(error));
    } finally {
      setSavingMetadata(false);
    }
  };

  if (projectLoading) {
    return <LoadingPanel label="Cargando archivo…" />;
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

  if (!fileId) {
    return (
      <ErrorPanel message="Identificador de archivo inválido." />
    );
  }

  if (fileQuery.isLoading) {
    return <LoadingPanel label="Cargando detalle del archivo…" />;
  }

  if (fileQuery.isError || !file) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm">
          <Link href="/files">
            <ArrowLeft className="h-4 w-4" />
            Volver a archivos
          </Link>
        </Button>
        <ErrorPanel
          message={getErrorMessage(fileQuery.error)}
          onRetry={() => void fileQuery.refetch()}
        />
      </div>
    );
  }

  const isReady = file.status === "READY";
  const canDelete = isOwner && isProjectActive && isReady;
  const canEdit = canManage && isProjectActive && isReady;
  const categoryOptions = Object.entries(CATEGORY_LABELS);
  const categoryKnown = categoryOptions.some(([value]) => value === editCategory);

  return (
    <div>
      <div className="mb-5">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href="/files">
            <ArrowLeft className="h-4 w-4" />
            Volver a archivos
          </Link>
        </Button>
      </div>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-5 w-5 shrink-0 text-slate-400" />
            <h2 className="truncate text-xl font-semibold tracking-tight text-slate-900">
              {file.original_filename}
            </h2>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge
              variant={
                file.status === "READY"
                  ? "success"
                  : file.status === "FAILED"
                    ? "destructive"
                    : file.status === "DELETED"
                      ? "secondary"
                      : "warning"
              }
            >
              {STATUS_LABELS[file.status] ?? file.status}
            </Badge>
            <Badge
              variant={
                file.optimization_status === "OPTIMIZED"
                  ? "success"
                  : file.optimization_status === "FAILED" ||
                      file.optimization_status === "FALLBACK_ORIGINAL"
                    ? "warning"
                    : "secondary"
              }
            >
              {OPTIMIZATION_STATUS_LABELS[file.optimization_status] ??
                file.optimization_status}
            </Badge>
            <Badge variant="outline">
              {categoryLabel(file.category)}
            </Badge>
            <span className="font-mono text-[11px] text-slate-400">
              {file.id}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!isReady || downloading !== null}
            onClick={() =>
              void handleDownload("primary", file.original_filename)
            }
          >
            {downloading === "primary" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Descargar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!isReady}
            onClick={() => void openSignedUrl()}
          >
            <Link2 className="h-4 w-4" />
            URL firmada
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canDelete}
            title={
              !isReady
                ? "Solo se pueden eliminar archivos listos."
                : !isOwner
                  ? "Solo el propietario del proyecto puede eliminar archivos."
                  : !isProjectActive
                    ? "El proyecto debe estar activo para eliminar archivos."
                    : "Eliminar archivo"
            }
            onClick={() => setDeleteOpen(true)}
            className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
          >
            <Trash2 className="h-4 w-4" />
            Eliminar
          </Button>
        </div>
      </div>

      {file.status === "DELETED" ? (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-100 px-4 py-3 text-sm text-slate-700">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          Este archivo fue eliminado del almacenamiento. Se conservan sus
          metadatos y registro de auditoría.
        </div>
      ) : null}

      {!isReady && file.status !== "DELETED" ? (
        <div className="mb-6">
          <RestrictedNotice
            title={`El archivo está en estado ${STATUS_LABELS[file.status] ?? file.status}`}
            message="La descarga, la vista previa y la edición están disponibles solo cuando el archivo está listo."
          />
        </div>
      ) : null}

      {file.optimization_status === "FALLBACK_ORIGINAL" ||
      file.optimization_status === "FAILED" ? (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">
              La optimización no se aplicó
              {file.optimization_error ? ` (${file.optimization_error})` : ""}.
            </p>
            <p className="mt-0.5 text-amber-800">
              Se conservó y sirvió la representación original según la política
              de respaldo.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Vista previa</CardTitle>
            <CardDescription>
              Representación principal almacenada
              {file.stored_width && file.stored_height
                ? ` · ${file.stored_width} × ${file.stored_height} px`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FilePreview
              fileId={file.id}
              filename={file.original_filename}
              mimeType={file.mime_type}
              projectId={projectId}
              status={file.status}
            />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!isReady || downloading !== null}
                onClick={() =>
                  void handleDownload("primary", file.original_filename)
                }
              >
                <Download className="h-3.5 w-3.5" />
                Principal
              </Button>
              {file.original_retained ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!isReady || downloading !== null}
                  onClick={() =>
                    void handleDownload("original", file.original_filename)
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  Original retenido
                </Button>
              ) : null}
              {file.variants.some((variant) => variant.variant_type === "THUMBNAIL") ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!isReady || downloading !== null}
                  onClick={() =>
                    void handleDownload("thumbnail", file.original_filename)
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  Miniatura
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-3">
          <CardHeader>
            <CardTitle>Información del archivo</CardTitle>
            <CardDescription>
              Metadatos de almacenamiento, optimización e integración.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <InfoRow label="Tipo MIME original">
                <span className="font-mono text-xs">{file.original_mime_type}</span>
              </InfoRow>
              <InfoRow label="Tipo MIME almacenado">
                <span className="font-mono text-xs">{file.mime_type}</span>
              </InfoRow>
              <InfoRow label="Tamaño original">
                {formatBytes(file.original_size_bytes)}
              </InfoRow>
              <InfoRow label="Tamaño principal">
                {formatBytes(file.stored_size_bytes)} ({formatPercent(file.compression_percent)}{" "}
                de ahorro)
              </InfoRow>
              <InfoRow label="Tamaño físico total">
                {formatBytes(file.stored_physical_bytes)}
                <span className="block text-xs text-slate-400">
                  Incluye principal y variantes retenidas.
                </span>
              </InfoRow>
              <InfoRow label="Dimensiones originales / almacenadas">
                {file.original_width && file.original_height
                  ? `${file.original_width} × ${file.original_height}`
                  : "—"}
                {" → "}
                {file.stored_width && file.stored_height
                  ? `${file.stored_width} × ${file.stored_height} px`
                  : "—"}
              </InfoRow>
              <InfoRow label="Perfil de optimización">
                {file.optimization_profile}
              </InfoRow>
              <InfoRow label="Política de retención">
                {POLICY_LABELS[file.retention_policy] ?? file.retention_policy}
                {file.original_retained ? " · original conservado" : ""}
              </InfoRow>
              <InfoRow label="Representación primaria">
                {file.primary_representation === "OPTIMIZED"
                  ? "Optimizada"
                  : "Original"}
              </InfoRow>
              <InfoRow label="Tiempo de procesamiento">
                {file.processing_time_ms !== null
                  ? `${file.processing_time_ms} ms`
                  : "—"}
              </InfoRow>
              <InfoRow label="Creado">
                {formatDateTime(file.created_at)}
              </InfoRow>
              <InfoRow label="Actualizado">
                {formatDateTime(file.updated_at)}
              </InfoRow>
              <InfoRow label="SHA-256 original">
                <span className="flex items-center gap-1">
                  <code className="break-all font-mono text-[11px] text-slate-600">
                    {file.original_sha256}
                  </code>
                  <CopyButton value={file.original_sha256} label="Copiar SHA-256 original" />
                </span>
              </InfoRow>
              <InfoRow label="SHA-256 almacenado">
                {file.stored_sha256 ? (
                  <span className="flex items-center gap-1">
                    <code className="break-all font-mono text-[11px] text-slate-600">
                      {file.stored_sha256}
                    </code>
                    <CopyButton value={file.stored_sha256} label="Copiar SHA-256 almacenado" />
                  </span>
                ) : (
                  "—"
                )}
              </InfoRow>
              <InfoRow label="Módulo externo">
                {file.external_module ?? "—"}
              </InfoRow>
              <InfoRow label="Entidad externa">
                {file.external_entity_type || file.external_entity_id
                  ? `${file.external_entity_type ?? "—"} / ${file.external_entity_id ?? "—"}`
                  : "—"}
              </InfoRow>
              <InfoRow label="Visibilidad">
                {file.visibility === "PRIVATE" ? "Privado" : "Público"}
              </InfoRow>
            </dl>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <Tabs defaultValue="variants">
          <TabsList>
            <TabsTrigger value="variants">
              Variantes ({file.variants.length})
            </TabsTrigger>
            <TabsTrigger value="metadata">Metadatos e integración</TabsTrigger>
          </TabsList>

          <TabsContent value="variants">
            <Card>
              <CardHeader>
                <CardTitle>Variantes almacenadas</CardTitle>
                <CardDescription>
                  Objetos físicos asociados al archivo (original retenido,
                  optimizado y miniatura).
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {file.variants.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No hay variantes registradas para este archivo.
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tipo</TableHead>
                        <TableHead>MIME</TableHead>
                        <TableHead>Tamaño</TableHead>
                        <TableHead className="hidden md:table-cell">Dimensiones</TableHead>
                        <TableHead className="hidden lg:table-cell">Calidad</TableHead>
                        <TableHead className="hidden xl:table-cell">SHA-256</TableHead>
                        <TableHead className="hidden md:table-cell">Creado</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {file.variants.map((variant) => {
                        const representation = variantToRepresentation(
                          variant.variant_type,
                        );
                        return (
                          <TableRow key={variant.id}>
                            <TableCell>
                              <Badge
                                variant={
                                  variant.variant_type === "ORIGINAL"
                                    ? "secondary"
                                    : variant.variant_type === "OPTIMIZED"
                                      ? "success"
                                      : "outline"
                                }
                              >
                                {variant.variant_type}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <span className="font-mono text-xs text-slate-600">
                                {variant.mime_type}
                              </span>
                            </TableCell>
                            <TableCell>
                              {formatBytes(variant.size_bytes)}
                            </TableCell>
                            <TableCell className="hidden md:table-cell">
                              {variant.width && variant.height
                                ? `${variant.width} × ${variant.height}`
                                : "—"}
                            </TableCell>
                            <TableCell className="hidden lg:table-cell">
                              {variant.quality ?? "—"}
                            </TableCell>
                            <TableCell className="hidden xl:table-cell">
                              <span className="font-mono text-[11px] text-slate-500">
                                {variant.sha256.slice(0, 16)}…
                              </span>
                            </TableCell>
                            <TableCell className="hidden md:table-cell">
                              <span className="text-xs text-slate-500">
                                {formatDateTime(variant.created_at)}
                              </span>
                            </TableCell>
                            <TableCell>
                              <div className="flex justify-end">
                                {representation && isReady ? (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    disabled={downloading !== null}
                                    title={`Descargar ${variant.variant_type}`}
                                    onClick={() =>
                                      void handleDownload(
                                        representation,
                                        file.original_filename,
                                      )
                                    }
                                  >
                                    {downloading === representation ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Download className="h-4 w-4" />
                                    )}
                                  </Button>
                                ) : (
                                  <span className="px-2 text-xs text-slate-300">
                                    —
                                  </span>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="metadata">
            <Card>
              <CardHeader>
                <CardTitle>Editar metadatos</CardTitle>
                <CardDescription>
                  Asocia el archivo a una entidad de ALTOSA u otro módulo. Los
                  cambios quedan registrados en auditoría.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!detailLoading && !canEdit ? (
                  <div className="mb-5">
                    <RestrictedNotice
                      title="Edición no disponible"
                      message={
                        !isReady
                          ? "Solo se pueden editar metadatos de archivos en estado Listo."
                          : !isProjectActive
                            ? "El proyecto está suspendido o archivado. Reactívalo desde Proyectos para editar archivos."
                            : "Se requiere el rol Gestor o Propietario en el proyecto para editar metadatos."
                      }
                    />
                  </div>
                ) : null}

                <form onSubmit={handleSaveMetadata} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="edit-category">Categoría</Label>
                      <Select
                        id="edit-category"
                        value={editCategory}
                        onChange={(event) => setEditCategory(event.target.value)}
                        disabled={!canEdit || savingMetadata}
                      >
                        {!categoryKnown ? (
                          <option value={editCategory}>{editCategory}</option>
                        ) : null}
                        {categoryOptions.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                      <p className="text-xs text-slate-400">
                        Cambiar la categoría no reprocesa el archivo; solo
                        actualiza su clasificación.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-module">Módulo externo</Label>
                      <Input
                        id="edit-module"
                        value={editModule}
                        onChange={(event) => setEditModule(event.target.value)}
                        placeholder="erp_altosa"
                        disabled={!canEdit || savingMetadata}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-entity-type">
                        Tipo de entidad externa
                      </Label>
                      <Input
                        id="edit-entity-type"
                        value={editEntityType}
                        onChange={(event) =>
                          setEditEntityType(event.target.value)
                        }
                        placeholder="product"
                        disabled={!canEdit || savingMetadata}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-entity-id">
                        ID de entidad externa
                      </Label>
                      <Input
                        id="edit-entity-id"
                        value={editEntityId}
                        onChange={(event) => setEditEntityId(event.target.value)}
                        placeholder="PRD-000123"
                        disabled={!canEdit || savingMetadata}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-metadata">Metadatos JSON</Label>
                    <Textarea
                      id="edit-metadata"
                      value={editMetadata}
                      onChange={(event) => setEditMetadata(event.target.value)}
                      rows={8}
                      className="font-mono text-xs"
                      disabled={!canEdit || savingMetadata}
                    />
                    <p className="text-xs text-slate-400">
                      Debe ser un objeto JSON o quedar vacío para limpiar los
                      metadatos.
                    </p>
                  </div>

                  {metadataError ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {metadataError}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      disabled={!canEdit || savingMetadata}
                    >
                      {savingMetadata ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Guardando…
                        </>
                      ) : (
                        "Guardar cambios"
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!canEdit || savingMetadata}
                      onClick={() => {
                        setEditCategory(file.category);
                        setEditModule(file.external_module ?? "");
                        setEditEntityType(file.external_entity_type ?? "");
                        setEditEntityId(file.external_entity_id ?? "");
                        setEditMetadata(
                          JSON.stringify(file.metadata ?? {}, null, 2),
                        );
                        setMetadataError(null);
                      }}
                    >
                      <RefreshCw className="h-4 w-4" />
                      Descartar cambios
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={signedUrlOpen} onOpenChange={(open) => {
        setSignedUrlOpen(open);
        if (!open) {
          setSignedUrlResult(null);
          setSignedUrlError(null);
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>URL firmada temporal</DialogTitle>
            <DialogDescription>
              Enlace de descarga directa con vigencia limitada. No lo compartas
              ni lo publiques.
            </DialogDescription>
          </DialogHeader>
          {signedUrlLoading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Generando URL firmada…
            </div>
          ) : signedUrlError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
              {signedUrlError}
            </div>
          ) : signedUrlResult ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="break-all font-mono text-[11px] text-slate-700">
                  {signedUrlResult.url}
                </p>
              </div>
              <p className="text-xs text-slate-500">
                Expira: {formatDateTime(signedUrlResult.expires_at)} (
                {signedUrlResult.expires_in_seconds} segundos).
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(signedUrlResult.url);
                      toast.success("URL firmada copiada.");
                    } catch {
                      toast.error("No se pudo copiar la URL.");
                    }
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copiar URL
                </Button>
                <Button asChild size="sm" variant="outline">
                  <a
                    href={signedUrlResult.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Abrir en nueva pestaña
                  </a>
                </Button>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSignedUrlOpen(false)}
            >
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eliminar archivo</DialogTitle>
            <DialogDescription>
              Esta acción elimina los objetos del archivo en Cloudflare R2 y
              marca el registro como eliminado. Los metadatos y la auditoría se
              conservan, pero la descarga dejará de estar disponible.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
            <p className="font-medium break-all">{file.original_filename}</p>
            <p className="mt-1 text-xs">
              {formatBytes(file.stored_physical_bytes)} físicos en
              almacenamiento serán liberados.
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              disabled={deleting}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDelete()}
              disabled={deleting || !canDelete}
            >
              {deleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Eliminando…
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Eliminar definitivamente
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
