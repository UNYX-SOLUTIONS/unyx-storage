import { UNYX_STORAGE_VERSION } from "@unyx/shared";
import {
  Activity,
  ArrowUpRight,
  Database,
  HardDrive,
  Layers,
  Server,
  ShieldCheck,
} from "lucide-react";
import { ApiStatus } from "@/components/api-status";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const capabilities = [
  {
    icon: Server,
    title: "API Fastify",
    description:
      "Backend TypeScript con validación Zod, documentación OpenAPI y manejo de errores estandarizado.",
  },
  {
    icon: Database,
    title: "PostgreSQL 17",
    description:
      "Base de datos relacional persistente para metadatos, proyectos, usuarios y auditoría.",
  },
  {
    icon: HardDrive,
    title: "Object Storage S3",
    description:
      "RustFS como almacenamiento compatible con S3, con volumen persistente y bucket privado.",
  },
  {
    icon: ShieldCheck,
    title: "Base de seguridad",
    description:
      "Helmet, CORS configurable, rate limiting inicial y aislamiento por red interna de Docker.",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
            <Layers aria-hidden="true" className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <p className="text-sm font-semibold tracking-[0.2em] text-white">
              UNYX STORAGE
            </p>
            <p className="text-xs text-slate-500">UNYX SOLUTIONS</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
            Fase S01 · v{UNYX_STORAGE_VERSION}
          </span>
          <a
            href={`${API_URL}/docs`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-300"
          >
            API Docs
            <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
          </a>
        </div>
      </header>

      <section className="grid gap-10 py-14 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/70 px-3 py-1 text-xs font-medium text-slate-300">
            <Activity aria-hidden="true" className="h-3.5 w-3.5 text-cyan-400" />
            Infraestructura autohospedada
          </p>
          <h1 className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            Almacenamiento privado para tus aplicaciones.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-slate-400">
            UNYX Storage centraliza imágenes, PDF y documentos con optimización
            automática, aislamiento por proyecto y una API REST propia. Esta es la
            base técnica de la fase S01: monorepo, contenedores, base de datos,
            almacenamiento S3 y health checks.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href={`${API_URL}/docs`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              Explorar Swagger / OpenAPI
              <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
            </a>
            <a
              href="#estado"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-slate-500"
            >
              Ver estado del sistema
            </a>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-800/80 bg-slate-900/50 p-6 shadow-2xl shadow-cyan-950/30 backdrop-blur">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">
            Servicios definidos
          </p>
          <ul className="mt-5 space-y-4">
            {[
              ["unyx-storage-web", "Next.js · puerto 3000"],
              ["unyx-storage-api", "Fastify · puerto 4000"],
              ["unyx-storage-db", "PostgreSQL · puerto 5433"],
              ["unyx-storage-s3", "RustFS S3 · puertos 9000 / 9001"],
            ].map(([name, detail]) => (
              <li key={name} className="flex items-center justify-between gap-4">
                <span className="font-mono text-sm text-slate-200">{name}</span>
                <span className="text-right text-xs text-slate-500">{detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section
        id="estado"
        className="rounded-3xl border border-slate-800/80 bg-slate-900/40 p-6 sm:p-8"
      >
        <div className="mb-6">
          <h2 className="text-xl font-semibold text-white">
            Estado de la infraestructura
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Datos obtenidos en tiempo real desde los endpoints{" "}
            <code className="font-mono text-cyan-300">/health</code> y{" "}
            <code className="font-mono text-cyan-300">/ready</code> de la API.
          </p>
        </div>
        <ApiStatus />
      </section>

      <section className="grid gap-4 py-12 sm:grid-cols-2 lg:grid-cols-4">
        {capabilities.map((capability) => (
          <article
            key={capability.title}
            className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-5"
          >
            <capability.icon
              aria-hidden="true"
              className="h-5 w-5 text-cyan-400"
            />
            <h3 className="mt-4 text-sm font-semibold text-white">
              {capability.title}
            </h3>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              {capability.description}
            </p>
          </article>
        ))}
      </section>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-6 text-xs text-slate-500">
        <span>© 2026 UNYX SOLUTIONS · UNYX Storage v{UNYX_STORAGE_VERSION}</span>
        <span>Fase S01 — Inicialización de infraestructura</span>
      </footer>
    </main>
  );
}
