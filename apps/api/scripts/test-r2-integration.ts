import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { deflateSync } from "node:zlib";
import {
  StorageProviderError,
  type StorageObject,
} from "@unyx/shared";
import { loadConfig } from "../src/config/env.js";
import {
  createStorageProvider,
  type StorageProvider,
} from "../src/providers/storage/index.js";
import { sha256Buffer, sha256Stream } from "../src/utils/sha256.js";

const EXPECTED_BUCKET = "unyx-storage-dev";
const READINESS_PREFIX = "tests/readiness/";
const BENCHMARK_REPETITIONS = 3;
const BENCHMARK_SIZES = [
  { label: "100 KB", bytes: 100 * 1024 },
  { label: "500 KB", bytes: 500 * 1024 },
  { label: "1 MB", bytes: 1024 * 1024 },
  { label: "5 MB", bytes: 5 * 1024 * 1024 },
  { label: "10 MB", bytes: 10 * 1024 * 1024 },
];
const MULTIPART_SIZE_BYTES = 12 * 1024 * 1024;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function sumBytes(objects: StorageObject[]): number {
  return objects.reduce((total, object) => total + object.size, 0);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle] as number;
  }
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value =
        value & 1 ? (0xedb88320 ^ (value >>> 1)) >>> 0 : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function createTestPng(width = 320, height = 180): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 3;
      raw[offset] = Math.floor((x * 255) / width);
      raw[offset + 1] = Math.floor((y * 255) / height);
      raw[offset + 2] = (x + y) % 256;
    }
  }

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function createTestPdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function createDeterministicBuffer(size: number): Buffer {
  const pattern = Buffer.alloc(256);
  for (let index = 0; index < 256; index += 1) {
    pattern[index] = index;
  }

  const buffer = Buffer.allocUnsafe(size);
  for (let offset = 0; offset < size; offset += 256) {
    pattern.copy(buffer, offset, 0, Math.min(256, size - offset));
  }
  return buffer;
}

function createChunkedStream(buffer: Buffer, chunkSize: number): Readable {
  async function* generate(): AsyncGenerator<Buffer> {
    for (let offset = 0; offset < buffer.length; offset += chunkSize) {
      yield buffer.subarray(offset, Math.min(offset + chunkSize, buffer.length));
    }
  }

  return Readable.from(generate());
}

interface ListedInventory {
  objects: StorageObject[];
  pages: number;
}

async function listAllObjects(
  provider: StorageProvider,
  prefix?: string,
): Promise<ListedInventory> {
  const objects: StorageObject[] = [];
  let continuationToken: string | undefined;
  let pages = 0;

  do {
    const page = await provider.list({
      ...(prefix !== undefined ? { prefix } : {}),
      maxKeys: 1000,
      ...(continuationToken ? { continuationToken } : {}),
    });
    pages += 1;
    objects.push(...page.objects);

    if (page.truncated && !page.nextContinuationToken) {
      throw new Error("Truncated list response without continuation token.");
    }
    continuationToken = page.truncated
      ? page.nextContinuationToken
      : undefined;
  } while (continuationToken);

  return { objects, pages };
}

async function fetchBuffer(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Buffer }> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(45_000),
  });
  const body = Buffer.from(await response.arrayBuffer());
  return { status: response.status, body };
}

async function readProviderErrorCode(
  operation: () => Promise<unknown>,
): Promise<string> {
  try {
    await operation();
    return "NO_ERROR";
  } catch (error) {
    if (error instanceof StorageProviderError) {
      return error.code;
    }
    throw error;
  }
}

async function askCleanupConfirmation(): Promise<string> {
  const confirmArg = process.argv.find((arg) =>
    arg.startsWith("--confirm-cleanup="),
  );
  if (confirmArg) {
    return confirmArg.slice("--confirm-cleanup=".length).trim();
  }

  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return (
      await readline.question(
        "Escribe ELIMINAR para confirmar la eliminación de los objetos de esta sesión: ",
      )
    ).trim();
  } finally {
    readline.close();
  }
}

interface CleanupResult {
  confirmed: boolean;
  deleted: number;
  remainingSessionObjects: number;
}

