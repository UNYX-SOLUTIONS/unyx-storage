"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Ban,
  CheckCircle2,
  FolderKanban,
  HardDrive,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Users,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ErrorPanel,
  LoadingPanel,
  PageToolbar,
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
import { Textarea } from "@/components/ui/textarea";
import { bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type {
  Paginated,
  Project,
  ProjectMember,
} from "@/lib/types";
import {
  PROJECT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  USER_ROLE_LABELS,
  cn,
  formatDate,
  formatBytes,
} from "@/lib/utils";

type LifecycleAction = "suspend" | "reactivate" | "archive";

const LIFECYCLE_COPY: Record<
  LifecycleAction,
  { title: string; description: string; confirm: string }
> = {
  suspend: {
    title: "Suspender proyecto",
    description:
      "Mientras el proyecto esté suspendido, se bloquean las subidas, ediciones, laboratorio y nuevas API Keys. La lectura, descarga y estadísticas continúan disponibles.",
    confirm: "Suspender proyecto",
  },
  reactivate: {
    title: "Reactivar proyecto",
    description:
      "El proyecto volverá a permitir operaciones de escritura para los miembros autorizados.",
    confirm: "Reactivar proyecto",
  },
  archive: {
    title: "Archivar proyecto",
    description:
      "El proyecto quedará archivado y no permitirá modificaciones. No se eliminan archivos ni datos de Cloudflare R2.",
    confirm: "Archivar proyecto",
  },
};

function bytesToMb(value: string | null): string {
  if (!value) {
    return "";
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return "";
  }
  const mb = numeric / (1024 * 1024);
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(2);
}

function statusVariant(
  status: Project["status"],
): "success" | "warning" | "secondary" {
  if (status === "ACTIVE") {
    return "success";
  }
  if (status === "SUSPENDED") {
    return "warning";
  }
  return "secondary";
}

export default function ProjectsPage() {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const {
    projects,
    activeProject,
    role,
    isOwner,
    isProjectActive,
    isLoading: projectLoading,
    detailLoading,
    error: projectError,
    refetchProjects,
    setActiveProjectId,
  } = useActiveProject();

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createSlug, setCreateSlug] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createVisibility, setCreateVisibility] = useState<"PRIVATE" | "PUBLIC">(
    "PRIVATE",
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editQuotaMb, setEditQuotaMb] = useState("");
  const [editMaxFileMb, setEditMaxFileMb] = useState("");
  const [editMimeTypes, setEditMimeTypes] = useState("");
  const [editVisibility, setEditVisibility] = useState<"PRIVATE" | "PUBLIC">(
    "PRIVATE",
  );
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [lifecycleAction, setLifecycleAction] = useState<{
    action: LifecycleAction;
    project: Project;
  } | null>(null);
  const [lifecyclePending, setLifecyclePending] = useState(false);

  const canCreateProject = user.role === "ADMIN" || user.role === "SUPER_ADMIN";

  const membersQuery = useQuery({
    queryKey: ["project-members", activeProject?.id],
    queryFn: () =>
      bffFetch<Paginated<ProjectMember>>(
        `/projects/${activeProject!.id}/members?limit=100`,
      ),
    enabled: Boolean(activeProject),
  });

  useEffect(() => {
    if (!activeProject) {
      return;
    }
    setEditName(activeProject.name);
    setEditDescription(activeProject.description ?? "");
    setEditQuotaMb(bytesToMb(activeProject.storage_quota_bytes));
    setEditMaxFileMb(bytesToMb(activeProject.max_file_size_bytes));
    setEditMimeTypes(activeProject.allowed_mime_types.join(", "));
    setEditVisibility(activeProject.default_visibility);
    setEditError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, activeProject?.updated_at]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) {
      return;
    }
    setCreateError(null);
    const name = createName.trim();
    if (name.length < 2) {
      setCreateError("El nombre debe tener al menos 2 caracteres.");
      return;
    }
    setCreating(true);
    try {
      const body: Record<string, unknown> = {
        name,
        default_visibility: createVisibility,
      };
      if (createSlug.trim()) {
        body.slug = createSlug.trim().toLowerCase();
      }
      if (createDescription.trim()) {
        body.description = createDescription.trim();
      }
      const result = await bffFetch<{ project: Project }>("/projects", {
        method: "POST",
        body,
      });
      toast.success(`Proyecto ${result.project.name} creado.`);
      setCreateOpen(false);
      setCreateName("");
      setCreateSlug("");
      setCreateDescription("");
      setCreateVisibility("PRIVATE");
      setActiveProjectId(result.project.id);
      await refetchProjects();
    } catch (error) {
      setCreateError(getErrorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const handleEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProject || savingEdit || !isOwner || !isProjectActive) {
      return;
    }
    setEditError(null);
    const name = editName.trim();
    if (name.length < 2) {
      setEditError("El nombre debe tener al menos 2 caracteres.");
      return;
    }
    if (!editMaxFileMb.trim() || Number(editMaxFileMb) <= 0) {
      setEditError("El tamaño máximo por archivo debe ser mayor que cero.");
      return;
    }
    if (editQuotaMb.trim() && Number(editQuotaMb) < 0) {
      setEditError("La cuota no puede ser negativa.");
      return;
    }
    const mimeTypes = editMimeTypes
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (mimeTypes.length === 0) {
      setEditError("Debes permitir al menos un tipo MIME.");
      return;
    }

    const maxFileBytes = Math.round(Number(editMaxFileMb) * 1024 * 1024);
    const quotaBytes = editQuotaMb.trim()
      ? Math.round(Number(editQuotaMb) * 1024 * 1024)
      : null;

    setSavingEdit(true);
    try {
      await bffFetch<{ project: Project }>(`/projects/${activeProject.id}`, {
        method: "PATCH",
        body: {
          name,
          description: editDescription.trim() || null,
          storage_quota_bytes: quotaBytes !== null ? String(quotaBytes) : null,
          max_file_size_bytes: String(maxFileBytes),
          allowed_mime_types: mimeTypes,
          default_visibility: editVisibility,
        },
      });
      toast.success("Proyecto actualizado.");
      setEditOpen(false);
      await refetchProjects();
      await queryClient.invalidateQueries({ queryKey: ["stats"] });
    } catch (error) {
      setEditError(getErrorMessage(error));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleLifecycle = async () => {
    if (!lifecycleAction || lifecyclePending) {
      return;
    }
    const { action, project } = lifecycleAction;
    setLifecyclePending(true);
    try {
      await bffFetch<{ project: Project }>(
        `/projects/${project.id}/${action}`,
        { method: "POST" },
      );
      const completedLabel =
        action === "suspend"
          ? "suspendido"
          : action === "reactivate"
            ? "reactivado"
            : "archivado";
      toast.success(`Proyecto ${project.name} ${completedLabel}.`);
      setLifecycleAction(null);
      await refetchProjects();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setLifecyclePending(false);
    }
  };

  if (projectLoading) {
    return <LoadingPanel label="Cargando proyectos…" />;
  }

  if (projectError) {
    return (
      <ErrorPanel
        message={getErrorMessage(projectError)}
        onRetry={() => void refetchProjects()}
      />
    );
  }

  const members = membersQuery.data?.items ?? [];

  return (
    <div>
      <PageToolbar
        description="Administra los proyectos de almacenamiento disponibles, el proyecto activo y su configuración operativa."
      >
        {canCreateProject ? (
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            Nuevo proyecto
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void refetchProjects()}
          disabled={detailLoading}
        >
          <RefreshCw
            className={cn("h-4 w-4", detailLoading && "animate-spin")}
          />
          Actualizar
        </Button>
      </PageToolbar>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {projects.map((project) => {
          const isActive = activeProject?.id === project.id;
          return (
            <Card
              key={project.id}
              className={cn(
                "flex flex-col transition",
                isActive
                  ? "border-blue-400 ring-2 ring-blue-100"
                  : "hover:border-slate-300",
              )}
            >
              <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
                <div className="min-w-0">
                  <CardTitle className="truncate">{project.name}</CardTitle>
                  <CardDescription className="mt-1 font-mono text-xs">
                    {project.slug}
                  </CardDescription>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Badge variant={statusVariant(project.status)}>
                    {PROJECT_STATUS_LABELS[project.status] ?? project.status}
                  </Badge>
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700">
                      <CheckCircle2 className="h-3 w-3" />
                      Seleccionado
                    </span>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-4">
                <p className="line-clamp-2 min-h-10 text-sm text-slate-500">
                  {project.description || "Sin descripción."}
                </p>
                <div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                      <p className="text-slate-400">Cuota</p>
                      <p className="mt-0.5 font-medium text-slate-800">
                        {project.storage_quota_bytes
                          ? formatBytes(project.storage_quota_bytes)
                          : "Sin límite"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                      <p className="text-slate-400">Máx. archivo</p>
                      <p className="mt-0.5 font-medium text-slate-800">
                        {formatBytes(project.max_file_size_bytes)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {project.allowed_mime_types.slice(0, 4).map((mime) => (
                      <Badge
                        key={mime}
                        variant="outline"
                        className="font-mono text-[10px]"
                      >
                        {mime}
                      </Badge>
                    ))}
                    {project.allowed_mime_types.length > 4 ? (
                      <Badge variant="outline" className="text-[10px]">
                        +{project.allowed_mime_types.length - 4}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">
                      Creado {formatDate(project.created_at)}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={isActive ? "secondary" : "outline"}
                      disabled={isActive}
                      onClick={() => {
                        setActiveProjectId(project.id);
                        toast.success(`Proyecto activo: ${project.name}`);
                      }}
                    >
                      {isActive ? "Proyecto activo" : "Seleccionar"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {projects.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <FolderKanban className="h-5 w-5" />
            </div>
            <div className="max-w-md">
              <p className="text-sm font-medium text-slate-900">
                No hay proyectos disponibles
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {canCreateProject
                  ? "Crea el primer proyecto para comenzar a almacenar archivos."
                  : "Solicita a un administrador que te asigne a un proyecto."}
              </p>
            </div>
            {canCreateProject ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="h-4 w-4" />
                Nuevo proyecto
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {activeProject ? (
        <div className="mt-8 grid gap-6 xl:grid-cols-5">
          <Card className="xl:col-span-3">
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle>Configuración del proyecto activo</CardTitle>
                <CardDescription>
                  {activeProject.name} ·{" "}
                  <span className="font-mono">{activeProject.slug}</span>
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(activeProject.status)}>
                  {PROJECT_STATUS_LABELS[activeProject.status] ??
                    activeProject.status}
                </Badge>
                {role ? (
                  <Badge variant="outline">
                    Tu rol: {PROJECT_ROLE_LABELS[role] ?? role}
                  </Badge>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-500">Prefijo de almacenamiento</dt>
                  <dd className="mt-0.5 font-mono text-xs text-slate-800">
                    {activeProject.storage_prefix}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Visibilidad por defecto</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {activeProject.default_visibility === "PRIVATE"
                      ? "Privado"
                      : "Público"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Cuota de almacenamiento</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {activeProject.storage_quota_bytes
                      ? formatBytes(activeProject.storage_quota_bytes)
                      : "Sin límite definido"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Tamaño máximo por archivo</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {formatBytes(activeProject.max_file_size_bytes)}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Tipos MIME permitidos</dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    {activeProject.allowed_mime_types.map((mime) => (
                      <Badge
                        key={mime}
                        variant="outline"
                        className="font-mono text-[10px]"
                      >
                        {mime}
                      </Badge>
                    ))}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Descripción</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {activeProject.description || "Sin descripción."}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!isOwner || !isProjectActive}
                  title={
                    !isOwner
                      ? "Solo el propietario puede editar el proyecto."
                      : !isProjectActive
                        ? "Reactiva el proyecto para editarlo."
                        : "Editar proyecto"
                  }
                  onClick={() => setEditOpen(true)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Editar proyecto
                </Button>

                {activeProject.status === "ACTIVE" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!isOwner}
                    title={
                      !isOwner
                        ? "Solo el propietario puede suspender el proyecto."
                        : "Suspender proyecto"
                    }
                    onClick={() =>
                      setLifecycleAction({
                        action: "suspend",
                        project: activeProject,
                      })
                    }
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Suspender
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!isOwner}
                    title={
                      !isOwner
                        ? "Solo el propietario puede reactivar el proyecto."
                        : "Reactivar proyecto"
                    }
                    onClick={() =>
                      setLifecycleAction({
                        action: "reactivate",
                        project: activeProject,
                      })
                    }
                  >
                    <Play className="h-3.5 w-3.5" />
                    Reactivar
                  </Button>
                )}

                {activeProject.status !== "ARCHIVED" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!isOwner}
                    title={
                      !isOwner
                        ? "Solo el propietario puede archivar el proyecto."
                        : "Archivar proyecto"
                    }
                    onClick={() =>
                      setLifecycleAction({
                        action: "archive",
                        project: activeProject,
                      })
                    }
                    className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Archivar
                  </Button>
                ) : null}

                {!isOwner && role ? (
                  <p className="text-xs text-slate-400">
                    Solo un Propietario puede modificar, suspender o archivar
                    el proyecto.
                  </p>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-slate-500" />
                Miembros del proyecto
              </CardTitle>
              <CardDescription>
                Usuarios con acceso a {activeProject.name}.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {membersQuery.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cargando miembros…
                </div>
              ) : membersQuery.isError ? (
                <div className="p-5 text-sm text-rose-600">
                  {getErrorMessage(membersQuery.error)}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Usuario</TableHead>
                      <TableHead>Rol del proyecto</TableHead>
                      <TableHead className="hidden sm:table-cell">Desde</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {members.map((member) => (
                      <TableRow key={member.id}>
                        <TableCell>
                          <p className="text-sm font-medium text-slate-900">
                            {member.user.name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {member.user.email}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {USER_ROLE_LABELS[member.user.role] ?? member.user.role}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              member.role === "OWNER"
                                ? "default"
                                : member.role === "MANAGER"
                                  ? "secondary"
                                  : "outline"
                            }
                          >
                            {PROJECT_ROLE_LABELS[member.role] ?? member.role}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <span className="text-xs text-slate-500">
                            {formatDate(member.created_at)}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {!membersQuery.isLoading && !membersQuery.isError && members.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No hay miembros registrados.
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="mt-6 flex items-start gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500">
        <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        La cuota y el tamaño máximo se aplican sobre archivos nuevos. Los
        archivos existentes no se eliminan al reducir límites.
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nuevo proyecto</DialogTitle>
            <DialogDescription>
              Crea un proyecto de almacenamiento con la configuración predeterminada
              de tipos MIME y límites del servicio.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="create-name">Nombre</Label>
              <Input
                id="create-name"
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
                placeholder="ALTOSA"
                disabled={creating}
                required
                minLength={2}
                maxLength={120}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-slug">Slug (opcional)</Label>
              <Input
                id="create-slug"
                value={createSlug}
                onChange={(event) => setCreateSlug(event.target.value)}
                placeholder="altosa"
                disabled={creating}
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                title="Minúsculas, números y guiones; por ejemplo altosa o altosa-erp"
              />
              <p className="text-xs text-slate-400">
                Si lo dejas vacío, se genera a partir del nombre.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-description">Descripción (opcional)</Label>
              <Textarea
                id="create-description"
                value={createDescription}
                onChange={(event) => setCreateDescription(event.target.value)}
                placeholder="Proyecto principal de la operación ALTOSA."
                rows={3}
                disabled={creating}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-visibility">Visibilidad por defecto</Label>
              <Select
                id="create-visibility"
                value={createVisibility}
                onChange={(event) =>
                  setCreateVisibility(event.target.value as "PRIVATE" | "PUBLIC")
                }
                disabled={creating}
              >
                <option value="PRIVATE">Privado (recomendado)</option>
                <option value="PUBLIC">Público</option>
              </Select>
            </div>
            {createError ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
              >
                {createError}
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creando…
                  </>
                ) : (
                  "Crear proyecto"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Editar proyecto</DialogTitle>
            <DialogDescription>
              Actualiza la configuración operativa de {activeProject?.name}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEdit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-name">Nombre</Label>
              <Input
                id="edit-name"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                disabled={savingEdit}
                required
                minLength={2}
                maxLength={120}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-description">Descripción</Label>
              <Textarea
                id="edit-description"
                value={editDescription}
                onChange={(event) => setEditDescription(event.target.value)}
                rows={2}
                disabled={savingEdit}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="edit-quota">Cuota (MB)</Label>
                <Input
                  id="edit-quota"
                  type="number"
                  min={0}
                  step={1}
                  value={editQuotaMb}
                  onChange={(event) => setEditQuotaMb(event.target.value)}
                  placeholder="Vacío = sin límite"
                  disabled={savingEdit}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-max-file">Máx. por archivo (MB)</Label>
                <Input
                  id="edit-max-file"
                  type="number"
                  min={1}
                  step={1}
                  value={editMaxFileMb}
                  onChange={(event) => setEditMaxFileMb(event.target.value)}
                  disabled={savingEdit}
                  required
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-mimes">Tipos MIME permitidos</Label>
              <Input
                id="edit-mimes"
                value={editMimeTypes}
                onChange={(event) => setEditMimeTypes(event.target.value)}
                placeholder="image/jpeg, image/png, image/webp, application/pdf"
                disabled={savingEdit}
              />
              <p className="text-xs text-slate-400">
                Sepáralos con comas. No incluyas tipos que el servicio no
                procese.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-visibility">Visibilidad por defecto</Label>
              <Select
                id="edit-visibility"
                value={editVisibility}
                onChange={(event) =>
                  setEditVisibility(event.target.value as "PRIVATE" | "PUBLIC")
                }
                disabled={savingEdit}
              >
                <option value="PRIVATE">Privado (recomendado)</option>
                <option value="PUBLIC">Público</option>
              </Select>
            </div>
            {editError ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
              >
                {editError}
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
                disabled={savingEdit}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Guardando…
                  </>
                ) : (
                  "Guardar cambios"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(lifecycleAction)}
        onOpenChange={(open) => {
          if (!open && !lifecyclePending) {
            setLifecycleAction(null);
          }
        }}
      >
        <DialogContent>
          {lifecycleAction ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {LIFECYCLE_COPY[lifecycleAction.action].title}
                </DialogTitle>
                <DialogDescription>
                  {LIFECYCLE_COPY[lifecycleAction.action].description}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                <p className="font-medium text-slate-900">
                  {lifecycleAction.project.name}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-500">
                  {lifecycleAction.project.slug}
                </p>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={lifecyclePending}
                  onClick={() => setLifecycleAction(null)}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant={
                    lifecycleAction.action === "archive"
                      ? "destructive"
                      : "default"
                  }
                  disabled={lifecyclePending}
                  onClick={() => void handleLifecycle()}
                >
                  {lifecyclePending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Aplicando…
                    </>
                  ) : (
                    LIFECYCLE_COPY[lifecycleAction.action].confirm
                  )}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
