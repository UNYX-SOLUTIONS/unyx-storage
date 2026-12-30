"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ErrorPanel,
  LoadingPanel,
  PageToolbar,
} from "@/components/page-state";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { BackendStatus, ServiceInfo } from "@/lib/types";
import {
  POLICY_LABELS,
  USER_ROLE_LABELS,
  categoryLabel,
  formatDateTime,
} from "@/lib/utils";

function profileLabel(name: string): string {
  if (name === "thumbnail") {
    return "Miniatura";
  }
  if (name === "original") {
    return "Original";
  }
  return categoryLabel(name);
}

function environmentLabel(environment: string): string {
  switch (environment) {
    case "development":
      return "Desarrollo";
    case "test":
      return "Pruebas";
    case "production":
      return "Producción";
    default:
      return environment;
  }
}

export default function SettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, logout } = useSession();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [statusTab, setStatusTab] = useState("system");

  const infoQuery = useQuery({
    queryKey: ["info"],
    queryFn: () => bffFetch<ServiceInfo>("/info"),
    staleTime: 5 * 60_000,
  });

  const statusQuery = useQuery({
    queryKey: ["status"],
    queryFn: () => bffFetch<BackendStatus>("/status"),
    refetchInterval: 30_000,
  });

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (changingPassword) {
      return;
    }
    setPasswordError(null);
    if (newPassword.length < 12) {
      setPasswordError("La nueva contraseña debe tener al menos 12 caracteres.");
      return;
    }
    if (newPassword.length > 128) {
      setPasswordError("La nueva contraseña no puede superar 128 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("La confirmación no coincide con la nueva contraseña.");
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("La nueva contraseña debe ser diferente a la actual.");
      return;
    }

    setChangingPassword(true);
    try {
      await bffFetch<{ changed: true }>("/auth/change-password", {
        method: "POST",
        body: {
          current_password: currentPassword,
          new_password: newPassword,
        },
      });
      try {
        await bffFetch("/auth/logout", { method: "POST" });
      } catch {
        // La API ya revocó las sesiones; la limpieza local es suficiente.
      }
      queryClient.clear();
      toast.success("Contraseña actualizada. Inicia sesión nuevamente.");
      router.replace("/login?changed=1");
    } catch (error) {
      setPasswordError(getErrorMessage(error));
      setChangingPassword(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  const info = infoQuery.data;
  const status = statusQuery.data;

  return (
    <div>
      <PageToolbar description="Consulta la información operativa del servicio y gestiona la seguridad de tu cuenta administrativa." />

      <Tabs value={statusTab} onValueChange={setStatusTab}>
        <TabsList>
          <TabsTrigger value="system">Sistema</TabsTrigger>
          <TabsTrigger value="security">Seguridad y cuenta</TabsTrigger>
        </TabsList>

        <TabsContent value="system" className="space-y-6">
          {infoQuery.isLoading ? (
            <LoadingPanel label="Cargando información del servicio…" />
          ) : infoQuery.isError || !info ? (
            <ErrorPanel
              message={getErrorMessage(infoQuery.error)}
              onRetry={() => void infoQuery.refetch()}
            />
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                    <CardDescription className="font-medium text-slate-600">
                      Servicio
                    </CardDescription>
                    <Activity className="h-4 w-4 text-blue-600" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-lg font-semibold text-slate-900">
                      {info.service}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Badge variant="secondary">v{info.version}</Badge>
                      <Badge variant="outline">
                        {environmentLabel(info.environment)}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                    <CardDescription className="font-medium text-slate-600">
                      Almacenamiento
                    </CardDescription>
                    <HardDrive className="h-4 w-4 text-indigo-600" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-lg font-semibold text-slate-900">
                      {info.storage.provider}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Badge
                        variant={
                          info.storage.integration_status === "integrated"
                            ? "success"
                            : "warning"
                        }
                      >
                        {info.storage.integration_status === "integrated"
                          ? "Integración verificada"
                          : info.storage.integration_status}
                      </Badge>
                      <Badge variant={info.storage.verified ? "success" : "outline"}>
                        {info.storage.verified ? "R2 verificado" : "Sin verificar"}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                    <CardDescription className="font-medium text-slate-600">
                      Formatos soportados
                    </CardDescription>
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-1.5">
                      {info.supported_formats.map((format) => (
                        <Badge
                          key={format}
                          variant="outline"
                          className="font-mono text-[10px]"
                        >
                          {format}
                        </Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Límites operativos</CardTitle>
                  <CardDescription>
                    Valores efectivos configurados en la API de UNYX Storage.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">Subida máxima</dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.max_upload_size_mb} MB
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">Píxeles máximos</dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.max_image_pixels.toLocaleString("es-EC")}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">
                        Concurrencia de procesamiento
                      </dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.max_processing_concurrency}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">Cola máxima</dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.max_processing_queue}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">
                        Ahorro mínimo para optimizar
                      </dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.optimization_min_saving_percent}%
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">
                        Timeout de optimización
                      </dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.optimization_timeout_seconds} s
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                      <dt className="text-xs text-slate-500">
                        Vigencia por defecto URL firmada
                      </dt>
                      <dd className="mt-1 font-semibold text-slate-900">
                        {info.limits.signed_url_expiration_seconds} s
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Perfiles de optimización</CardTitle>
                  <CardDescription>
                    Perfiles disponibles para archivos de imagen y documentos.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Perfil</TableHead>
                        <TableHead>Salida</TableHead>
                        <TableHead>Dimensión máx.</TableHead>
                        <TableHead>Calidad</TableHead>
                        <TableHead className="hidden md:table-cell">Lossless</TableHead>
                        <TableHead className="hidden md:table-cell">Retención</TableHead>
                        <TableHead className="hidden lg:table-cell">Miniatura</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {info.optimization_profiles.map((profile) => (
                        <TableRow key={profile.name}>
                          <TableCell>
                            <p className="text-sm font-medium text-slate-900">
                              {profileLabel(profile.name)}
                            </p>
                            <p className="font-mono text-[11px] text-slate-400">
                              {profile.name}
                            </p>
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                profile.output_format === "webp"
                                  ? "default"
                                  : "secondary"
                              }
                              className="font-mono text-[10px]"
                            >
                              {profile.output_format}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {profile.max_dimension_px
                              ? `${profile.max_dimension_px} px`
                              : "Original"}
                          </TableCell>
                          <TableCell>
                            {profile.lossless
                              ? "Lossless"
                              : profile.quality ?? "—"}
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            {profile.lossless ? "Sí" : "No"}
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <span className="text-xs text-slate-600">
                              {POLICY_LABELS[profile.retention_policy] ??
                                profile.retention_policy}
                            </span>
                          </TableCell>
                          <TableCell className="hidden lg:table-cell">
                            {profile.generate_thumbnail ? "Sí" : "No"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </>
          )}

          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle>Estado y dependencias</CardTitle>
                <CardDescription>
                  Última comprobación de PostgreSQL y Cloudflare R2.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void statusQuery.refetch()}
                disabled={statusQuery.isFetching}
              >
                <RefreshCw
                  className={
                    statusQuery.isFetching ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
                  }
                />
                Actualizar estado
              </Button>
            </CardHeader>
            <CardContent>
              {statusQuery.isLoading ? (
                <div className="flex items-center gap-2 py-4 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Consultando estado del servicio…
                </div>
              ) : statusQuery.isError ? (
                <div className="text-sm text-rose-600">
                  {getErrorMessage(statusQuery.error)}
                </div>
              ) : status ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        status.reachable && status.readiness?.status === "ready"
                          ? "success"
                          : "destructive"
                      }
                    >
                      {status.reachable && status.readiness?.status === "ready"
                        ? "Servicio operativo"
                        : status.reachable
                          ? "Servicio con alertas"
                          : "API no disponible"}
                    </Badge>
                    {status.health ? (
                      <span className="text-xs text-slate-500">
                        {status.health.service} v{status.health.version}
                      </span>
                    ) : null}
                    {status.readiness?.timestamp ? (
                      <span className="text-xs text-slate-400">
                        Chequeo: {formatDateTime(status.readiness.timestamp)}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                          <Database className="h-4 w-4 text-slate-500" />
                          PostgreSQL
                        </p>
                        <Badge
                          variant={
                            status.readiness?.checks.database.status === "up"
                              ? "success"
                              : "destructive"
                          }
                        >
                          {status.readiness?.checks.database.status === "up"
                            ? "Disponible"
                            : status.reachable
                              ? "No disponible"
                              : "Sin datos"}
                        </Badge>
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        Latencia:{" "}
                        {status.readiness?.checks.database.status === "up"
                          ? `${status.readiness.checks.database.latency_ms} ms`
                          : "—"}
                      </p>
                      {status.readiness?.checks.database.error ? (
                        <p className="mt-1 break-words text-xs text-rose-600">
                          {status.readiness.checks.database.error}
                        </p>
                      ) : null}
                    </div>

                    <div className="rounded-lg border border-slate-200 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                          <HardDrive className="h-4 w-4 text-slate-500" />
                          Cloudflare R2
                        </p>
                        <Badge
                          variant={
                            status.readiness?.checks.storage.status === "up"
                              ? "success"
                              : status.readiness?.checks.storage.status === "down"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {status.readiness?.checks.storage.status === "up"
                            ? "Verificado"
                            : status.readiness?.checks.storage.status === "down"
                              ? "No disponible"
                              : "Sin verificar"}
                        </Badge>
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        Proveedor: {status.readiness?.checks.storage.provider ?? "—"}
                        {status.readiness?.checks.storage.latency_ms !== undefined
                          ? ` · ${status.readiness.checks.storage.latency_ms} ms`
                          : ""}
                      </p>
                      {status.readiness?.checks.storage.message ? (
                        <p className="mt-1 break-words text-xs text-slate-600">
                          {status.readiness.checks.storage.message}
                        </p>
                      ) : null}
                      {status.readiness?.checks.storage.error ? (
                        <p className="mt-1 break-words text-xs text-rose-600">
                          {status.readiness.checks.storage.error}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UserIcon className="h-4 w-4 text-slate-500" />
                  Cuenta actual
                </CardTitle>
                <CardDescription>
                  Información de tu sesión administrativa.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="space-y-3 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">Nombre</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">
                      {user.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Correo electrónico</dt>
                    <dd className="mt-0.5 text-slate-800">{user.email}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Rol administrativo</dt>
                    <dd className="mt-1">
                      <Badge variant="secondary">
                        {USER_ROLE_LABELS[user.role] ?? user.role}
                      </Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Último ingreso</dt>
                    <dd className="mt-0.5 text-slate-800">
                      {formatDateTime(user.last_login_at)}
                    </dd>
                  </div>
                </dl>
                <div className="border-t border-slate-100 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleLogout()}
                    disabled={loggingOut}
                  >
                    {loggingOut ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="h-4 w-4" />
                    )}
                    Cerrar sesión
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-slate-500" />
                  Cambiar contraseña
                </CardTitle>
                <CardDescription>
                  Al cambiarla, se revocan las sesiones activas y deberás
                  iniciar sesión nuevamente.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleChangePassword} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="current-password">Contraseña actual</Label>
                    <Input
                      id="current-password"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      disabled={changingPassword}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="new-password">Nueva contraseña</Label>
                    <Input
                      id="new-password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      disabled={changingPassword}
                      minLength={12}
                      maxLength={128}
                      required
                    />
                    <p className="text-xs text-slate-400">
                      Entre 12 y 128 caracteres. Usa una contraseña única para
                      este panel.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="confirm-password">
                      Confirmar nueva contraseña
                    </Label>
                    <Input
                      id="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      disabled={changingPassword}
                      minLength={12}
                      maxLength={128}
                      required
                    />
                  </div>
                  {passwordError ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      {passwordError}
                    </div>
                  ) : null}
                  <Button type="submit" disabled={changingPassword}>
                    {changingPassword ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Actualizando contraseña…
                      </>
                    ) : (
                      "Actualizar contraseña"
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              El panel mantiene la sesión en cookies HttpOnly y el access token
              nunca se expone al JavaScript del navegador. Todas las operaciones
              pasan por el proxy autenticado del servidor Next.js.
            </span>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
