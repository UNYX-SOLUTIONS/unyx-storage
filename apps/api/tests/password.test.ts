import { describe, expect, it } from "vitest";
import {
  hashPassword,
  isArgon2idHash,
  passwordSchema,
  verifyPassword,
} from "../src/modules/auth/password.js";

describe("password hashing (Argon2id)", () => {
  it("hashes with Argon2id and never stores the plaintext", async () => {
    const password = "Correct-Horse-Battery-2026";
    const hash = await hashPassword(password);

    expect(isArgon2idHash(hash)).toBe(true);
    expect(hash).not.toContain(password);
    expect(hash).not.toBe(password);
  });

  it("verifies the correct password and rejects a wrong password", async () => {
    const hash = await hashPassword("Correct-Horse-Battery-2026");

    await expect(
      verifyPassword(hash, "Correct-Horse-Battery-2026"),
    ).resolves.toBe(true);
    await expect(verifyPassword(hash, "wrong-password")).resolves.toBe(false);
  });

  it("uses a different salt for each hash", async () => {
    const first = await hashPassword("Correct-Horse-Battery-2026");
    const second = await hashPassword("Correct-Horse-Battery-2026");
    expect(first).not.toBe(second);
  });

  it("returns false for malformed hashes instead of throwing", async () => {
    await expect(verifyPassword("not-an-argon-hash", "anything")).resolves.toBe(
      false,
    );
  });

  it("enforces the password length policy", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("12345678901").success).toBe(false);
    expect(passwordSchema.safeParse("123456789012").success).toBe(true);
  });
});
