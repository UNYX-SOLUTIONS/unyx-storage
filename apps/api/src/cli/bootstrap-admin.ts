import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { loadConfig } from "../config/env.js";
import { createPrismaClient } from "../config/prisma.js";
import {
  BootstrapAdminError,
  bootstrapSuperAdmin,
} from "../modules/auth/admin-bootstrap.js";

const USAGE = [
  "Uso: node dist/cli/bootstrap-admin.js --confirm",
  "Crea el primer SUPER_ADMIN de UNYX Storage (CLI manual, sin endpoint público).",
  "",
  "Requisitos:",
  "  - --confirm obligatorio para autorizar explícitamente la operación.",
  "  - ADMIN_EMAIL o ingreso interactivo del correo.",
  "  - Contraseña por prompt oculto; para automatización controlada puede",
  "    definirse ADMIN_PASSWORD en el entorno (nunca en argumentos ni archivos versionados).",
  "  - No sobrescribe usuarios ni ejecuta cambios si ya existe un SUPER_ADMIN.",
].join("\n");

function promptLine(promptText: string): Promise<string> {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return readline
    .question(promptText)
    .then((answer) => answer.trim())
    .finally(() => readline.close());
}

function promptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return promptLine(promptText);
  }

  return new Promise((resolve) => {
    process.stdout.write(promptText);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let value = "";

    const cleanup = (): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
    };

    const onData = (chunk: string): void => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          process.exit(1);
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += character;
      }
    };

    stdin.on("data", onData);
  });
}

function fail(error: unknown): never {
  if (error instanceof BootstrapAdminError) {
    console.error(`admin:bootstrap falló: ${error.message}`);
  } else if (error instanceof z.ZodError) {
    console.error(
      "admin:bootstrap falló: datos inválidos (correo o contraseña).",
    );
  } else {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof (error as { code?: unknown }).code === "string"
        ? ` (código: ${(error as { code: string }).code})`
        : "";
    console.error(
      `admin:bootstrap falló: error interno${code}. Revisa la conexión a PostgreSQL y los logs; no se muestran detalles sensibles.`,
    );
  }
  process.exit(1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const unknownArgs = args.filter((arg) => arg !== "--confirm");
  if (unknownArgs.length > 0) {
    console.error(`Argumentos no reconocidos: ${unknownArgs.join(" ")}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const confirm = args.includes("--confirm");
  if (!confirm) {
    console.error(
      "admin:bootstrap requiere autorización explícita con --confirm. No se realizaron cambios.",
    );
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(
      `admin:bootstrap falló: configuración inválida (${error instanceof Error ? error.message : "error desconocido"}).`,
    );
    process.exitCode = 1;
    return;
  }

  let email = process.env.ADMIN_EMAIL?.trim().toLowerCase() ?? "";
  if (!email) {
    if (!process.stdin.isTTY) {
      console.error(
        "admin:bootstrap falló: define ADMIN_EMAIL en un entorno no interactivo.",
      );
      process.exitCode = 1;
      return;
    }
    email = (await promptLine("Email del SUPER_ADMIN: ")).trim().toLowerCase();
  }

  let password = process.env.ADMIN_PASSWORD ?? "";
  if (!password) {
    if (!process.stdin.isTTY) {
      console.error(
        "admin:bootstrap falló: en entorno no interactivo define ADMIN_PASSWORD en el entorno (nunca como argumento).",
      );
      process.exitCode = 1;
      return;
    }
    password = await promptSecret(
      "Contraseña del SUPER_ADMIN (mínimo 12 caracteres): ",
    );
  }

  const prisma = createPrismaClient(config);
  try {
    const created = await bootstrapSuperAdmin({
      prisma,
      email,
      password,
      confirm,
    });
    console.log(`SUPER_ADMIN creado: ${created.email} (id=${created.id})`);
    console.log(
      "Auditoría registrada como ADMIN_BOOTSTRAPPED. La contraseña no se imprimió ni se almacenó en texto plano.",
    );
  } catch (error) {
    fail(error);
  } finally {
    await prisma.$disconnect();
  }
}

try {
  await main();
} catch (error) {
  fail(error);
}
