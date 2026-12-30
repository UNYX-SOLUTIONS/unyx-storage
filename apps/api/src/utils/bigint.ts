import { AppError } from "./app-error.js";

export const MAX_POSTGRES_BIGINT = 9_223_372_036_854_775_807n;

export function parseBigIntInput(value: number | string | bigint, field: string): bigint {
  let parsed: bigint;

  if (typeof value === "bigint") {
    parsed = value;
  } else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new AppError(400, "VALIDATION_ERROR", `${field} must be a safe integer.`);
    }
    parsed = BigInt(value);
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    parsed = BigInt(value.trim());
  } else {
    throw new AppError(400, "VALIDATION_ERROR", `${field} must be a non-negative integer.`);
  }

  if (parsed < 0n || parsed > MAX_POSTGRES_BIGINT) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `${field} is outside the supported 64-bit integer range.`,
    );
  }

  return parsed;
}

export function serializeBigInt(value: bigint | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toString();
}
