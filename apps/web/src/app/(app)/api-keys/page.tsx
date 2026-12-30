"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { ApiKey, Paginated } from "@/lib/types";
import {
  PROJECT_ROLE_LABELS,
  SCOPE_LABELS,
  formatDate,
  formatDateTime,
} from "@/lib/utils";

const ALL_SCOPES = Object.keys(SCOPE_LABELS);
const DEFAULT_SCOPES = ["files:read", "files:list", "files:metadata"];

type StatusFilter = "ALL" | "ACTIVE" | "REVOKED";

interface CreatedKeyResult {
  api_key: ApiKey;
  secret: string;
  previous_api_key?: ApiKey;
}

interface SecretDisplay {
  name: string;
  prefix: string;
  secret: string;
  note: string;
}

function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? scope;
}

export default function ApiKeysPage() {
  const queryClient = useQueryClient();
  const {
    activeProject,
    role,
    canManage,
    isProjectActive,
    detailLoading,
    isLoading: projectLoading,
  } = useActiveProject();
  const projectId = activeProject?.id ?? null;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createScopes, setCreateScopes] = useState<string[]>(DEFAULT_SCOPES);
  const [createExpires, setCreateExpires] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [secretDisplay, setSecretDisplay] = useState<SecretDisplay | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  const [rotateTarget, setRotateTarget] = useState<ApiKey | null>(null);
  const [rotateOld, setRotateOld] = useState(true);
  const [rotating, setRotating] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    setSecretDisplay(null);
    setRotateTarget(null);
    setRevokeTarget(null);
  }, [projectId]);

  const keysQuery = useQuery({
    queryKey: ["api-keys", projectId, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "100" });
      if (statusFilter !== "ALL") {
        params.set("status", statusFilter);
      }
      return bffFetch<Paginated<ApiKey>>(
        `/projects/${projectId}/api-keys?${params.toString()}`,
      );
    },
    enabled: Boolean(projectId && canManage),
  });

  const openCreateDialog = () => {
    setCreateName("");
    setCreateScopes(DEFAULT_SCOPES);
    setCreateExpires("");
    setCreateError(null);
    setCreateOpen(true);
  };

  const toggleScope = (scope: string) => {
    setCreateScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  };

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!projectId || creating || !canManage || !isProjectActive) {
      return;
    }
    setCreateError(null);
    const name = createName.trim();
    if (!name) {
      setCreateError("Ingresa un nombre para identificar la API Key.");
      return;
    }
    if (createScopes.length === 0) {
      setCreateError("Selecciona al menos un permiso (scope).");
      return;
    }

    let expiresAt: string | undefined;
    if (createExpires) {
      const parsed = new Date(`${createExpires}T23:59:59`);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setCreateError("La fecha de expiración debe ser futura.");
        return;
      }
      expiresAt = parsed.toISOString();
    }

    setCreating(true);
    try {
      const result = await bffFetch<CreatedKeyResult>(
        `/projects/${projectId}/api-keys`,
        {
          method: "POST",
          body: {
            name,
            scopes: createScopes,
            ...(expiresAt ? { expires_at: expiresAt } : {}),
          },
        },
      );
      setCreateOpen(false);
      setSecretDisplay({
        name: result.api_key.name,
        prefix: result.api_key.key_prefix,
        secret: result.secret,
        note: "La clave completa solo se muestra en esta ocasión. Guárdala en un gestor de secretos seguro.",
      });
      setSecretCopied(false);
      await queryClient.invalidateQueries({ queryKey: ["api-keys", projectId] });
      toast.success("API Key creada.");
    } catch (error) {
      setCreateError(getErrorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async () => {
    if (!projectId || !rotateTarget || rotating || !canManage || !isProjectActive) {
      return;
    }
    setRotating(true);
    try {
      const result = await bffFetch<CreatedKeyResult>(
        `/projects/${projectId}/api-keys/${rotateTarget.id}/rotate`,
        {
          method: "POST",
          body: { revoke_old: rotateOld },
        },
      );
      setRotateTarget(null);
      setSecretDisplay({
        name: result.api_key.name,
        prefix: result.api_key.key_prefix,
        secret: result.secret,
        note: rotateOld
          ? "La clave anterior fue revocada inmediatamente. Actualiza tus integraciones con la nueva clave."
          : "La clave anterior sigue activa para una transición controlada. Revócala cuando termines de migrar.",
      });
      setSecretCopied(false);
      await queryClient.invalidateQueries({ queryKey: ["api-keys", projectId] });
      toast.success("API Key rotada.");
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setRotating(false);
    }
  };

  const handleRevoke = async () => {
    if (!projectId || !revokeTarget || revoking || !canManage) {
      return;
    }
    setRevoking(true);
    try {
      await bffFetch<{ api_key: ApiKey }>(
        `/projects/${projectId}/api-keys/${revokeTarget.id}/revoke`,
        { method: "POST" },
      );
      const name = revokeTarget.name;
      setRevokeTarget(null);
      await queryClient.invalidateQueries({ queryKey: ["api-keys", projectId] });
      toast.success(`API Key "${name}" revocada.`);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setRevoking(false);
    }
  };

  if (projectLoading) {
    return <LoadingPanel label="Cargando API Keys…" />;
  }

  if (!activeProject) {
    return <NoProjectState />;
  }

  if (detailLoading && !role) {
    return <LoadingPanel label="Verificando permisos del proyecto…" />;
  }

  const keys = keysQuery.data?.items ?? [];

  return (
    <div>
      <PageToolbar
        description={
          <>
            Gestiona las credenciales de integración de{" "}
            <span className="font-medium text-slate-700">{activeProject.name}</span>.
            Las API Keys permiten que sistemas externos como ALTOSA consuman la
            API de archivos.
          </>
        }
      >
        <Button
          type="button"
          size="sm"
          onClick={openCreateDialog}
          disabled={!canManage || !isProjectActive}
          title={
            !canManage
              ? "Se requiere rol Gestor o Propietario."
              : !isProjectActive
                ? "El proyecto debe estar activo para crear claves."
                : "Crear API Key"
          }
        >
          <Plus className="h-4 w-4" />
          Nueva API Key
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void keysQuery.refetch()}
          disabled={!canManage || keysQuery.isFetching}
        >
          <RefreshCw
            className={keysQuery.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"}
          />
          Actualizar
        </Button>
      </PageToolbar>

      {!canManage ? (
        <RestrictedNotice
          title="Acceso restringido a API Keys"
          message={`Tu rol actual (${role ? PROJECT_ROLE_LABELS[role] ?? role : "sin rol"}) no permite ver ni administrar API Keys. Se requiere el rol Gestor o Propietario en el proyecto.`}
        />
      ) : (
        <>
          {!isProjectActive ? (
            <div className="mb-5">
              <RestrictedNotice
                title="Proyecto sin operaciones de escritura"
                message="Puedes consultar y revocar claves existentes, pero no crear ni rotar API Keys mientras el proyecto esté suspendido o archivado."
              />
            </div>
          ) : null}

          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Tabs
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as StatusFilter)}
            >
              <TabsList>
                <TabsTrigger value="ALL">Todas</TabsTrigger>
                <TabsTrigger value="ACTIVE">Activas</TabsTrigger>
                <TabsTrigger value="REVOKED">Revocadas</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex items-start gap-2 text-xs text-slate-500">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span>
                Las claves completas solo se muestran una vez. Se usan mediante
                el encabezado <code className="font-mono">X-API-Key</code>.
              </span>
            </div>
          </div>

          {keysQuery.isError ? (
            <ErrorPanel
              message={getErrorMessage(keysQuery.error)}
              onRetry={() => void keysQuery.refetch()}
            />
          ) : keysQuery.isLoading ? (
            <LoadingPanel label="Cargando API Keys…" />
          ) : keys.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div className="max-w-md">
                  <p className="text-sm font-medium text-slate-900">
                    {statusFilter === "ALL"
                      ? "Este proyecto aún no tiene API Keys"
                      : "No hay API Keys en este estado"}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Crea una API Key con los permisos mínimos necesarios para
                    cada integración.
                  </p>
                </div>
                {statusFilter === "ALL" && canManage && isProjectActive ? (
                  <Button type="button" size="sm" onClick={openCreateDialog}>
                    <Plus className="h-4 w-4" />
                    Crear API Key
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nombre</TableHead>
                      <TableHead>Prefijo</TableHead>
                      <TableHead className="hidden md:table-cell">Permisos</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead className="hidden lg:table-cell">Último uso</TableHead>
                      <TableHead className="hidden lg:table-cell">Expira</TableHead>
                      <TableHead className="hidden xl:table-cell">Creada</TableHead>
                      <TableHead className="text-right">Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {keys.map((key) => (
                      <TableRow key={key.id}>
                        <TableCell>
                          <p className="text-sm font-medium text-slate-900">
                            {key.name}
                          </p>
                          {key.rotated_from_id ? (
                            <p className="text-[11px] text-slate-400">
                              Rotada desde otra clave
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                            {key.key_prefix}…
                          </code>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <div className="flex max-w-xs flex-wrap gap-1">
                            {key.scopes.slice(0, 3).map((scope) => (
                              <Badge
                                key={scope}
                                variant="outline"
                                className="text-[10px]"
                                title={scopeLabel(scope)}
                              >
                                {scopeLabel(scope)}
                              </Badge>
                            ))}
                            {key.scopes.length > 3 ? (
                              <Badge variant="outline" className="text-[10px]">
                                +{key.scopes.length - 3}
                              </Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={key.status === "ACTIVE" ? "success" : "secondary"}
                          >
                            {key.status === "ACTIVE" ? "Activa" : "Revocada"}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          <span className="text-xs text-slate-500">
                            {key.last_used_at
                              ? formatDateTime(key.last_used_at)
                              : "Nunca usada"}
                          </span>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          <span className="text-xs text-slate-500">
                            {key.expires_at ? formatDateTime(key.expires_at) : "Sin expiración"}
                          </span>
                        </TableCell>
                        <TableCell className="hidden xl:table-cell">
                          <span className="text-xs text-slate-500">
                            {formatDate(key.created_at)}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={
                                key.status !== "ACTIVE" ||
                                !isProjectActive ||
                                rotating
                              }
                              title={
                                key.status !== "ACTIVE"
                                  ? "Una clave revocada no puede rotarse."
                                  : !isProjectActive
                                    ? "El proyecto debe estar activo para rotar."
                                    : "Rotar API Key"
                              }
                              onClick={() => {
                                setRotateOld(true);
                                setRotateTarget(key);
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Rotar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={key.status !== "ACTIVE" || revoking}
                              title={
                                key.status !== "ACTIVE"
                                  ? "La clave ya está revocada."
                                  : "Revocar API Key"
                              }
                              onClick={() => setRevokeTarget(key)}
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Revocar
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
        </>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Nueva API Key</DialogTitle>
            <DialogDescription>
              Asigna un nombre y los permisos mínimos necesarios. La clave se
              mostrará una sola vez al crearla.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="key-name">Nombre</Label>
              <Input
                id="key-name"
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
                placeholder="Integración ERP ALTOSA"
                maxLength={100}
                disabled={creating}
                required
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>Permisos (scopes)</Label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    className="text-blue-600 hover:underline"
                    onClick={() => setCreateScopes(DEFAULT_SCOPES)}
                    disabled={creating}
                  >
                    Recomendados
                  </button>
                  <button
                    type="button"
                    className="text-blue-600 hover:underline"
                    onClick={() => setCreateScopes(ALL_SCOPES)}
                    disabled={creating}
                  >
                    Todos
                  </button>
                </div>
              </div>
              <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-2">
                {ALL_SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="flex cursor-pointer items-start gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={createScopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                      disabled={creating}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      <span className="block font-medium text-slate-800">
                        {scopeLabel(scope)}
                      </span>
                      <span className="block font-mono text-[10px] text-slate-400">
                        {scope}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-slate-400">
                Recomendado: leer, listar y editar metadatos. Agrega subida,
                eliminación o URLs firmadas solo si la integración lo requiere.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="key-expires">Fecha de expiración (opcional)</Label>
              <Input
                id="key-expires"
                type="date"
                value={createExpires}
                onChange={(event) => setCreateExpires(event.target.value)}
                disabled={creating}
              />
              <p className="text-xs text-slate-400">
                Si se deja vacía, la clave no expira. Se recomienda definir una
                fecha para integraciones temporales.
              </p>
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
                  "Crear API Key"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(rotateTarget)}
        onOpenChange={(open) => {
          if (!open && !rotating) {
            setRotateTarget(null);
          }
        }}
      >
        <DialogContent>
          {rotateTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>Rotar API Key</DialogTitle>
                <DialogDescription>
                  Se generará una nueva clave con los mismos permisos. La clave
                  completa solo se mostrará una vez.
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                <p className="font-medium text-slate-900">{rotateTarget.name}</p>
                <p className="mt-0.5 font-mono text-xs text-slate-500">
                  {rotateTarget.key_prefix}…
                </p>
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm">
                <input
                  type="checkbox"
                  checked={rotateOld}
                  onChange={(event) => setRotateOld(event.target.checked)}
                  disabled={rotating}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>
                  <span className="font-medium text-slate-800">
                    Revocar la clave anterior inmediatamente
                  </span>
                  <span className="block text-xs text-slate-500">
                    Recomendado. Si lo desactivas, la clave anterior seguirá
                    activa hasta que la revoques manualmente.
                  </span>
                </span>
              </label>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRotateTarget(null)}
                  disabled={rotating}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleRotate()}
                  disabled={rotating || !isProjectActive}
                >
                  {rotating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Rotando…
                    </>
                  ) : (
                    "Generar nueva clave"
                  )}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open && !revoking) {
            setRevokeTarget(null);
          }
        }}
      >
        <DialogContent>
          {revokeTarget ? (
            <>
              <DialogHeader>
                <DialogTitle>Revocar API Key</DialogTitle>
                <DialogDescription>
                  La revocación es permanente. Cualquier integración que use esta
                  clave dejará de autenticarse inmediatamente.
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                <p className="font-medium">{revokeTarget.name}</p>
                <p className="mt-0.5 font-mono text-xs">
                  {revokeTarget.key_prefix}…
                </p>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRevokeTarget(null)}
                  disabled={revoking}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void handleRevoke()}
                  disabled={revoking}
                >
                  {revoking ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Revocando…
                    </>
                  ) : (
                    "Revocar definitivamente"
                  )}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(secretDisplay)}
        onOpenChange={(open) => {
          if (!open) {
            setSecretDisplay(null);
            setSecretCopied(false);
          }
        }}
      >
        <DialogContent>
          {secretDisplay ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                  Guarda tu API Key ahora
                </DialogTitle>
                <DialogDescription>{secretDisplay.note}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="text-sm">
                  <p className="font-medium text-slate-900">
                    {secretDisplay.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    {secretDisplay.prefix}…
                  </p>
                </div>
                <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <code className="min-w-0 flex-1 break-all font-mono text-xs text-slate-800">
                    {secretDisplay.secret}
                  </code>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-8 w-8 shrink-0"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(secretDisplay.secret);
                        setSecretCopied(true);
                        toast.success("API Key copiada al portapapeles.");
                        window.setTimeout(() => setSecretCopied(false), 2000);
                      } catch {
                        toast.error("No se pudo copiar la clave.");
                      }
                    }}
                    aria-label="Copiar API Key"
                  >
                    {secretCopied ? (
                      <Check className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </Button>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                  Esta clave no podrá recuperarse después de cerrar esta
                  ventana. Si la pierdes, deberás rotarla o crear una nueva.
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  onClick={() => {
                    setSecretDisplay(null);
                    setSecretCopied(false);
                  }}
                >
                  He guardado la clave
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
