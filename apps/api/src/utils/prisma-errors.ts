import { Prisma } from "@prisma/client";

export function isPrismaError(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === code
  );
}

const RETRYABLE_TRANSACTION_CODES = new Set([
  "P1001", // Can't reach database server
  "P1002", // Database server timeout
  "P1008", // Operations timed out
  "P1017", // Server closed the connection
  "P2024", // Timed out fetching a new connection from the pool
  "P2028", // Transaction API error (already closed / unable to start)
  "P2034", // Transaction failed due to write conflict or deadlock
]);

/**
 * Errores transitorios de conexión/transacción Prisma que justifican un
 * reintento acotado de la persistencia posterior a una subida a R2.
 */
export function isRetryablePrismaTransactionError(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && RETRYABLE_TRANSACTION_CODES.has(code)) {
      return true;
    }
  }
  if (error instanceof Error) {
    return /transaction already closed|unable to start a transaction|timed out fetching a new connection|can't reach database server/i.test(
      error.message,
    );
  }
  return false;
}
