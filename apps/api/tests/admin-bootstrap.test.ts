import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  BootstrapAdminError,
  bootstrapSuperAdmin,
} from "../src/modules/auth/admin-bootstrap.js";

const fakePrisma = {} as PrismaClient;

describe("bootstrapSuperAdmin", () => {
  it("requires explicit --confirm authorization before touching the database", async () => {
    await expect(
      bootstrapSuperAdmin({
        prisma: fakePrisma,
        email: "admin@unyxsolutions.com",
        password: "StrongPassword-0123456789",
        confirm: false,
      }),
    ).rejects.toBeInstanceOf(BootstrapAdminError);
  });

  it("validates email and password before hashing or connecting", async () => {
    await expect(
      bootstrapSuperAdmin({
        prisma: fakePrisma,
        email: "not-an-email",
        password: "StrongPassword-0123456789",
        confirm: true,
      }),
    ).rejects.toThrow(/correo electrónico/);
    await expect(
      bootstrapSuperAdmin({
        prisma: fakePrisma,
        email: "admin@unyxsolutions.com",
        password: "short",
        confirm: true,
      }),
    ).rejects.toThrow(/12 y 128/);
  });
});
