"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Clock,
  Download,
  FlaskConical,
  ImageIcon,
  Info,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ErrorPanel,
  LoadingPanel,
  NoProjectState,
  PageToolbar,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  bffFetch,
  bffFetchBlob,
  triggerBlobDownload,
} from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type {
  OptimizedPreviewMetrics,
  ServiceInfo,
} from "@/lib/types";
import {
  PROJECT_ROLE_LABELS,
  categoryLabel,
  formatBytes,
  formatDateTime,
  formatPercent,
} from "@/lib/utils";

function profileLabel(name: string): string {
  if (name === "thumbnail") {
    return "Miniatura (thumbnail)";
  }
  return categoryLabel(name);
}

function formatMs(value: number): string {
  if (value < 1000) {
    return `${value} ms`;
  }
  return `${(value / 1000).toFixed(2)} s`;
}

export default function OptimizationLabPage() {
  const {
    activeProject,
    role,
    canManage,
    isProjectActive,
    detailLoading,
    isLoading: projectLoading,
  } = useActiveProject();
  const projectId = activeProject?.id ?? null;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewIdRef = useRef<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [profileName, setProfileName] = useState("product_image");
  const [profilesInitialized, setProfilesInitialized] = useState(false);
  const [quality, setQuality] = useState("85");
  const [maxDimension, setMaxDimension] = useState("1920");
  const [lossless, setLossless] = useState(false);
  const [generateThumbnail, setGenerateThumbnail] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [result, setResult] = useState<OptimizedPreviewMetrics | null>(null);
  const [optimizedBlob, setOptimizedBlob] = useState<Blob | null>(null);
  const [thumbnailBlob, setThumbnailBlob] = useState<Blob | null>(null);
  const [optimizedUrl, setOptimizedUrl] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const canUseLab = canManage && isProjectActive;

  const infoQuery = useQuery({
    queryKey: ["info"],
    queryFn: () => bffFetch<ServiceInfo>("/info"),
    staleTime: 5 * 60_000,
  });

  const info = infoQuery.data;
  const imageProfiles = (info?.optimization_profiles ?? []).filter(
    (profile) => profile.output_format === "webp",
  );

  useEffect(() => {
    if (!info || profilesInitialized || imageProfiles.length === 0) {
      return;
    }
    const selected =
      imageProfiles.find((profile) => profile.name === profileName) ??
      imageProfiles[0];
    setProfileName(selected.name);
    setQuality(selected.quality !== null ? String(selected.quality) : "");
    setMaxDimension(
      selected.max_dimension_px !== null
        ? String(selected.max_dimension_px)
        : "",
    );
    setLossless(selected.lossless);
    setGenerateThumbnail(selected.generate_thumbnail);
    setProfilesInitialized(true);
  }, [info, profilesInitialized, imageProfiles, profileName]);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setOriginalUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setOriginalUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  useEffect(() => {
    if (!optimizedBlob) {
      setOptimizedUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(optimizedBlob);
    setOptimizedUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [optimizedBlob]);

  useEffect(() => {
    if (!thumbnailBlob) {
      setThumbnailUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(thumbnailBlob);
    setThumbnailUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [thumbnailBlob]);

  useEffect(() => {
    if (!result || !projectId) {
      setOptimizedBlob(null);
      setThumbnailBlob(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void Promise.all([
      bffFetchBlob(
        `/optimization/preview/${result.preview_id}/result?kind=optimized`,
        { projectId },
      ),
      result.thumbnail
        ? bffFetchBlob(
            `/optimization/preview/${result.preview_id}/result?kind=thumbnail`,
            { projectId },
          )
        : Promise.resolve(null),
    ])
      .then(([optimized, thumbnail]) => {
        if (cancelled) {
          return;
        }
        setOptimizedBlob(optimized.blob);
        setThumbnailBlob(thumbnail?.blob ?? null);
      })
      .catch((caught) => {
        if (!cancelled) {
          setPreviewError(getErrorMessage(caught));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [result, projectId]);

  useEffect(() => {
    return () => {
      const previewId = previewIdRef.current;
      if (previewId && projectId) {
        previewIdRef.current = null;
        void bffFetch(`/optimization/preview/${previewId}`, {
          method: "DELETE",
          projectId,
        }).catch(() => undefined);
      }
    };
  }, [projectId]);

  useEffect(() => {
    setResult(null);
    setOptimizedBlob(null);
    setThumbnailBlob(null);
  }, [projectId]);

  const releaseServerPreview = useCallback(() => {
    const previewId = previewIdRef.current;
    previewIdRef.current = null;
    if (previewId && projectId) {
      void bffFetch(`/optimization/preview/${previewId}`, {
        method: "DELETE",
        projectId,
      }).catch(() => undefined);
    }
  }, [projectId]);

  const discardPreview = useCallback(
    (showToastMessage = true) => {
      releaseServerPreview();
      setResult(null);
      setOptimizedBlob(null);
      setThumbnailBlob(null);
      setPreviewError(null);
      if (showToastMessage) {
        toast.success("Preview temporal liberado del servidor.");
      }
    },
    [releaseServerPreview],
  );

  const selectFile = (selected: File | null) => {
    setError(null);
    if (result) {
      discardPreview(false);
    }
    if (!selected) {
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }
    const looksLikeImage =
      selected.type.startsWith("image/") ||
      /\.(jpe?g|png|webp)$/i.test(selected.name);
    if (!looksLikeImage) {
      setError("El laboratorio solo acepta imágenes JPEG, PNG o WebP.");
      return;
    }
    setFile(selected);
  };

  const applyProfile = (name: string) => {
    setProfileName(name);
    const selected = imageProfiles.find((profile) => profile.name === name);
    if (!selected) {
      return;
    }
    setQuality(selected.quality !== null ? String(selected.quality) : "");
    setMaxDimension(
      selected.max_dimension_px !== null
        ? String(selected.max_dimension_px)
        : "",
    );
    setLossless(selected.lossless);
    setGenerateThumbnail(selected.generate_thumbnail);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUseLab || submitting || !projectId) {
      return;
    }
    setError(null);

    if (!file) {
      setError("Selecciona una imagen para analizar.");
      return;
    }

    const invalidMime =
      file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type);
    if (invalidMime || !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      setError("Solo se admiten imágenes JPEG, PNG o WebP.");
      return;
    }

    if (!lossless && quality.trim()) {
      const numericQuality = Number(quality);
      if (
        !/^\d+$/.test(quality.trim()) ||
        numericQuality < 40 ||
        numericQuality > 100
      ) {
        setError("La calidad debe ser un número entero entre 40 y 100.");
        return;
      }
    }
    if (maxDimension.trim()) {
      const numericDimension = Number(maxDimension);
      if (
        !/^\d+$/.test(maxDimension.trim()) ||
        numericDimension < 64 ||
        numericDimension > 4096
      ) {
        setError(
          "La dimensión máxima debe ser un número entero entre 64 y 4096 píxeles.",
        );
        return;
      }
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("profile", profileName);
    if (!lossless && quality.trim()) {
      formData.append("quality", quality.trim());
    }
    if (maxDimension.trim()) {
      formData.append("max_dimension", maxDimension.trim());
    }
    formData.append("lossless", lossless ? "true" : "false");
    formData.append("generate_thumbnail", generateThumbnail ? "true" : "false");

    setSubmitting(true);
    if (result) {
      discardPreview(false);
    }
    try {
      const preview = await bffFetch<OptimizedPreviewMetrics>(
        "/optimization/preview",
        {
          method: "POST",
          formData,
          projectId,
        },
      );
      previewIdRef.current = preview.preview_id;
      setResult(preview);
      toast.success("Imagen procesada en el laboratorio (sin persistencia).");
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  };

  if (projectLoading) {
    return <LoadingPanel label="Cargando laboratorio…" />;
  }

  if (!activeProject) {
    return <NoProjectState />;
  }

  if (infoQuery.isError) {
    return (
      <ErrorPanel
        message={getErrorMessage(infoQuery.error)}
        onRetry={() => void infoQuery.refetch()}
      />
    );
  }

  const baseName =
    result?.original.filename.replace(/\.[^.]+$/, "") || "preview";
  const savingPercent =
    result && Number(result.original.size_bytes) > 0
      ? (Number(result.optimized.saving_bytes) /
          Number(result.original.size_bytes)) *
        100
      : null;

  return (
    <div>
      <PageToolbar
        description={
          <>
            Prueba perfiles y parámetros de optimización en{" "}
            <span className="font-medium text-slate-700">{activeProject.name}</span>{" "}
            sin persistir archivos ni consumir cuota.
          </>
        }
      />

      {!detailLoading && !canUseLab ? (
        <div className="mb-6">
          <RestrictedNotice
            title={
              !isProjectActive
                ? "El proyecto no permite ejecutar el laboratorio"
                : `Tu rol (${role ? PROJECT_ROLE_LABELS[role] ?? role : "sin rol"}) no permite procesar imágenes`
              }
            message={
              !isProjectActive
                ? "El proyecto está suspendido o archivado. Reactívalo desde Proyectos para usar el laboratorio."
                : "Se requiere el rol Gestor o Propietario en el proyecto para ejecutar pruebas de optimización."
            }
          />
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-blue-600" />
              Parámetros de prueba
            </CardTitle>
            <CardDescription>
              Laboratorio experimental: los resultados son temporales y se
              descartan automáticamente.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  if (canUseLab) {
                    setDragging(true);
                  }
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  if (!canUseLab) {
                    return;
                  }
                  selectFile(event.dataTransfer.files?.[0] ?? null);
                }}
                className={
                  dragging
                    ? "rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/60 p-4 transition"
                    : "rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-4 transition hover:border-blue-400"
                }
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={!canUseLab || submitting}
                  onChange={(event) =>
                    selectFile(event.target.files?.[0] ?? null)
                  }
                />
                {file ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm ring-1 ring-slate-200">
                        <ImageIcon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {file.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatBytes(file.size)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canUseLab || submitting}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Cambiar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={submitting}
                        onClick={() => selectFile(null)}
                        aria-label="Quitar imagen"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 py-3 text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-blue-600">
                      <Upload className="h-4 w-4" />
                    </div>
                    <p className="text-sm font-medium text-slate-900">
                      Arrastra una imagen o selecciónala
                    </p>
                    <p className="text-xs text-slate-500">
                      JPEG, PNG o WebP · máx.{" "}
                      {formatBytes(
                        Math.min(
                          Number(activeProject.max_file_size_bytes),
                          (info?.limits.max_upload_size_mb ?? 25) * 1024 * 1024,
                        ),
                      )}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!canUseLab || submitting}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Seleccionar imagen
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile">Perfil base</Label>
                <Select
                  id="profile"
                  value={profileName}
                  disabled={!canUseLab || submitting || imageProfiles.length === 0}
                  onChange={(event) => applyProfile(event.target.value)}
                >
                  {imageProfiles.map((profile) => (
                    <option key={profile.name} value={profile.name}>
                      {profileLabel(profile.name)}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="quality">Calidad (40–100)</Label>
                  <Input
                    id="quality"
                    type="number"
                    min={40}
                    max={100}
                    step={1}
                    value={quality}
                    onChange={(event) => setQuality(event.target.value)}
                    disabled={!canUseLab || submitting || lossless}
                    placeholder="Según perfil"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="max_dimension">Máx. píxeles (64–4096)</Label>
                  <Input
                    id="max_dimension"
                    type="number"
                    min={64}
                    max={4096}
                    step={1}
                    value={maxDimension}
                    onChange={(event) => setMaxDimension(event.target.value)}
                    disabled={!canUseLab || submitting}
                    placeholder="Sin redimensionar"
                  />
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={lossless}
                    onChange={(event) => setLossless(event.target.checked)}
                    disabled={!canUseLab || submitting}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="font-medium text-slate-800">Lossless</span>
                    <span className="block text-xs text-slate-500">
                      Conserva cada píxel; el archivo suele pesar más y omite la
                      calidad con pérdida.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={generateThumbnail}
                    onChange={(event) =>
                      setGenerateThumbnail(event.target.checked)
                    }
                    disabled={!canUseLab || submitting}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    <span className="font-medium text-slate-800">
                      Generar miniatura
                    </span>
                    <span className="block text-xs text-slate-500">
                      Miniatura WebP de hasta 400 px para vistas previas.
                    </span>
                  </span>
                </label>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {error}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  disabled={
                    !canUseLab ||
                    !file ||
                    submitting ||
                    imageProfiles.length === 0
                  }
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Procesando…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Probar optimización
                    </>
                  )}
                </Button>
                {result ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => discardPreview()}
                    disabled={submitting}
                  >
                    <Trash2 className="h-4 w-4" />
                    Descartar preview
                  </Button>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 xl:col-span-2">
          {!result ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Info className="h-4 w-4 text-blue-600" />
                  Cómo funciona el laboratorio
                </CardTitle>
                <CardDescription>
                  Compara el resultado real de Sharp antes de definir perfiles
                  definitivos para ALTOSA.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      1. Sin persistencia
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      La imagen procesada no se sube a Cloudflare R2 ni crea
                      registros de archivo o variantes.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      2. Métricas reales
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Obtén tamaño, ahorro, dimensiones, tiempo de proceso y
                      hash SHA-256 del resultado.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      3. Temporal
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Los previews viven en memoria por pocos minutos y pueden
                      liberarse manualmente en cualquier momento.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2 rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2.5 text-xs text-blue-800">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  El procesamiento aplica validación de formato real, límite de
                  píxeles, rechazo de imágenes animadas, timeout y cola
                  acotada.
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-slate-500">Original</p>
                    <p className="mt-1 text-xl font-semibold text-slate-900">
                      {formatBytes(result.original.size_bytes)}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {result.original.width} × {result.original.height} px ·{" "}
                      {result.original.mime_type}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-slate-500">Optimizado</p>
                    <p className="mt-1 text-xl font-semibold text-slate-900">
                      {formatBytes(result.optimized.size_bytes)}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {result.optimized.width} × {result.optimized.height} px ·{" "}
                      {result.optimized.mime_type}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-slate-500">Ahorro</p>
                    <p
                      className={
                        Number(result.optimized.saving_bytes) >= 0
                          ? "mt-1 text-xl font-semibold text-emerald-600"
                          : "mt-1 text-xl font-semibold text-amber-600"
                      }
                    >
                      {formatPercent(savingPercent)}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {formatBytes(result.optimized.saving_bytes)} de
                      diferencia
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-slate-500">Procesamiento</p>
                    <p className="mt-1 text-xl font-semibold text-slate-900">
                      {formatMs(result.processing_time_ms)}
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-slate-400">
                      <Clock className="h-3 w-3" />
                      Perfil: {profileLabel(result.profile.name)}
                    </p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                  <div>
                    <CardTitle>Comparación visual</CardTitle>
                    <CardDescription className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">No persistido en R2</Badge>
                      <span>
                        Preview temporal disponible hasta{" "}
                        {formatDateTime(result.expires_at)}
                      </span>
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {result.optimized.lossless
                      ? "lossless"
                      : `q=${result.optimized.quality ?? "—"}`}
                    {result.resized.max_dimension_px
                      ? ` · máx ${result.resized.max_dimension_px} px`
                      : ""}
                  </Badge>
                </CardHeader>
                <CardContent>
                  {previewError ? (
                    <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {previewError}
                    </div>
                  ) : null}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-sm font-medium text-slate-800">
                          Original
                        </p>
                        <span className="text-xs text-slate-500">
                          {result.original.filename}
                        </span>
                      </div>
                      <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:20px_20px] p-3">
                        {originalUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={originalUrl}
                            alt={`Original: ${result.original.filename}`}
                            className="max-h-[360px] max-w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-2 text-xs text-slate-400">
                            <ImageIcon className="h-7 w-7" />
                            Vista previa local no disponible
                          </div>
                        )}
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        SHA-256 del original se calcula al persistir; este
                        preview no modifica el archivo local.
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-sm font-medium text-slate-800">
                          Optimizado
                        </p>
                        <span className="text-xs text-slate-500">
                          {result.optimized.mime_type}
                        </span>
                      </div>
                      <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:20px_20px] p-3">
                        {previewLoading ? (
                          <div className="flex items-center gap-2 text-xs text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Cargando preview…
                          </div>
                        ) : optimizedUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={optimizedUrl}
                            alt="Resultado optimizado"
                            className="max-h-[360px] max-w-full object-contain"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-2 text-xs text-slate-400">
                            <ImageIcon className="h-7 w-7" />
                            Preview no disponible
                          </div>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!optimizedBlob}
                          onClick={() => {
                            if (optimizedBlob) {
                              triggerBlobDownload(
                                optimizedBlob,
                                `${baseName}.webp`,
                              );
                            }
                          }}
                        >
                          <Download className="h-3.5 w-3.5" />
                          Descargar optimizado
                        </Button>
                      </div>
                    </div>
                  </div>

                  {result.thumbnail ? (
                    <div className="mt-4 flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/50 p-3 sm:flex-row sm:items-center">
                      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white">
                        {thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumbnailUrl}
                            alt="Miniatura generada"
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 text-xs text-slate-500">
                        <p className="text-sm font-medium text-slate-800">
                          Miniatura generada
                        </p>
                        <p className="mt-1">
                          {result.thumbnail.width} × {result.thumbnail.height} px ·{" "}
                          {formatBytes(result.thumbnail.size_bytes)} ·{" "}
                          {result.thumbnail.mime_type}
                        </p>
                        <p className="mt-1 break-all font-mono text-[10px] text-slate-400">
                          SHA-256: {result.thumbnail.sha256}
                        </p>
                        <div className="mt-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!thumbnailBlob}
                            onClick={() => {
                              if (thumbnailBlob) {
                                triggerBlobDownload(
                                  thumbnailBlob,
                                  `${baseName}-thumb.webp`,
                                );
                              }
                            }}
                          >
                            <Download className="h-3.5 w-3.5" />
                            Descargar miniatura
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-500">
                    <p className="font-medium text-slate-700">
                      Detalle técnico del resultado
                    </p>
                    <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
                      <div className="flex justify-between gap-3">
                        <dt>Formato de salida</dt>
                        <dd className="font-medium text-slate-700">
                          {result.optimized.mime_type}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>Calidad / lossless</dt>
                        <dd className="font-medium text-slate-700">
                          {result.optimized.lossless
                            ? "Lossless"
                            : result.optimized.quality ?? "—"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>Canal alfa original / salida</dt>
                        <dd className="font-medium text-slate-700">
                          {result.original.has_alpha ? "Sí" : "No"} /{" "}
                          {result.optimized.has_alpha ? "Sí" : "No"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt>Perfil aplicado</dt>
                        <dd className="font-medium text-slate-700">
                          {profileLabel(result.profile.name)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-3 sm:col-span-2">
                        <dt>SHA-256 optimizado</dt>
                        <dd className="break-all font-mono text-[10px] text-slate-500">
                          {result.optimized.sha256}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