async function cleanupSessionObjects(
  provider: StorageProvider,
  sessionPrefix: string,
  createdKeys: Set<string>,
): Promise<CleanupResult> {
  const sessionObjects = (
    await listAllObjects(provider, sessionPrefix)
  ).objects.filter((object) => object.key.startsWith(sessionPrefix));

  if (sessionObjects.length === 0) {
    console.log("[S02] 14. Limpieza: no hay objetos de la sesión en el bucket.");
    return { confirmed: true, deleted: 0, remainingSessionObjects: 0 };
  }

  const candidates = sessionObjects.filter((object) =>
    createdKeys.has(object.key),
  );
  const untracked = sessionObjects.filter(
    (object) => !createdKeys.has(object.key),
  );

  console.log(
    `[S02] 14. Limpieza controlada: ${candidates.length} objetos registrados (${sumBytes(candidates)} bytes).`,
  );
  if (untracked.length > 0) {
    console.log(
      `  Objetos no registrados por esta sesión (no se eliminarán): ${untracked.length}`,
    );
    for (const object of untracked) {
      console.log(`  - ${object.key} (${object.size} bytes)`);
    }
  }

  if (candidates.length === 0) {
    return {
      confirmed: false,
      deleted: 0,
      remainingSessionObjects: sessionObjects.length,
    };
  }

  const answer = await askCleanupConfirmation();
  if (answer !== "ELIMINAR") {
    console.log("[S02] 14. Limpieza cancelada. No se eliminó ningún objeto.");
    console.log("[S02] Inventario pendiente de la sesión:");
    for (const object of sessionObjects) {
      console.log(`  - ${object.key} (${object.size} bytes)`);
    }
    return {
      confirmed: false,
      deleted: 0,
      remainingSessionObjects: sessionObjects.length,
    };
  }

  let deleted = 0;
  for (const object of candidates) {
    assert(object.key.startsWith(sessionPrefix), "Refusing to delete outside session prefix.");
    assert(createdKeys.has(object.key), "Refusing to delete an unregistered object.");
    await provider.delete(object.key);
    deleted += 1;
  }

  const remaining = (
    await listAllObjects(provider, sessionPrefix)
  ).objects.filter(
    (object) =>
      object.key.startsWith(sessionPrefix) && createdKeys.has(object.key),
  );

  console.log(
    `[S02] 14. Limpieza completada: eliminados=${deleted}, restantes_sesion=${remaining.length}`,
  );

  if (remaining.length > 0) {
    throw new Error("Session objects remain after cleanup.");
  }

  return {
    confirmed: true,
    deleted,
    remainingSessionObjects: 0,
  };
}

interface BenchmarkRow {
  label: string;
  bytes: number;
  repetition: number;
  uploadSeconds: number;
  downloadSeconds: number;
  uploadMbps: number;
  downloadMbps: number;
  sourceSha256: string;
  destinationSha256: string;
  shaMatch: boolean;
  result: "OK" | "FAILED";
  etag: string;
  objectKey: string;
}

