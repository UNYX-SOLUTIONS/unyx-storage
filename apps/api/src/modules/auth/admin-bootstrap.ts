import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { hashPassword, passwordSchema } from "./password.js";

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const BOOTSTRAP_LOCK_KEY = "unyx-storage:bootstrap-admin";

export class BootstrapAdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapAdminError";
  }
}

export interface BootstrapSuperAdminInput {
  prisma: PrismaClient;
  email: string;
  password: string;
  confirm: boolean;
  requestId?: string;
}

export interface BootstrapSuperAdminResult {
  id: string;
  email: string;
}

/**
 * Crea el primer SUPER_ADMIN de forma explícita, auditable y segura frente a
 * ejecuciones concurrentes. No sobrescribe usuarios existentes ni imprime
 * contraseñas. El bloqueo consultivo PostgreSQL serializa ejecuciones
 * simultáneas mientras se verifica la ausencia de un SUPER_ADMIN previo.
 */
export async function bootstrapSuperAdmin(
  input: BootstrapSuperAdminInput,
): Promise<BootstrapSuperAdminResult> {
  if (!input.confirm) {
    throw new BootstrapAdminError(
      "Autorización explícita requerida: ejecuta el comando con --confirm.",
    );
  }

  const emailResult = emailSchema.safeParse(input.email);
  if (!emailResult.success) {
    throw new BootstrapAdminError("El correo electrónico no es válido.");
  }
  const email = emailResult.data;

  const passwordResult = passwordSchema.safeParse(input.password);
  if (!passwordResult.success) {
    throw new BootstrapAdminError(
      "La contraseña debe tener entre 12 y 128 caracteres.",
    );
  }

  const passwordHash = await hashPassword(input.password);
  const requestId = input.requestId ?? `bootstrap-${randomUUID()}`;

  return input.prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${BOOTSTRAP_LOCK_KEY}::text)::bigint)`;

      const existingSuperAdmin = await tx.user.findFirst({
        where: { role: "SUPER_ADMIN" },
        select: { id: true },
      });
      if (existingSuperAdmin) {
        throw new BootstrapAdminError(
          "Ya existe un SUPER_ADMIN. No se realizaron cambios ni se sobrescribió ningún usuario.",
        );
      }

      const existingEmail = await tx.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existingEmail) {
        throw new BootstrapAdminError(
          "Ya existe un usuario con ese correo electrónico. No se realizaron cambios.",
        );
      }

      const created = await tx.user.create({
        data: {
          email,
          name: "Super Admin",
          passwordHash,
          role: "SUPER_ADMIN",
          status: "ACTIVE",
        },
        select: { id: true, email: true },
      });

      await tx.auditLog.create({
        data: {
          actorType: "SYSTEM",
          action: "ADMIN_BOOTSTRAPPED",
          resourceType: "user",
          resourceId: created.id,
          outcome: "SUCCESS",
          requestId,
          metadata: {
            role: "SUPER_ADMIN",
            trigger: "cli",
            first_super_admin: true,
          },
        },
      });

      return created;
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
}
