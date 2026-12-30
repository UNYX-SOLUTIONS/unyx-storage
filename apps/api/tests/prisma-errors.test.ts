import { describe, expect, it } from "vitest";
import {
  isPrismaError,
  isRetryablePrismaTransactionError,
} from "../src/utils/prisma-errors.js";

describe("isRetryablePrismaTransactionError", () => {
  it("clasifica códigos transitorios de transacción/conexión Prisma", () => {
    for (const code of ["P1001", "P1017", "P2024", "P2028", "P2034"]) {
      expect(isRetryablePrismaTransactionError({ code })).toBe(true);
    }
  });

  it("no reintenta errores de validación o restricciones no transitorias", () => {
    for (const code of ["P2002", "P2025", "P2003", "UNKNOWN"]) {
      expect(isRetryablePrismaTransactionError({ code })).toBe(false);
    }
    expect(isRetryablePrismaTransactionError(new Error("Unique constraint failed"))).toBe(false);
    expect(isPrismaError({ code: "P2028" }, "P2028")).toBe(false);
  });

  it("reconoce mensajes de transacción ya cerrada o conexión agotada", () => {
    expect(
      isRetryablePrismaTransactionError(
        new Error("Transaction already closed: A query cannot be executed on an expired transaction."),
      ),
    ).toBe(true);
    expect(
      isRetryablePrismaTransactionError(
        new Error("Timed out fetching a new connection from the connection pool."),
      ),
    ).toBe(true);
  });
});