async function main(): Promise<void> {
  const config = loadConfig();
  assert(config.storage.provider === "r2", "STORAGE_PROVIDER must be r2.");
  assert(
    config.storage.r2.bucket === EXPECTED_BUCKET,
    "Integration tests must run exclusively against unyx-storage-dev.",
  );

  const provider = createStorageProvider(config);
  const sessionId = randomUUID();
  const sessionPrefix = `tests/s02/session-${sessionId}/`;
  const createdKeys = new Set<string>();

  console.log("[S02] Inicio de pruebas de integración R2");
  console.log(`[S02] Sesión: ${sessionId}`);
  console.log(`[S02] Prefijo: ${sessionPrefix}`);

  let exitCode = 0;

  try {
    // 1. Verificación de conexión (solo lectura, bajo costo)
    const probeStart = performance.now();
    const probe = await provider.list({ prefix: READINESS_PREFIX, maxKeys: 1 });
    console.log(
      `[S02] 1. Conexión verificada: list OK (${round(performance.now() - probeStart, 2)} ms, objetos_en_prefijo=${probe.objects.length})`,
    );

    // 2. Inventario inicial
    const initialInventory = await listAllObjects(provider);
    const initialKeys = new Set(initialInventory.objects.map((object) => object.key));
    console.log(
      `[S02] 2. Inventario inicial: objetos=${initialInventory.objects.length}, bytes=${sumBytes(initialInventory.objects)}, paginas=${initialInventory.pages}`,
    );

    // 3-7. Texto: upload, exists, metadata, download, SHA-256
    const textPayload = Buffer.from(
      [
        "UNYX Storage S02 integration test",
        `session=${sessionId}`,
        `timestamp=${new Date().toISOString()}`,
        `nonce=${randomUUID()}`,
        "",
      ].join("\n"),
      "utf8",
    );
    const textSourceSha = sha256Buffer(textPayload);
    const textKey = `${sessionPrefix}text/hello-${randomUUID()}.txt`;
    createdKeys.add(textKey);

    const textUploadStart = performance.now();
    const textUpload = await provider.upload(textKey, textPayload, {
      contentType: "text/plain; charset=utf-8",
      metadata: { "session-id": sessionId, "test-type": "text" },
    });
    const textUploadSeconds = (performance.now() - textUploadStart) / 1000;

    const textExists = await provider.exists(textKey);
    assert(textExists, "exists() should return true for the uploaded text object.");

    const textMetadata = await provider.getMetadata(textKey);
    assert(textMetadata.size === textPayload.length, "Text metadata size mismatch.");
    assert(
      textMetadata.contentType?.startsWith("text/plain") === true,
      "Text content type mismatch.",
    );
    assert(
      textMetadata.metadata?.["session-id"] === sessionId,
      "Text custom metadata mismatch.",
    );

    const textDownload = await provider.download(textKey);
    const textDestinationSha = await sha256Stream(textDownload.body);
    const textMatches =
      textDestinationSha === textSourceSha &&
      textDownload.object.size === textPayload.length;
    assert(textMatches, "Text SHA-256 verification failed.");

    console.log(`[S02] 3. Texto cargado: key=${textKey}, bytes=${textPayload.length}`);
    console.log(`[S02] 4. exists() = ${textExists}`);
    console.log(
      `[S02] 5. Metadatos: size=${textMetadata.size}, contentType=${textMetadata.contentType}, etag=${textMetadata.etag ?? "n/a"}`,
    );
    console.log(
      `[S02] 6-7. Descarga verificada: sha256_origen=${textSourceSha}, sha256_destino=${textDestinationSha}, coincide=${textMatches}, tiempo_carga_s=${round(textUploadSeconds)}`,
    );

    // 8-9. Imagen PNG
    const pngPayload = createTestPng(320, 180);
    const pngSourceSha = sha256Buffer(pngPayload);
    const imageKey = `${sessionPrefix}images/test-${randomUUID()}.png`;
    createdKeys.add(imageKey);

    const imageUploadStart = performance.now();
    const imageUpload = await provider.upload(imageKey, pngPayload, {
      contentType: "image/png",
      metadata: { "session-id": sessionId, "test-type": "image" },
    });
    const imageUploadSeconds = (performance.now() - imageUploadStart) / 1000;
    const imageDownload = await provider.download(imageKey);
    const imageDestinationSha = await sha256Stream(imageDownload.body);
    const imageMatches =
      imageDestinationSha === pngSourceSha &&
      imageDownload.object.size === pngPayload.length;
    assert(imageMatches, "Image SHA-256 verification failed.");
    assert(pngPayload.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "Generated PNG signature invalid.");

    console.log(
      `[S02] 8-9. Imagen PNG: key=${imageKey}, bytes=${pngPayload.length}, contentType=${imageUpload.contentType}, etag=${imageUpload.etag ?? "n/a"}, sha256=${pngSourceSha}, coincide=${imageMatches}, tiempo_carga_s=${round(imageUploadSeconds)}`,
    );

    // 10-11. PDF
    const pdfPayload = createTestPdf();
    const pdfSourceSha = sha256Buffer(pdfPayload);
    const pdfKey = `${sessionPrefix}pdf/test-${randomUUID()}.pdf`;
    createdKeys.add(pdfKey);

    const pdfUploadStart = performance.now();
    const pdfUpload = await provider.upload(pdfKey, pdfPayload, {
      contentType: "application/pdf",
      metadata: { "session-id": sessionId, "test-type": "pdf" },
    });
    const pdfUploadSeconds = (performance.now() - pdfUploadStart) / 1000;
    const pdfDownload = await provider.download(pdfKey);
    const pdfDestinationSha = await sha256Stream(pdfDownload.body);
    const pdfMatches =
      pdfDestinationSha === pdfSourceSha &&
      pdfDownload.object.size === pdfPayload.length;
    assert(pdfMatches, "PDF SHA-256 verification failed.");

    console.log(
      `[S02] 10-11. PDF: key=${pdfKey}, bytes=${pdfPayload.length}, contentType=${pdfUpload.contentType}, etag=${pdfUpload.etag ?? "n/a"}, sha256=${pdfSourceSha}, coincide=${pdfMatches}, tiempo_carga_s=${round(pdfUploadSeconds)}`,
    );

    // 12. URL firmada GET
    const signedGet = await provider.createSignedDownloadUrl(imageKey, {
      expiresInSeconds: 300,
    });
    const signedGetExpiresParam = new URL(signedGet.url).searchParams.get(
      "X-Amz-Expires",
    );
    const signedGetResponse = await fetchBuffer(signedGet.url);
    const signedGetSha = sha256Buffer(signedGetResponse.body);
    assert(signedGetResponse.status === 200, "Signed GET URL returned non-200 status.");
    assert(signedGetSha === pngSourceSha, "Signed GET URL content SHA mismatch.");
    assert(signedGet.method === "GET", "Signed GET method mismatch.");
    assert(signedGetExpiresParam === "300", "Signed GET URL expiration mismatch.");
    console.log(
      `[S02] 12. URL firmada GET verificada: status=${signedGetResponse.status}, bytes=${signedGetResponse.body.length}, sha_coincide=true, expiracion_s=${signedGetExpiresParam}, url_impresa=false`,
    );

    // 13. URL firmada PUT
    const signedPutKey = `${sessionPrefix}signed-put/test-${randomUUID()}.txt`;
    const signedPutPayload = Buffer.from(
      `UNYX Storage S02 signed PUT\nsession=${sessionId}\nnonce=${randomUUID()}\n`,
      "utf8",
    );
    const signedPutSourceSha = sha256Buffer(signedPutPayload);
    createdKeys.add(signedPutKey);
    const signedPut = await provider.createSignedUploadUrl(signedPutKey, {
      contentType: "text/plain; charset=utf-8",
      expiresInSeconds: 300,
    });
    const signedPutResponse = await fetchBuffer(signedPut.url, {
      method: "PUT",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: signedPutPayload,
    });
    assert(
      signedPutResponse.status >= 200 && signedPutResponse.status < 300,
      "Signed PUT URL upload failed.",
    );
    const signedPutDownload = await provider.download(signedPutKey);
    const signedPutDestinationSha = await sha256Stream(signedPutDownload.body);
    assert(
      signedPutDestinationSha === signedPutSourceSha,
      "Signed PUT object SHA mismatch.",
    );
    console.log(
      `[S02] 13. URL firmada PUT verificada: status=${signedPutResponse.status}, bytes=${signedPutPayload.length}, sha_coincide=true, url_impresa=false`,
    );

    // 14. Listado con paginación (4 objetos, páginas de 2)
    const paginationObjects: string[] = [];
    for (let index = 1; index <= 4; index += 1) {
      const key = `${sessionPrefix}pagination/item-${index}-${randomUUID()}.txt`;
      createdKeys.add(key);
      paginationObjects.push(key);
      await provider.upload(key, Buffer.from(`pagination item ${index}\n`), {
        contentType: "text/plain; charset=utf-8",
      });
    }

    const paginationPrefix = `${sessionPrefix}pagination/`;
    const paginatedKeys: string[] = [];
    let paginationToken: string | undefined;
    let paginationPages = 0;
    do {
      const page = await provider.list({
        prefix: paginationPrefix,
        maxKeys: 2,
        ...(paginationToken ? { continuationToken: paginationToken } : {}),
      });
      paginationPages += 1;
      paginatedKeys.push(...page.objects.map((object) => object.key));
      if (page.truncated && !page.nextContinuationToken) {
        throw new Error("Pagination response was truncated without continuation token.");
      }
      paginationToken = page.truncated
        ? page.nextContinuationToken
        : undefined;
    } while (paginationToken);

    const uniquePaginatedKeys = new Set(paginatedKeys);
    assert(paginationPages >= 2, "Pagination did not return multiple pages.");
    assert(uniquePaginatedKeys.size === 4, "Pagination returned unexpected object count.");
    assert(
      paginationObjects.every((key) => uniquePaginatedKeys.has(key)),
      "Pagination missed session objects.",
    );
    console.log(
      `[S02] 14. Paginación verificada: paginas=${paginationPages}, objetos=${uniquePaginatedKeys.size}, prefijo=${paginationPrefix}`,
    );

    // 15. Objeto inexistente y delete idempotente
    const missingKey = `${sessionPrefix}missing/never-created.bin`;
    const missingExists = await provider.exists(missingKey);
    const missingMetadataCode = await readProviderErrorCode(() =>
      provider.getMetadata(missingKey),
    );
    const missingDownloadCode = await readProviderErrorCode(() =>
      provider.download(missingKey),
    );
    await provider.delete(missingKey);
    assert(missingExists === false, "exists() should return false for a missing object.");
    assert(
      missingMetadataCode === "OBJECT_NOT_FOUND",
      `Unexpected getMetadata error code for missing object: ${missingMetadataCode}`,
    );
    assert(
      missingDownloadCode === "OBJECT_NOT_FOUND",
      `Unexpected download error code for missing object: ${missingDownloadCode}`,
    );
    console.log(
      `[S02] 15. Objeto inexistente: exists=${missingExists}, getMetadata=${missingMetadataCode}, download=${missingDownloadCode}, delete_idempotente=OK`,
    );

    // 16. Multipart upload con stream de 12 MiB
    const multipartPayload = createDeterministicBuffer(MULTIPART_SIZE_BYTES);
    const multipartSourceSha = sha256Buffer(multipartPayload);
    const multipartKey = `${sessionPrefix}multipart/stream-${randomUUID()}.bin`;
    createdKeys.add(multipartKey);

    const multipartUploadStart = performance.now();
    const multipartUpload = await provider.upload(
      multipartKey,
      createChunkedStream(multipartPayload, 1024 * 1024),
      {
        contentType: "application/octet-stream",
        contentLength: multipartPayload.length,
        metadata: { "session-id": sessionId, "test-type": "multipart" },
      },
    );
    const multipartUploadSeconds = (performance.now() - multipartUploadStart) / 1000;
    const multipartEtagIsMultipart = Boolean(multipartUpload.etag?.includes("-"));
    const multipartDownload = await provider.download(multipartKey);
    const multipartDestinationSha = await sha256Stream(multipartDownload.body);
    const multipartMatches =
      multipartDestinationSha === multipartSourceSha &&
      multipartDownload.object.size === MULTIPART_SIZE_BYTES;
    assert(multipartMatches, "Multipart upload SHA-256 verification failed.");
    assert(
      multipartEtagIsMultipart,
      "Multipart upload did not return a multipart ETag marker.",
    );
    console.log(
      `[S02] 16. Multipart upload: key=${multipartKey}, bytes=${MULTIPART_SIZE_BYTES}, etag=${multipartUpload.etag ?? "n/a"}, multipart_etag=${multipartEtagIsMultipart}, sha256=${multipartSourceSha}, coincide=${multipartMatches}, tiempo_carga_s=${round(multipartUploadSeconds)}`,
    );

    // 17. Inventario final (antes de limpieza)
    const finalInventory = await listAllObjects(provider);
    const finalKeys = new Set(finalInventory.objects.map((object) => object.key));
    const sessionInventory = finalInventory.objects.filter((object) =>
      object.key.startsWith(sessionPrefix),
    );
    const preexistingPreserved = [...initialKeys].every((key) => finalKeys.has(key));
    assert(preexistingPreserved, "A pre-existing object disappeared during tests.");
    console.log(
      `[S02] 17. Inventario final: objetos=${finalInventory.objects.length}, bytes=${sumBytes(finalInventory.objects)}, sesion_objetos=${sessionInventory.length}, sesion_bytes=${sumBytes(sessionInventory)}, preexistentes_intactos=${preexistingPreserved}, paginas=${finalInventory.pages}`,
    );

    // 18. Benchmark: 100KB, 500KB, 1MB, 5MB, 10MB; 3 repeticiones
    const benchmarkRows: BenchmarkRow[] = [];
    const benchmarkSummary: Array<Record<string, string | number>> = [];

    for (const size of BENCHMARK_SIZES) {
      const payload = createDeterministicBuffer(size.bytes);
      const sourceSha256 = sha256Buffer(payload);
      const rowsForSize: BenchmarkRow[] = [];

      for (let repetition = 1; repetition <= BENCHMARK_REPETITIONS; repetition += 1) {
        const safeLabel = size.label.toLowerCase().replace(/\s+/g, "_");
        const key = `${sessionPrefix}benchmark/${safeLabel}-${repetition}-${randomUUID()}.bin`;
        createdKeys.add(key);

        const uploadStart = performance.now();
        const uploaded = await provider.upload(key, payload, {
          contentType: "application/octet-stream",
          metadata: { "session-id": sessionId, "test-type": "benchmark" },
        });
        const uploadSeconds = (performance.now() - uploadStart) / 1000;

        const downloadStart = performance.now();
        const downloaded = await provider.download(key);
        const destinationSha256 = await sha256Stream(downloaded.body);
        const downloadSeconds = (performance.now() - downloadStart) / 1000;

        const shaMatch =
          destinationSha256 === sourceSha256 &&
          downloaded.object.size === size.bytes;
        const row: BenchmarkRow = {
          label: size.label,
          bytes: size.bytes,
          repetition,
          uploadSeconds: round(uploadSeconds, 4),
          downloadSeconds: round(downloadSeconds, 4),
          uploadMbps: round(size.bytes / uploadSeconds / 1_000_000, 3),
          downloadMbps: round(size.bytes / downloadSeconds / 1_000_000, 3),
          sourceSha256,
          destinationSha256,
          shaMatch,
          result: shaMatch ? "OK" : "FAILED",
          etag: uploaded.etag ?? "",
          objectKey: key,
        };
        rowsForSize.push(row);
        benchmarkRows.push(row);
        assert(shaMatch, `Benchmark SHA-256 mismatch for ${size.label} repetition ${repetition}.`);
      }

      const uploadMedian = median(rowsForSize.map((row) => row.uploadSeconds));
      const downloadMedian = median(rowsForSize.map((row) => row.downloadSeconds));
      const summaryRow = {
        Tamaño: size.label,
        Bytes: size.bytes,
        Repeticiones: rowsForSize.length,
        "Subida mediana (s)": round(uploadMedian, 4),
        "Descarga mediana (s)": round(downloadMedian, 4),
        "Subida mediana (MB/s)": round(size.bytes / uploadMedian / 1_000_000, 3),
        "Descarga mediana (MB/s)": round(size.bytes / downloadMedian / 1_000_000, 3),
        "SHA-256 origen": sourceSha256,
        "SHA-256 destino": rowsForSize[0]?.destinationSha256 ?? "",
        Resultado: rowsForSize.every((row) => row.result === "OK") ? "OK" : "FAILED",
      };
      benchmarkSummary.push(summaryRow);

      console.log(
        `[S02] 18. Benchmark ${size.label}: bytes=${size.bytes}, subida_mediana_s=${summaryRow["Subida mediana (s)"]}, descarga_mediana_s=${summaryRow["Descarga mediana (s)"]}, subida_mediana_MB_s=${summaryRow["Subida mediana (MB/s)"]}, descarga_mediana_MB_s=${summaryRow["Descarga mediana (MB/s)"]}, sha_origen=${sourceSha256}, sha_destino=${summaryRow["SHA-256 destino"]}, resultado=${summaryRow.Resultado}`,
      );
    }

    console.log("[S02] Benchmark detallado (3 repeticiones por tamaño):");
    for (const row of benchmarkRows) {
      console.log(
        `  ${row.label} rep=${row.repetition}: bytes=${row.bytes}, subida_s=${row.uploadSeconds}, descarga_s=${row.downloadSeconds}, subida_MB_s=${row.uploadMbps}, descarga_MB_s=${row.downloadMbps}, sha_coincide=${row.shaMatch}, resultado=${row.result}`,
      );
    }

    // 19. Limpieza controlada (solo objetos registrados de esta sesión)
    const cleanup = await cleanupSessionObjects(
      provider,
      sessionPrefix,
      createdKeys,
    );

    const afterCleanupInventory = await listAllObjects(provider);
    const afterCleanupKeys = new Set(
      afterCleanupInventory.objects.map((object) => object.key),
    );
    assert(
      [...initialKeys].every((key) => afterCleanupKeys.has(key)),
      "Preexisting objects were affected by cleanup.",
    );

    console.log(
      `[S02] Inventario posterior: objetos=${afterCleanupInventory.objects.length}, bytes=${sumBytes(afterCleanupInventory.objects)}, limpieza_confirmada=${cleanup.confirmed}, eliminados=${cleanup.deleted}, restantes_sesion=${cleanup.remainingSessionObjects}`,
    );
    console.log(`[S02] FIN: pruebas de integración completadas (filas_benchmark=${benchmarkRows.length})`);
  } catch (error) {
    exitCode = 1;
    console.error("[S02] ERROR: las pruebas de integración fallaron.");
    console.error(
      `[S02] Detalle: ${error instanceof Error ? `${error.name}: ${error.message}` : "Error desconocido"}`,
    );
    console.error(`[S02] Sesión para limpieza manual: ${sessionPrefix}`);
    if (createdKeys.size > 0) {
      console.error("[S02] Objetos registrados antes del fallo:");
      for (const key of createdKeys) {
        console.error(`  - ${key}`);
      }
    }
  } finally {
    provider.destroy?.();
  }

  process.exitCode = exitCode;
}

await main();
