"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiClientError, bffFetch } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import type { User } from "@/lib/types";

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      setPasswordChanged(params.get("changed") === "1");
    } catch {
      setPasswordChanged(false);
    }
  }, []);

  const sessionCheck = useQuery({
    queryKey: ["login-session-check"],
    queryFn: () => bffFetch<{ user: User }>("/auth/me"),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });

  useEffect(() => {
    if (sessionCheck.data?.user) {
      router.replace("/dashboard");
    }
  }, [sessionCheck.data?.user, router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await bffFetch<{
        user: User;
        token_type: string;
        expires_in: number;
      }>("/auth/login", {
        method: "POST",
        body: {
          email: email.trim().toLowerCase(),
          password,
        },
      });
      queryClient.clear();
      toast.success(`Bienvenido, ${result.user.name}`);
      router.replace("/dashboard");
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.code === "INVALID_CREDENTIALS") {
        setError("Correo electrónico o contraseña incorrectos.");
      } else {
        setError(getErrorMessage(caught));
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-slate-50 lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-slate-950 px-10 py-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(37,99,235,0.35),transparent_35rem),radial-gradient(circle_at_85%_80%,rgba(8,145,178,0.25),transparent_30rem)]"
        />
        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500 text-white shadow-lg">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <p className="text-base font-semibold tracking-tight">UNYX Storage</p>
            <p className="text-xs text-slate-400">UNYX SOLUTIONS</p>
          </div>
        </div>

        <div className="relative max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">
            Panel administrativo interno
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight">
            Almacenamiento y optimización de archivos para la operación de
            ALTOSA.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            Gestiona archivos, miniaturas y métricas reales de almacenamiento
            desde un único lugar, con acceso privado y trazabilidad por
            proyecto.
          </p>

          <ul className="mt-8 space-y-3 text-sm text-slate-300">
            <li className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              Acceso mediante sesión administrativa y control de roles por
              proyecto.
            </li>
            <li className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              Optimización de imágenes con perfiles configurables y ahorro
              medible.
            </li>
            <li className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              Archivos privados en Cloudflare R2, sin exposición pública.
            </li>
          </ul>
        </div>

        <p className="relative text-xs text-slate-500">
          Solo personal autorizado. El acceso y las operaciones relevantes se
          registran para auditoría.
        </p>
      </section>

      <section className="flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <p className="text-base font-semibold tracking-tight text-slate-900">
                UNYX Storage
              </p>
              <p className="text-xs text-slate-400">
                Panel administrativo interno
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="mb-6">
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                Iniciar sesión
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Ingresa con tu cuenta administrativa de UNYX Storage.
              </p>
            </div>

            {passwordChanged ? (
              <div
                role="status"
                className="mb-5 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                Contraseña actualizada. Inicia sesión con tus nuevas
                credenciales.
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                {error}
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Correo electrónico</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="nombre@unyx.com.ec"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  disabled={submitting}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Contraseña</Label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    disabled={submitting}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:text-slate-700"
                    aria-label={
                      showPassword ? "Ocultar contraseña" : "Mostrar contraseña"
                    }
                    tabIndex={-1}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="mt-2 w-full"
                size="lg"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Iniciando sesión…
                  </>
                ) : (
                  "Ingresar al panel"
                )}
              </Button>
            </form>
          </div>

          <p className="mt-6 text-center text-xs text-slate-400">
            UNYX Storage · Acceso restringido a personal autorizado de UNYX
            SOLUTIONS.
          </p>
        </div>
      </section>
    </div>
  );
}
