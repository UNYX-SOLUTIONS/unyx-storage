"use client";

import {
  ChevronDown,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Settings,
  Upload,
  X,
  HardDrive,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useActiveProject, ProjectProvider } from "@/components/project-provider";
import { useSession } from "@/components/session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/select";
import {
  PROJECT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  USER_ROLE_LABELS,
  cn,
} from "@/lib/utils";
import type { Project } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Resumen", icon: LayoutDashboard },
  { href: "/files", label: "Archivos", icon: FolderOpen },
  { href: "/upload", label: "Subir archivo", icon: Upload },
  { href: "/lab", label: "Laboratorio", icon: FlaskConical },
  { href: "/projects", label: "Proyectos", icon: FolderKanban },
  { href: "/api-keys", label: "API Keys", icon: KeyRound },
  { href: "/settings", label: "Configuración", icon: Settings },
] as const;

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function pageTitle(pathname: string): string {
  if (pathname.startsWith("/files/")) {
    return "Detalle de archivo";
  }
  const match = NAV_ITEMS.find((item) => isNavActive(pathname, item.href));
  return match?.label ?? "Panel administrativo";
}

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "U";
  }
  const first = parts[0]?.[0] ?? "";
  const second = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "";
  return `${first}${second}`.toUpperCase();
}

function SidebarContent({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
          <HardDrive className="h-5 w-5" />
        </div>
        <div className="leading-tight">
          <p className="text-sm font-semibold tracking-tight text-slate-900">
            UNYX Storage
          </p>
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Panel interno
          </p>
        </div>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto p-3">
        {NAV_ITEMS.map((item) => {
          const active = isNavActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-blue-50 text-blue-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-slate-200 p-4">
        <p className="text-xs font-medium text-slate-600">UNYX SOLUTIONS</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
          Almacenamiento privado y optimización de archivos. Uso interno.
        </p>
      </div>
    </>
  );
}

function ProjectSelector() {
  const { projects, activeProject, setActiveProjectId, isLoading } =
    useActiveProject();

  if (isLoading) {
    return (
      <div className="flex h-9 w-44 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-400 sm:w-56">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Cargando proyectos…
      </div>
    );
  }

  if (projects.length === 0) {
    return (
      <span className="text-xs font-medium text-slate-400">
        Sin proyectos asignados
      </span>
    );
  }

  return (
    <Select
      aria-label="Proyecto activo"
      value={activeProject?.id ?? ""}
      onChange={(event) => setActiveProjectId(event.target.value)}
      className="w-44 sm:w-56"
    >
      {projects.map((project: Project) => (
        <option key={project.id} value={project.id}>
          {project.name}
          {project.status !== "ACTIVE"
            ? ` · ${PROJECT_STATUS_LABELS[project.status] ?? project.status}`
            : ""}
        </option>
      ))}
    </Select>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, logout } = useSession();
  const { role, activeProject } = useActiveProject();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50">
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Cerrar menú"
          className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <SidebarContent
          pathname={pathname}
          onNavigate={() => setMobileOpen(false)}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-3 top-3.5 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Cerrar navegación"
        >
          <X className="h-4 w-4" />
        </Button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir navegación"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
                {pageTitle(pathname)}
              </h1>
              <p className="hidden text-xs text-slate-400 sm:block">
                {activeProject
                  ? activeProject.name
                  : "Panel administrativo de almacenamiento"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden sm:block">
              <ProjectSelector />
            </div>
            {role ? (
              <Badge
                variant={role === "OWNER" ? "default" : "secondary"}
                className="hidden md:inline-flex"
              >
                {PROJECT_ROLE_LABELS[role] ?? role}
              </Badge>
            ) : null}
            {activeProject && activeProject.status !== "ACTIVE" ? (
              <Badge variant="warning" className="hidden lg:inline-flex">
                {PROJECT_STATUS_LABELS[activeProject.status] ?? activeProject.status}
              </Badge>
            ) : null}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="gap-2 px-2"
                  aria-label="Menú de usuario"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                    {userInitials(user.name)}
                  </span>
                  <span className="hidden max-w-32 truncate text-sm font-medium md:inline">
                    {user.name}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="space-y-0.5">
                  <span className="block truncate text-sm font-medium text-slate-900">
                    {user.name}
                  </span>
                  <span className="block truncate text-xs font-normal text-slate-500">
                    {user.email}
                  </span>
                  <span className="block pt-0.5 text-[11px] font-normal text-slate-400">
                    {USER_ROLE_LABELS[user.role] ?? user.role}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings" className="w-full">
                    <Settings className="h-4 w-4" />
                    Configuración
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleLogout();
                  }}
                  className="text-rose-600 focus:bg-rose-50 focus:text-rose-700"
                >
                  {loggingOut ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogOut className="h-4 w-4" />
                  )}
                  Cerrar sesión
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div className="border-b border-slate-200 bg-white px-4 py-2 sm:hidden">
          <ProjectSelector />
        </div>

        <main className="flex-1 p-4 lg:p-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ProjectProvider>
      <AppShellInner>{children}</AppShellInner>
    </ProjectProvider>
  );
}
