import { describe, expect, it } from "vitest";
import {
  generateApiKey,
  hashApiKey,
  parseApiKeyPrefix,
  verifyApiKeyHash,
} from "../src/modules/api-keys/api-key.crypto.js";

const SECRET = "unit-test-api-key-hash-secret-0123456789abcdef";

describe("API key cryptography", () => {
  it("generates a structured key with a separate public prefix and secret", () => {
    const generated = generateApiKey(SECRET, "dev");

    expect(generated.fullKey).toMatch(
      /^unyx_dev_[a-f0-9]{16}_[a-f0-9]{64}$/,
    );
    expect(generated.keyPrefix).toMatch(/^unyx_dev_[a-f0-9]{16}$/);
    expect(generated.fullKey.startsWith(`${generated.keyPrefix}_`)).toBe(true);
    expect(generated.keyPrefix).not.toContain(
      generated.fullKey.slice(generated.keyPrefix.length + 1),
    );
    expect(generated.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(generated.keyHash).toBe(hashApiKey(generated.fullKey, SECRET));
  });

  it("generates unique keys", () => {
    const first = generateApiKey(SECRET, "dev");
    const second = generateApiKey(SECRET, "dev");

    expect(first.fullKey).not.toBe(second.fullKey);
    expect(first.keyPrefix).not.toBe(second.keyPrefix);
  });

  it("parses the public prefix and rejects malformed keys", () => {
    const generated = generateApiKey(SECRET, "live");
    expect(parseApiKeyPrefix(generated.fullKey)).toBe(generated.keyPrefix);
    expect(generated.fullKey.startsWith("unyx_live_")).toBe(true);

    expect(parseApiKeyPrefix("")).toBeNull();
    expect(parseApiKeyPrefix("unyx_dev_short_secret")).toBeNull();
    expect(parseApiKeyPrefix(`${generated.fullKey}extra`)).toBeNull();
    expect(parseApiKeyPrefix(generated.fullKey.replace("unyx_live_", "unyx_test_"))).toBeNull();
  });

  it("verifies hashes in constant-time-safe form and rejects wrong values", () => {
    const generated = generateApiKey(SECRET, "dev");

    expect(
      verifyApiKeyHash(generated.fullKey, generated.keyHash, SECRET),
    ).toBe(true);
    expect(
      verifyApiKeyHash(`${generated.fullKey}x`, generated.keyHash, SECRET),
    ).toBe(false);
    expect(
      verifyApiKeyHash(generated.fullKey, generated.keyHash, `${SECRET}changed`),
    ).toBe(false);
    expect(verifyApiKeyHash(generated.fullKey, "not-hex", SECRET)).toBe(false);
    expect(verifyApiKeyHash(generated.fullKey, "00".repeat(32), SECRET)).toBe(false);
  });
});
