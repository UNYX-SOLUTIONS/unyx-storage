import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type ApiKeyEnvironment = "dev" | "live";

const PUBLIC_ID_BYTES = 8;
const SECRET_BYTES = 32;
const API_KEY_PATTERN = /^(unyx_(?:dev|live)_[a-f0-9]{16})_([a-f0-9]{64})$/;

export interface GeneratedApiKey {
  fullKey: string;
  keyPrefix: string;
  keyHash: string;
}

export function generateApiKey(
  hashSecret: string,
  environment: ApiKeyEnvironment,
): GeneratedApiKey {
  const publicId = randomBytes(PUBLIC_ID_BYTES).toString("hex");
  const secretPart = randomBytes(SECRET_BYTES).toString("hex");
  const keyPrefix = `unyx_${environment}_${publicId}`;
  const fullKey = `${keyPrefix}_${secretPart}`;

  return {
    fullKey,
    keyPrefix,
    keyHash: hashApiKey(fullKey, hashSecret),
  };
}

export function hashApiKey(fullKey: string, hashSecret: string): string {
  return createHmac("sha256", hashSecret).update(fullKey).digest("hex");
}

export function parseApiKeyPrefix(fullKey: string): string | null {
  const match = API_KEY_PATTERN.exec(fullKey);
  return match?.[1] ?? null;
}

export function verifyApiKeyHash(
  fullKey: string,
  expectedHash: string,
  hashSecret: string,
): boolean {
  if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
    return false;
  }

  const actual = Buffer.from(hashApiKey(fullKey, hashSecret), "hex");
  const expected = Buffer.from(expectedHash, "hex");

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
