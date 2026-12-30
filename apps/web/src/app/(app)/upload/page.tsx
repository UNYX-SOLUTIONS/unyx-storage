"use client";

import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  FileText,
  FileUp,
  ImageIcon,
  Info,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { toast } from "sonner";
import {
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
import { Textarea } from "@/components/ui/textarea";
import { bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { ServiceInfo, StoredFile } from "@/lib/types";
import {
  CATEGORY_LABELS,
  OPTIMIZATION_STATUS_LABELS,
  PROJECT_ROLE_LABELS,
  formatBytes,
} from "@/lib/utils";

export default function UploadPage() {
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
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [category, setCategory] = useState("product_image");
  const [externalModule, setExternalModule] = useState("");
  const [externalEntityType, setExternalEntityType] = useState("");
  const [externalEntityId, setExternalEntityId] = useState("");
  const [metadataText, setMetadataText] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<StoredFile | null>(null);

  const infoQuery = useQuery({
    queryKey: ["info"],
    queryFn: () => bffFetch<ServiceInfo>("/info"),
    staleTime: 5 * 60_000,
  });

  const canUpload = canManage && isProjectActive;
  const info = infoQuery.data;

  if (projectLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        Cargando proyecto…
      </div>
    );
  }

  if (!activeProject) {
    return <NoProjectState />;
  }

  const globalMaxBytes = info
    ? info.limits.max_upload_size_mb * 1024 * 1024
    : Number(activeProject.max_file_size_bytes);
  const projectMaxBytes = Number(activeProject.max_file_size_bytes);
  const effectiveMaxBytes = Math.min(globalMaxBytes, projectMaxBytes);
  const sizeExceeded = Boolean(file && file.size > effectiveMaxBytes);

  const resetFile = () => {
    setFile(null);
    setIdempotencyKey(null);
    setSubmitError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const selectFile = (selected: File | null) => {
    setResult(null);
    setSubmitError(null);
    if (!selected) {
      resetFile();
      return;
    }
    setFile(selected);
    setIdempotencyKey(crypto.randomUUID());
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!canUpload) {
      return;
    }
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (event.dataTransfer.files && event.dataTransfer.files.length > 1) {
      toast.info("Solo se admite un archivo por carga. Se usará el primero.");
    }
    selectFile(dropped);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canUpload || submitting) {
      return;
    }
    setSubmitError(null);

    if (!file) {
      setSubmitError("Selecciona un archivo para cargar.");
      return;
    }
    if (sizeExceeded) {
      setSubmitError(
        "El archivo excede el tamaño máximo permitido para este proyecto.",
      );
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    if (category.trim()) {
      formData.append("category", category.trim());
    }
    if (externalModule.trim()) {
      formData.append("external_module", externalModule.trim());
    }
    if (externalEntityType.trim()) {
      formData.append("external_entity_type", externalEntityType.trim());
    }
    if (externalEntityId.trim()) {
      formData.append("external_entity_id", externalEntityId.trim());
    }
    if (metadataText.trim()) {
      try {
        const parsed: unknown = JSON.parse(metadataText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("not-object");
        }
      } catch {
        setSubmitError(
          "Los metadatos deben ser un objeto JSON válido, por ejemplo {\"orden\": \"ALT-001\"}.",
        );
        return;
      }
      formData.append("metadata", metadataText.trim());
    }

    const key = idempotencyKey ?? crypto.randomUUID();
    setIdempotencyKey(key);

    setSubmitting(true);
    try {
      const uploaded = await bffFetch<StoredFile>("/files", {
        method: "POST",
        formData,
        projectId,
        headers: { "Idempotency-Key": key },
      });
      setResult(uploaded);
      toast.success("Archivo cargado correctamente.");
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <PageToolbar
        description={
          <>
            Carga un archivo a{" "}
            <span className="font-medium text-slate-700">{activeProject.name}</span>{" "}
            con procesamiento y optimización automáticos.
          </>
        }
      />

      {!detailLoading && !canUpload ? (
        <div className="mb-6">
          <RestrictedNotice
            title={
              !isProjectActive
                ? "El proyecto no permite nuevas cargas"
                : `Tu rol (${role ? PROJECT_ROLE_LABELS[role] ?? role : "sin rol"}) no permite cargar archivos`
              }
            message={
              !isProjectActive
                ? "El proyecto está suspendido o archivado. Reactívalo desde Proyectos para habilitar las operaciones de escritura."
                : "Se requiere el rol Gestor o Propietario en el proyecto para subir archivos."
            }
          />
        </div>
      ) : null}

      {result ? (
        <Card className="mb-6 border-emerald-200 bg-emerald-50/40">
          <CardHeader>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <CardTitle className="truncate">
                  {result.original_filename}
                </CardTitle>
                <CardDescription>
                  Archivo almacenado y procesado correctamente en{" "}
                  {activeProject.name}.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">Tamaño original</p>
                <p className="mt-1 font-medium text-slate-900">
                  {formatBytes(result.original_size_bytes)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">Tamaño principal</p>
                <p className="mt-1 font-medium text-slate-900">
                  {formatBytes(result.stored_size_bytes)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">Optimización</p>
                <div className="mt-1">
                  <Badge
                    variant={
                      result.optimization_status === "OPTIMIZED"
                        ? "success"
                        : result.optimization_status === "FAILED"
                          ? "warning"
                          : "secondary"
                    }
                  >
                    {OPTIMIZATION_STATUS_LABELS[result.optimization_status] ??
                      result.optimization_status}
                  </Badge>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">Categoría</p>
                <p className="mt-1 font-medium text-slate-900">
                  {CATEGORY_LABELS[result.category] ?? result.category}
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link href={`/files/${result.id}`}>Ver detalle del archivo</Link>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setResult(null);
                  resetFile();
                }}
              >
                Subir otro archivo
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Nuevo archivo</CardTitle>
            <CardDescription>
              Formatos permitidos: JPEG, PNG, WebP y PDF. El archivo se valida
              por contenido real, no solo por su extensión.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (canUpload) {
                      setDragging(true);
                    }
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}
                  className={
                    dragging
                      ? "rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/60 p-6 transition"
                      : "rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-6 transition hover:border-blue-400"
                  }
                >
                  <input
                    ref={fileInputRef}
                    id="file-input"
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    className="sr-only"
                    disabled={!canUpload || submitting}
                    onChange={(event) =>
                      selectFile(event.target.files?.[0] ?? null)
                    }
                  />

                  {file ? (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm ring-1 ring-slate-200">
                          {file.type.startsWith("image/") ? (
                            <ImageIcon className="h-5 w-5" />
                          ) : (
                            <FileText className="h-5 w-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {file.name}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {formatBytes(file.size)} ·{" "}
                            {file.type || "tipo detectado por el servidor"}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!canUpload || submitting}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Cambiar
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={submitting}
                          onClick={resetFile}
                          aria-label="Quitar archivo"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-2 py-4 text-center">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-100 text-blue-600">
                        <FileUp className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          Arrastra tu archivo aquí o selecciónalo desde tu equipo
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Tamaño máximo: {formatBytes(effectiveMaxBytes)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canUpload || submitting}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="h-4 w-4" />
                        Seleccionar archivo
                      </Button>
                    </div>
                  )}
                </div>
                {sizeExceeded ? (
                  <p className="mt-2 text-xs font-medium text-rose-600">
                    El archivo supera el tamaño máximo permitido (
                    {formatBytes(effectiveMaxBytes)}).
                  </p>
                ) : null}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="category">Categoría</Label>
                  <Select
                    id="category"
                    value={category}
                    onChange={(event) => setCategory(event.target.value)}
                    disabled={!canUpload || submitting}
                  >
                    {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-slate-400">
                    Define el perfil de optimización y la clasificación del
                    archivo.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="external_module">
                    Módulo externo (opcional)
                  </Label>
                  <Input
                    id="external_module"
                    value={externalModule}
                    onChange={(event) => setExternalModule(event.target.value)}
                    placeholder="erp_altosa"
                    disabled={!canUpload || submitting}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="external_entity_type">
                    Tipo de entidad externa (opcional)
                  </Label>
                  <Input
                    id="external_entity_type"
                    value={externalEntityType}
                    onChange={(event) =>
                      setExternalEntityType(event.target.value)
                    }
                    placeholder="product"
                    disabled={!canUpload || submitting}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="external_entity_id">
                    ID de entidad externa (opcional)
                  </Label>
                  <Input
                    id="external_entity_id"
                    value={externalEntityId}
                    onChange={(event) => setExternalEntityId(event.target.value)}
                    placeholder="PRD-000123"
                    disabled={!canUpload || submitting}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="metadata">
                  Metadatos adicionales (JSON opcional)
                </Label>
                <Textarea
                  id="metadata"
                  value={metadataText}
                  onChange={(event) => setMetadataText(event.target.value)}
                  placeholder={'{"orden": "ALT-001", "bodega": "MATRIZ"}'}
                  rows={4}
                  className="font-mono text-xs"
                  disabled={!canUpload || submitting}
                />
                <p className="text-xs text-slate-400">
                  Debe ser un objeto JSON. Se almacena junto al archivo para
                  trazabilidad de la integración.
                </p>
              </div>

              {submitError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
                >
                  {submitError}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={!canUpload || !file || sizeExceeded || submitting}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Subiendo y optimizando…
                    </>
                  ) : (
                    <>
                      <Upload className="h-4 w-4" />
                      Subir archivo
                    </>
                  )}
                </Button>
                <p className="text-xs text-slate-400">
                  Se usa una clave de idempotencia por archivo para evitar
                  duplicados ante reintentos.
                </p>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Info className="h-4 w-4 text-blue-600" />
                Límites del proyecto
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Tamaño máximo</span>
                <span className="font-medium text-slate-900">
                  {formatBytes(effectiveMaxBytes)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Límite del servicio</span>
                <span className="font-medium text-slate-900">
                  {info ? `${info.limits.max_upload_size_mb} MB` : "—"}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500">Píxeles máximos</span>
                <span className="font-medium text-slate-900">
                  {info
                    ? info.limits.max_image_pixels.toLocaleString("es-EC")
                    : "—"}
                </span>
              </div>
              <div className="pt-1">
                <p className="mb-1.5 text-xs font-medium text-slate-500">
                  Tipos permitidos en el proyecto
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeProject.allowed_mime_types.map((mime) => (
                    <Badge key={mime} variant="outline" className="font-mono text-[10px]">
                      {mime}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Procesamiento seguro
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-slate-500">
              <p>
                El servidor valida el contenido real del archivo, aplica el
                perfil de optimización según la categoría y conserva el
                original cuando la política lo requiere.
              </p>
              <p>
                Las imágenes se convierten a WebP y se genera una miniatura
                cuando aporta valor. Los PDF se almacenan sin recompresión.
              </p>
              <p>
                Los archivos permanecen en un bucket privado y solo se accede a
                ellos mediante el panel o API Keys autorizadas.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
