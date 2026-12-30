import { createHash } from "node:crypto";
import type { Readable } from "node:stream";

/**
 * Hash SHA-256 de un buffer o cadena. Es independiente del ETag del proveedor:
 * el ETag no debe asumirse como MD5 ni como SHA-256.
 */
export function sha256Buffer(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Calcula SHA-256 consumiendo un stream sin cargarlo completo en memoria.
 */
export async function sha256Stream(stream: Readable): Promise<string> {
  const hash = createHash("sha256");

  for await (const chunk of stream) {
    hash.update(chunk as Uint8Array | string);
  }

  return hash.digest("hex");
}
