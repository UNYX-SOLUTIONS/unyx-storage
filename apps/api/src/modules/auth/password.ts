import { Algorithm, hash, verify } from "@node-rs/argon2";
import { z } from "zod";

export const passwordSchema = z.string().min(12).max(128);

const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  encodedHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(encodedHash, password);
  } catch {
    return false;
  }
}

export function isArgon2idHash(encodedHash: string): boolean {
  return encodedHash.startsWith("$argon2id$");
}
