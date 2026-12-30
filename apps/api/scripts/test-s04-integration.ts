import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { AppConfig } from "../src/config/env.js";
import { loadConfig } from "../src/config/env.js";
import { createPrismaClient } from "../src/config/prisma.js";
import { buildApp } from "../src/app.js";
import { createAuditService } from "../src/modules/audit/audit.service.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { reconcileStoredFiles } from "../src/modules/files/reconciliation.service.js";
import {
  createStorageProvider,
  type StorageProvider,
} from "../src/providers/storage/index.js";
import { StorageProviderError, type StorageObject } from "@unyx/shared";
import { sha256Buffer } from "../src/utils/sha256.js";

type Json = any;

interface HttpResult {
  status: number;
  body: Json;
  headers: Headers;
}

interface RequestOptions {
  baseUrl?: string;
  token?: string;
  apiKey?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

const JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5phs/ar0Nn7VrQ2ftV6Gz9q43XIwuMMqGz9qvQ2ftWrDZ+1XobP2rN1z6PC4wyobP2q9DZ+1asNn7Vehs/aodc+jwuMMqGz9qvQ2ftWrDZ+1XobP2qHXPpMLjDgIbP2q9DZ+1asNn7Vehs/auF1z+acLjDKhs/ar0Nn7Vqw2ftV6Gz9qh1z6TC4wyobP2q9DZ9OK1YbP2q/DZ+1ZuufR4XGGTDZ+1XobPpxWtDZ+1XobP2qHXPpMLjDz+Gz9qvQ2ftWtDZ+1XYbP2rhdc/mnC4wyobP2q/DZ+1asNn7Vehs/aodc+kwuMMmGz9qvw2ftWrDZ+1XobP2rN1z6PC4wyobP2q9DZ+1asNn7Vehs/aodc+kwuMP/Z";
const WEBP_BASE64 =
  "UklGRu4AAABXRUJQVlA4IOIAAABQBwCdASpAADAAPm0uk0YyIqGhLUgCQA2JZGxnTLbFnxvhqa8Dh4+gzEp2GcdXPo2Mj17SYuAfaUAKVHpE3/6YKMEAAP7/xPja7iETWeAyUIGnkVOQD7/Xy7fyAGfEsZ8oOzeb3vZDMzCzeR7fnbE9vTAqQsYsLtk9I71QhpJgMZd1EjacwRJGQf05hLebJAqsVGh6mgtNngBJlveL06PS+OlBC7BSciwjcvSDPAlOdVyNBMsXk3OjXx/9f8hpxopmmutA+esjkzfaVRAeaY72lQV+eTp5MA3iSyHFzOVsAAAA";

const runId = randomUUID().slice(0, 8);
const baseConfig = loadConfig();
if (baseConfig.nodeEnv === "production") {
  throw new Error("S04 integration tests must not run with NODE_ENV=production.");
}

const tempDir = await mkdtemp(join(tmpdir(), "unyx-s04-upload-"));

function highRateLimits(base: AppConfig): AppConfig {
  return {
    ...base,
    apiHost: "127.0.0.1",
    apiPort: 0,
    logLevel: "silent",
    uploadTempDir: tempDir,
    // S04 valida el flujo de almacenamiento sin transformación; se desactiva
    // la optimización efectiva para conservar el contrato histórico de S04.
    optimization: { ...base.optimization, minSavingPercent: 100 },
    rateLimit: { max: 100_000, windowMs: 60_000 },
    apiRateLimit: { max: 100_000, windowMs: 60_000 },
    loginRateLimit: { max: 100_000, windowMs: 60_000 },
    refreshRateLimit: { max: 100_000, windowMs: 60_000 },
    adminRateLimit: { max: 100_000, windowMs: 60_000 },
  };
}

const config = highRateLimits(baseConfig);
const prisma = createPrismaClient(config);
const provider = createStorageProvider(config);
const audit = createAuditService(prisma);

function createFailingProvider(): StorageProvider {
  const fail = async (): Promise<never> => {
    throw new StorageProviderError({
      code: "NETWORK_ERROR",
      provider: "r2",
      message: "Simulated storage failure.",
      retryable: true,
    });
  };
  return {
    name: "r2",
    upload: fail,
    download: fail,
    delete: fail,
    exists: async () => false,
    getMetadata: fail,
    list: async () => ({ objects: [], truncated: false }),
    createSignedUploadUrl: fail,
    createSignedDownloadUrl: fail,
    destroy: () => undefined,
  };
}

const mainApp = await buildApp({ config });
const failureApp = await buildApp({
  config,
  storageProvider: createFailingProvider(),
});

async function listen(app: typeof mainApp): Promise<string> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine test server address.");
  }
  return `http://127.0.0.1:${address.port}`;
}

const mainBase = await listen(mainApp);
const failureBase = await listen(failureApp);

let checks = 0;

function ok(condition: unknown, message: string): asserts condition {
  checks += 1;
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function failMessage(result: HttpResult): string {
  return `status=${result.status} code=${result.body?.error?.code ?? "n/a"} message=${result.body?.error?.message ?? "n/a"}`;
}

function expectStatus(result: HttpResult, expected: number, label: string): void {
  if (result.status !== expected) {
    throw new Error(
      `ASSERTION FAILED [${label}]: expected HTTP ${expected}, got ${failMessage(result)}`,
    );
  }
  checks += 1;
}

function expectError(
  result: HttpResult,
  status: number,
  code: string,
  label: string,
): void {
  expectStatus(result, status, label);
  ok(
    result.body?.success === false && result.body?.error?.code === code,
    `${label}: expected error code ${code}, got ${failMessage(result)}`,
  );
}

function extractCookieDisposition(headers: Headers): string {
  return headers.get("content-disposition") ?? "";
}

async function apiJson(
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["X-API-Key"] = options.apiKey;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${options.baseUrl ?? mainBase}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: Json = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body, headers: response.headers };
}

interface UploadFileInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

async function uploadFile(
  apiKey: string,
  file: UploadFileInput,
  fields: Record<string, string>,
  options: { baseUrl?: string; idempotencyKey?: string } = {},
): Promise<HttpResult> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  form.append(
    "file",
    new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }),
    file.filename,
  );

  const headers: Record<string, string> = { "X-API-Key": apiKey };
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(`${options.baseUrl ?? mainBase}/api/v1/files`, {
      method: "POST",
      headers,
      body: form,
    });
  } catch (error) {
    throw new Error(
      `upload fetch failed [${file.filename} ${file.mimeType}]: ${error instanceof Error ? error.message : "unknown"}`,
    );
  }
  const text = await response.text();
  let body: Json = null;
  try {
    body = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

async function rawGet(
  apiKey: string,
  path: string,
  options: { baseUrl?: string } = {},
): Promise<{ status: number; headers: Headers; bytes: Buffer }> {
  const response = await fetch(`${options.baseUrl ?? mainBase}${path}`, {
    headers: { "X-API-Key": apiKey },
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, bytes };
}

async function listAllBucketObjects(): Promise<StorageObject[]> {
  const objects: StorageObject[] = [];
  let token: string | undefined;
  do {
    const page = await provider.list({
      maxKeys: 1000,
      ...(token ? { continuationToken: token } : {}),
    });
    objects.push(...page.objects);
    token = page.truncated ? page.nextContinuationToken : undefined;
  } while (token);
  return objects;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (0xedb88320 ^ (value >>> 1)) >>> 0 : value >>> 1;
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

function askCleanupConfirmation(): Promise<string> {
  const confirmArg = process.argv.find((arg) =>
    arg.startsWith("--confirm-cleanup="),
  );
  if (confirmArg) {
    return Promise.resolve(confirmArg.slice("--confirm-cleanup=".length).trim());
  }
  return import("node:readline/promises").then(async ({ createInterface }) => {
    const readline = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      return (
        await readline.question(
          "Escribe ELIMINAR para confirmar la limpieza de los archivos de prueba en R2: ",
        )
      ).trim();
    } finally {
      readline.close();
    }
  });
}

async function main(): Promise<void> {
  console.log(`[S04] Inicio de pruebas de integraciÃ³n (run=${runId})`);

  const initialObjects = await listAllBucketObjects();
  const initialKeys = new Set(initialObjects.map((object) => object.key));
  console.log(
    `[S04] Inventario inicial del bucket: objetos=${initialObjects.length}, bytes=${initialObjects.reduce((total, object) => total + object.size, 0)}`,
  );

  const superEmail = `super.s04.${runId}@example.test`;
  const superPassword = `S04-Super-${randomBytes(12).toString("hex")}`;
  const superUser = await prisma.user.create({
    data: {
      email: superEmail,
      name: "S04 Super Admin",
      passwordHash: await hashPassword(superPassword),
      role: "SUPER_ADMIN",
      status: "ACTIVE",
    },
  });

  const loginResult = await apiJson("POST", "/api/v1/auth/login", {
    body: { email: superEmail, password: superPassword },
  });
  expectStatus(loginResult, 200, "super admin login");
  const superToken: string = loginResult.body.data.access_token;

  const pngImage = createTestPng(320, 180);
  const jpegImage = Buffer.from(JPEG_BASE64, "base64");
  const webpImage = Buffer.from(WEBP_BASE64, "base64");
  const pdfDocument = createTestPdf();

  // 1. Proyectos de prueba
  const createProject = async (
    name: string,
    slug: string,
    quotaBytes: string | null,
    maxFileSizeBytes: string,
    allowedMimeTypes: string[],
  ): Promise<Json> => {
    const result = await apiJson("POST", "/api/v1/projects", {
      token: superToken,
      body: {
        name,
        slug,
        description: `${name} fixture`,
        storage_quota_bytes: quotaBytes,
        max_file_size_bytes: maxFileSizeBytes,
        allowed_mime_types: allowedMimeTypes,
        default_visibility: "PRIVATE",
      },
    });
    expectStatus(result, 201, `create project ${name}`);
    return result.body.data.project;
  };

  const projectA = await createProject(
    "ALTOSA-DEV",
    `altosa-dev-${runId}`,
    "52428800",
    "26214400",
    ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  );
  const projectB = await createProject(
    "S04-TEST-B",
    `s04-test-b-${runId}`,
    "10485760",
    "26214400",
    ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  );
  const projectC = await createProject(
    "S04-QUOTA-CONCURRENCY",
    `s04-quota-${runId}`,
    String(pngImage.length + 2048),
    String(pngImage.length + 10000),
    ["image/png"],
  );
  console.log(
    `[S04] Proyectos creados: ALTOSA-DEV=${projectA.id}, TEST-B=${projectB.id}, QUOTA=${projectC.id}`,
  );

  const allScopes = [
    "files:upload",
    "files:read",
    "files:list",
    "files:delete",
    "files:metadata",
    "files:signed-url",
    "storage:stats",
  ];

  const createApiKey = async (
    projectId: string,
    name: string,
    scopes: string[],
  ): Promise<{ id: string; secret: string; prefix: string }> => {
    const result = await apiJson(
      "POST",
      `/api/v1/projects/${projectId}/api-keys`,
      { token: superToken, body: { name, scopes } },
    );
    expectStatus(result, 201, `create API key ${name}`);
    return {
      id: result.body.data.api_key.id,
      secret: result.body.data.secret as string,
      prefix: result.body.data.api_key.key_prefix as string,
    };
  };

  const keyA = await createApiKey(projectA.id, "altosa-integration", allScopes);
  const keyB = await createApiKey(projectB.id, "isolation-b", allScopes);
  const keyC = await createApiKey(projectC.id, "quota-c", allScopes);
  const keyAReadOnly = await createApiKey(projectA.id, "read-only", [
    "files:read",
    "files:list",
    "files:metadata",
  ]);

  const createdFileIds = new Set<string>();
  const uploadedFiles: Array<{ id: string; bytes: number; label: string }> = [];

  const uploadOk = async (
    apiKey: string,
    file: UploadFileInput,
    fields: Record<string, string>,
    label: string,
    options: { baseUrl?: string; idempotencyKey?: string; expectedStatus?: number } = {},
  ): Promise<Json> => {
    const result = await uploadFile(apiKey, file, fields, options);
    const expected = options.expectedStatus ?? 201;
    expectStatus(result, expected, label);
    const data = result.body.data;
    ok(data?.id && data?.status === "READY", `${label}: file READY with id`);
    ok(data?.object_key === undefined, `${label}: response must not expose object_key`);
    ok(data?.bucket === undefined, `${label}: response must not expose bucket`);
    createdFileIds.add(data.id);
    uploadedFiles.push({ id: data.id, bytes: file.buffer.length, label });
    return data;
  };

  // 2. Carga JPEG, PNG, WebP y PDF
  const jpegData = await uploadOk(
    keyA.secret,
    { buffer: jpegImage, filename: "comprobante.jpg", mimeType: "image/jpeg" },
    {
      category: "payment_receipt",
      external_module: "orders",
      external_entity_type: "order",
      external_entity_id: "PED-000456",
      metadata: JSON.stringify({ warehouse: "GYE", order_id: "PED-000456" }),
    },
    "upload JPEG payment_receipt",
  );
  ok(jpegData.original_size_bytes === String(jpegImage.length), "JPEG original size string");
  ok(jpegData.stored_size_bytes === String(jpegImage.length), "JPEG stored size string");
  ok(
    jpegData.original_sha256 === sha256Buffer(jpegImage) &&
      jpegData.stored_sha256 === sha256Buffer(jpegImage),
    "JPEG SHA-256 matches source",
  );
  ok(jpegData.mime_type === "image/jpeg" && jpegData.extension === "jpg", "JPEG type");
  ok(jpegData.metadata?.warehouse === "GYE", "JPEG metadata stored");

  const pngData = await uploadOk(
    keyA.secret,
    { buffer: pngImage, filename: "entrega.png", mimeType: "image/png" },
    {
      category: "delivery_photo",
      external_module: "logistics",
      external_entity_type: "delivery",
      external_entity_id: "ENT-000123",
      metadata: JSON.stringify({ warehouse: "GYE", order_id: "PED-000456" }),
    },
    "upload PNG delivery_photo",
  );

  const webpData = await uploadOk(
    keyA.secret,
    { buffer: webpImage, filename: "producto.webp", mimeType: "image/webp" },
    {
      category: "product_image",
      external_module: "catalog",
      external_entity_type: "product",
      external_entity_id: "PRD-000789",
    },
    "upload WebP product_image",
  );

  const pdfData = await uploadOk(
    keyA.secret,
    { buffer: pdfDocument, filename: "factura.pdf", mimeType: "application/pdf" },
    {
      category: "invoice",
      external_module: "orders",
      external_entity_type: "order",
      external_entity_id: "PED-000456",
      metadata: JSON.stringify({ order_id: "PED-000456" }),
    },
    "upload PDF invoice",
  );
  ok(pdfData.original_sha256 === sha256Buffer(pdfDocument), "PDF SHA-256 matches source");

  // Verificar organizaciÃ³n fÃ­sica, estado DB y ausencia de FileVariant
  const dbJpeg = await prisma.storedFile.findUniqueOrThrow({
    where: { id: jpegData.id },
  });
  ok(dbJpeg.projectId === projectA.id, "JPEG belongs to ALTOSA-DEV");
  ok(
    dbJpeg.objectKey.startsWith(`${projectA.storage_prefix}files/`) &&
      dbJpeg.objectKey.endsWith(`/${dbJpeg.id}/original.jpg`),
    "object key generated under project prefix with file UUID",
  );
  ok(
    dbJpeg.createdByApiKeyId === keyA.id && dbJpeg.createdByUserId === null,
    "upload attributed to API key",
  );
  ok(
    !dbJpeg.objectKey.includes("comprobante"),
    "original filename not used in object key",
  );
  ok((await provider.exists(dbJpeg.objectKey)) === true, "R2 object exists for JPEG");
  ok(
    (await prisma.fileVariant.count({ where: { fileId: jpegData.id } })) === 0,
    "S04 does not create FileVariant rows",
  );
  const pngDb = await prisma.storedFile.findUniqueOrThrow({ where: { id: pngData.id } });
  const pdfDb = await prisma.storedFile.findUniqueOrThrow({ where: { id: pdfData.id } });
  console.log(
    `[S04] Cargas A: JPEG=${jpegImage.length}B, PNG=${pngImage.length}B, WebP=${webpImage.length}B, PDF=${pdfDocument.length}B`,
  );

  // 3. Consulta, filtros y paginaciÃ³n
  const byExternal = await apiJson(
    "GET",
    "/api/v1/files?external_module=logistics&external_entity_type=delivery&external_entity_id=ENT-000123&category=delivery_photo",
    { apiKey: keyA.secret },
  );
  expectStatus(byExternal, 200, "filter by external refs");
  ok(
    byExternal.body.data.items.length === 1 &&
      byExternal.body.data.items[0].id === pngData.id,
    "external reference filter returns delivery photo",
  );

  const byOrder = await apiJson(
    "GET",
    "/api/v1/files?external_module=orders&external_entity_type=order&external_entity_id=PED-000456",
    { apiKey: keyA.secret },
  );
  expectStatus(byOrder, 200, "filter by order refs");
  ok(
    byOrder.body.data.items.length === 2 &&
      byOrder.body.data.items.some((item: Json) => item.id === jpegData.id) &&
      byOrder.body.data.items.some((item: Json) => item.id === pdfData.id),
    "order filter returns JPEG receipt and PDF",
  );

  const byMime = await apiJson("GET", "/api/v1/files?mime_type=application/pdf", {
    apiKey: keyA.secret,
  });
  expectStatus(byMime, 200, "filter by MIME");
  ok(
    byMime.body.data.items.length === 1 && byMime.body.data.items[0].id === pdfData.id,
    "MIME filter returns PDF only",
  );

  const page1 = await apiJson("GET", "/api/v1/files?page=1&limit=2", {
    apiKey: keyA.secret,
  });
  expectStatus(page1, 200, "paginated list page 1");
  ok(
    page1.body.data.items.length === 2 &&
      page1.body.data.pagination.page === 1 &&
      page1.body.data.pagination.limit === 2 &&
      page1.body.data.pagination.total === 4 &&
      page1.body.data.pagination.total_pages === 2,
    "pagination metadata page 1",
  );
  const page2 = await apiJson("GET", "/api/v1/files?page=2&limit=2", {
    apiKey: keyA.secret,
  });
  expectStatus(page2, 200, "paginated list page 2");
  ok(page2.body.data.items.length === 2, "pagination page 2 has 2 items");
  ok(
    new Set([...page1.body.data.items, ...page2.body.data.items].map((i: Json) => i.id)).size ===
      4,
    "pagination pages contain distinct files",
  );

  const byDate = await apiJson(
    "GET",
    `/api/v1/files?from=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`,
    { apiKey: keyA.secret },
  );
  expectStatus(byDate, 200, "filter by date range");
  ok(byDate.body.data.items.length === 4, "date range returns recent files");

  const getJpeg = await apiJson("GET", `/api/v1/files/${jpegData.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(getJpeg, 200, "get file metadata");
  ok(getJpeg.body.data.id === jpegData.id, "get file returns same id");

  // 4. Descarga streaming + SHA
  const downloadJpeg = await rawGet(keyA.secret, `/api/v1/files/${jpegData.id}/download`);
  ok(downloadJpeg.status === 200, `JPEG download status=${downloadJpeg.status}`);
  ok(
    sha256Buffer(downloadJpeg.bytes) === jpegData.original_sha256 &&
      downloadJpeg.bytes.length === jpegImage.length,
    "JPEG download SHA-256 matches original",
  );
  ok(
    downloadJpeg.headers.get("content-type")?.startsWith("image/jpeg") === true &&
      extractCookieDisposition(downloadJpeg.headers).includes("comprobante.jpg"),
    "download headers content-type and disposition",
  );

  const downloadPdf = await rawGet(keyA.secret, `/api/v1/files/${pdfData.id}/download`);
  ok(downloadPdf.status === 200, `PDF download status=${downloadPdf.status}`);
  ok(
    sha256Buffer(downloadPdf.bytes) === pdfData.original_sha256,
    "PDF download SHA-256 matches original",
  );

  // 5. URL firmada temporal y verificaciÃ³n de acceso
  const signedUrlResult = await apiJson(
    "POST",
    `/api/v1/files/${pngData.id}/signed-url`,
    { apiKey: keyA.secret, body: {} },
  );
  expectStatus(signedUrlResult, 200, "create signed URL default expiry");
  ok(
    signedUrlResult.body.data.expires_in_seconds === 300 &&
      signedUrlResult.body.data.method === "GET" &&
      typeof signedUrlResult.body.data.url === "string",
    "signed URL default 300s",
  );
  ok(
    signedUrlResult.headers.get("cache-control")?.includes("no-store") === true,
    "signed URL response Cache-Control no-store",
  );
  const signedUrl: string = signedUrlResult.body.data.url;
  const signedResponse = await fetch(signedUrl);
  const signedBytes = Buffer.from(await signedResponse.arrayBuffer());
  ok(signedResponse.status === 200, "signed URL GET status 200");
  ok(
    sha256Buffer(signedBytes) === pngData.original_sha256 &&
      signedBytes.length === pngImage.length,
    "signed URL content SHA matches original PNG",
  );
  ok(
    new URL(signedUrl).searchParams.get("X-Amz-Expires") === "300",
    "signed URL carries 300s expiration",
  );

  // 6. ActualizaciÃ³n de metadatos
  const patchResult = await apiJson(
    "PATCH",
    `/api/v1/files/${pngData.id}/metadata`,
    {
      apiKey: keyA.secret,
      body: {
        category: "warehouse_evidence",
        external_entity_id: "ENT-000999",
        metadata: { warehouse: "UIO", order_id: "PED-000777" },
      },
    },
  );
  expectStatus(patchResult, 200, "update file metadata");
  ok(
    patchResult.body.data.category === "warehouse_evidence" &&
      patchResult.body.data.external_entity_id === "ENT-000999" &&
      patchResult.body.data.metadata?.warehouse === "UIO",
    "metadata updated",
  );
  const patchReject = await apiJson(
    "PATCH",
    `/api/v1/files/${pngData.id}/metadata`,
    { apiKey: keyA.secret, body: { object_key: "projects/evil" } },
  );
  expectError(patchReject, 400, "VALIDATION_ERROR", "unauthorized metadata field rejected");
  const patchBadCategory = await apiJson(
    "PATCH",
    `/api/v1/files/${pngData.id}/metadata`,
    { apiKey: keyA.secret, body: { category: "../bad" } },
  );
  expectError(patchBadCategory, 400, "INVALID_CATEGORY", "invalid category rejected");

  // 7. Validaciones de archivo
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: pngImage, filename: "wrong.jpg", mimeType: "image/png" },
      { category: "general_document" },
    ),
    400,
    "INVALID_FILE_EXTENSION",
    "wrong extension rejected",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: jpegImage, filename: "mismatch.jpg", mimeType: "image/png" },
      { category: "general_document" },
    ),
    415,
    "MIME_MISMATCH",
    "declared MIME mismatch rejected",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      {
        buffer: Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", "utf8"),
        filename: "vector.svg",
        mimeType: "image/svg+xml",
      },
      { category: "general_document" },
    ),
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    "SVG rejected",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: Buffer.alloc(0), filename: "empty.png", mimeType: "image/png" },
      { category: "general_document" },
    ),
    400,
    "EMPTY_FILE",
    "empty file rejected",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: pngImage, filename: "hidden.png", mimeType: "image/png" },
      { project_id: projectB.id, category: "general_document" },
    ),
    400,
    "UNKNOWN_FORM_FIELD",
    "project_id form field rejected",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: pngImage, filename: "badmeta.png", mimeType: "image/png" },
      { metadata: "[1,2,3]" },
    ),
    400,
    "INVALID_METADATA",
    "array metadata rejected",
  );

  // Scopes insuficientes
  expectError(
    await uploadFile(
      keyAReadOnly.secret,
      { buffer: jpegImage, filename: "no-scope.jpg", mimeType: "image/jpeg" },
      { category: "general_document" },
    ),
    403,
    "INSUFFICIENT_SCOPE",
    "read-only key cannot upload",
  );
  expectStatus(
    await apiJson("GET", "/api/v1/files", { apiKey: keyAReadOnly.secret }),
    200,
    "read-only key can list",
  );
  expectError(
    await apiJson("POST", `/api/v1/files/${jpegData.id}/signed-url`, {
      apiKey: keyAReadOnly.secret,
      body: {},
    }),
    403,
    "INSUFFICIENT_SCOPE",
    "read-only key cannot sign URL",
  );
  expectError(
    await apiJson("DELETE", `/api/v1/files/${jpegData.id}`, {
      apiKey: keyAReadOnly.secret,
    }),
    403,
    "INSUFFICIENT_SCOPE",
    "read-only key cannot delete",
  );
  expectError(
    await apiJson("GET", "/api/v1/storage/stats", { apiKey: keyAReadOnly.secret }),
    403,
    "INSUFFICIENT_SCOPE",
    "read-only key cannot read stats",
  );

  // 8. Idempotencia
  const idemKey = `idem-${runId}-0001`;
  const idemFields = {
    category: "payment_receipt",
    external_module: "orders",
    external_entity_type: "order",
    external_entity_id: "PED-000456",
  };
  const idem1 = await uploadOk(
    keyA.secret,
    { buffer: jpegImage, filename: "idem.jpg", mimeType: "image/jpeg" },
    idemFields,
    "idempotent upload first",
    { idempotencyKey: idemKey },
  );
  const idem2 = await uploadFile(
    keyA.secret,
    { buffer: jpegImage, filename: "idem.jpg", mimeType: "image/jpeg" },
    idemFields,
    { idempotencyKey: idemKey },
  );
  expectStatus(idem2, 201, "idempotent upload replay");
  ok(
    idem2.body.data.id === idem1.id &&
      idem2.headers.get("idempotency-replayed") === "true",
    "idempotent replay returns same file and replay header",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: pdfDocument, filename: "idem.pdf", mimeType: "application/pdf" },
      idemFields,
      { idempotencyKey: idemKey },
    ),
    409,
    "IDEMPOTENCY_CONFLICT",
    "same idempotency key with different content rejected",
  );
  const idemB = await uploadOk(
    keyB.secret,
    { buffer: jpegImage, filename: "idem.jpg", mimeType: "image/jpeg" },
    idemFields,
    "idempotent key scoped per project B",
    { idempotencyKey: idemKey },
  );
  ok(idemB.id !== idem1.id, "same idempotency key allowed in another project");

  // 9. Cuota y concurrencia
  const raceResults = await Promise.all([
    uploadFile(
      keyC.secret,
      { buffer: pngImage, filename: "race-1.png", mimeType: "image/png" },
      { category: "general_document" },
    ),
    uploadFile(
      keyC.secret,
      { buffer: pngImage, filename: "race-2.png", mimeType: "image/png" },
      { category: "general_document" },
    ),
  ]);
  const raceStatuses = raceResults.map((result) => result.status).sort((a, b) => a - b);
  ok(
    raceStatuses[0] === 201 && raceStatuses[1] === 413,
    `concurrent quota uploads must yield one 201 and one 413 (got ${raceStatuses.join(",")})`,
  );
  const raceSuccess = raceResults.find((result) => result.status === 201);
  const raceFailure = raceResults.find((result) => result.status === 413);
  ok(raceSuccess && raceFailure, "race results present");
  ok(
    raceFailure.body?.error?.code === "STORAGE_QUOTA_EXCEEDED",
    "concurrent loser rejected with STORAGE_QUOTA_EXCEEDED",
  );
  const raceFile = raceSuccess.body.data;
  createdFileIds.add(raceFile.id);
  uploadedFiles.push({ id: raceFile.id, bytes: pngImage.length, label: "concurrency winner" });

  expectError(
    await uploadFile(
      keyC.secret,
      { buffer: pngImage, filename: "race-3.png", mimeType: "image/png" },
      { category: "general_document" },
    ),
    413,
    "STORAGE_QUOTA_EXCEEDED",
    "quota exceeded when no space remains",
  );
  const patchLimitC = await apiJson("PATCH", `/api/v1/projects/${projectC.id}`, {
    token: superToken,
    body: { max_file_size_bytes: "1000" },
  });
  expectStatus(patchLimitC, 200, "reduce project C max file size");
  expectError(
    await uploadFile(
      keyC.secret,
      { buffer: pngImage, filename: "too-big.png", mimeType: "image/png" },
      { category: "general_document" },
    ),
    413,
    "FILE_TOO_LARGE",
    "project max file size enforced",
  );

  // 10. EstadÃ­sticas reales
  const statsA = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyA.secret,
  });
  expectStatus(statsA, 200, "storage stats project A");
  const expectedStoredA =
    jpegImage.length +
    pngImage.length +
    webpImage.length +
    pdfDocument.length +
    jpegImage.length; // idempotent JPEG created once
  ok(
    statsA.body.data.file_count === 5 &&
      statsA.body.data.stored_bytes === String(expectedStoredA),
    "stats count and stored bytes match real files",
  );
  ok(
    statsA.body.data.quota_bytes === "52428800" &&
      statsA.body.data.remaining_bytes === String(52428800 - expectedStoredA),
    "stats quota and remaining bytes",
  );
  const categoryMap = new Map<string, Json>(
    statsA.body.data.by_category.map((row: Json) => [row.category, row]),
  );
  ok(
    categoryMap.get("payment_receipt")?.file_count === 2 &&
      categoryMap.get("warehouse_evidence")?.file_count === 1 &&
      categoryMap.get("product_image")?.file_count === 1 &&
      categoryMap.get("invoice")?.file_count === 1,
    "stats distribution by category",
  );
  ok(
    statsA.body.data.by_mime_type.reduce(
      (total: number, row: Json) => total + Number(row.stored_bytes),
      0,
    ) === expectedStoredA,
    "stats distribution by MIME sums stored bytes",
  );
  const statsC = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyC.secret,
  });
  expectStatus(statsC, 200, "storage stats project C");
  ok(
    statsC.body.data.file_count === 1 &&
      statsC.body.data.stored_bytes === String(pngImage.length),
    "project C concurrency winner counted once",
  );

  // 11. Eliminación autorizada, idempotencia y estado recuperable
  const deleteMe = await uploadOk(
    keyA.secret,
    { buffer: pdfDocument, filename: "delete-me.pdf", mimeType: "application/pdf" },
    { category: "credit_document", external_module: "credit", external_entity_type: "credit", external_entity_id: "CRD-001" },
    "upload delete candidate",
  );
  const deleteDb = await prisma.storedFile.findUniqueOrThrow({ where: { id: deleteMe.id } });
  expectError(
    await apiJson("DELETE", `/api/v1/files/${deleteMe.id}`, { apiKey: keyB.secret }),
    404,
    "FILE_NOT_FOUND",
    "other project cannot delete file",
  );
  const deleteResult = await apiJson("DELETE", `/api/v1/files/${deleteMe.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(deleteResult, 200, "delete file");
  ok(
    deleteResult.body.data.status === "DELETED" &&
      deleteResult.body.data.deleted_at !== null,
    "file marked DELETED with deleted_at",
  );
  ok((await provider.exists(deleteDb.objectKey)) === false, "R2 object deleted");
  const getDeleted = await apiJson("GET", `/api/v1/files/${deleteMe.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(getDeleted, 200, "deleted file metadata retained");
  ok(getDeleted.body.data.status === "DELETED", "deleted metadata retained");
  const deletedDownload = await rawGet(keyA.secret, `/api/v1/files/${deleteMe.id}/download`);
  ok(deletedDownload.status === 404, "deleted file cannot be downloaded");
  expectError(
    await apiJson("POST", `/api/v1/files/${deleteMe.id}/signed-url`, {
      apiKey: keyA.secret,
      body: {},
    }),
    404,
    "FILE_NOT_FOUND",
    "deleted file cannot sign URL",
  );
  const deleteAgain = await apiJson("DELETE", `/api/v1/files/${deleteMe.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(deleteAgain, 200, "delete idempotent");
  ok(deleteAgain.body.data.status === "DELETED", "idempotent delete returns DELETED");
  const listDefaultAfterDelete = await apiJson("GET", "/api/v1/files?limit=100", {
    apiKey: keyA.secret,
  });
  expectStatus(listDefaultAfterDelete, 200, "list after delete");
  ok(
    !listDefaultAfterDelete.body.data.items.some((item: Json) => item.id === deleteMe.id),
    "default list excludes DELETED files",
  );
  const listDeleted = await apiJson("GET", "/api/v1/files?status=DELETED&limit=100", {
    apiKey: keyA.secret,
  });
  expectStatus(listDeleted, 200, "list DELETED files");
  ok(
    listDeleted.body.data.items.length === 1 &&
      listDeleted.body.data.items[0].id === deleteMe.id,
    "status=DELETED returns deleted metadata",
  );

  // 11b. Fallo de borrado en almacenamiento: queda DELETING y se reintenta
  const deleteFail = await uploadOk(
    keyA.secret,
    { buffer: pdfDocument, filename: "delete-fail.pdf", mimeType: "application/pdf" },
    { category: "credit_document" },
    "upload delete-failure candidate",
  );
  const deleteFailDb = await prisma.storedFile.findUniqueOrThrow({ where: { id: deleteFail.id } });
  expectError(
    await apiJson("DELETE", `/api/v1/files/${deleteFail.id}`, {
      apiKey: keyA.secret,
      baseUrl: failureBase,
    }),
    502,
    "STORAGE_DELETE_FAILED",
    "storage delete failure returns 502",
  );
  const afterFailedDelete = await apiJson("GET", `/api/v1/files/${deleteFail.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(afterFailedDelete, 200, "file state after failed delete");
  ok(
    afterFailedDelete.body.data.status === "DELETING",
    "failed delete leaves DELETING state for retry",
  );
  ok(
    (await provider.exists(deleteFailDb.objectKey)) === true,
    "R2 object remains after failed delete",
  );
  const retryDelete = await apiJson("DELETE", `/api/v1/files/${deleteFail.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(retryDelete, 200, "retry delete succeeds");
  ok(retryDelete.body.data.status === "DELETED", "retry marks file DELETED");
  ok(
    (await provider.exists(deleteFailDb.objectKey)) === false,
    "R2 object removed after retry delete",
  );

  // 11c. Fallo de carga en R2: registro FAILED, sin objeto huérfano, temporal limpio
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: pngImage, filename: "upload-fail.png", mimeType: "image/png" },
      { category: "general_document" },
      { baseUrl: failureBase },
    ),
    502,
    "STORAGE_UPLOAD_FAILED",
    "R2 upload failure returns 502",
  );
  const failedList = await apiJson("GET", "/api/v1/files?status=FAILED&limit=100", {
    apiKey: keyA.secret,
  });
  expectStatus(failedList, 200, "list FAILED files");
  const failedFile = failedList.body.data.items.find(
    (item: Json) => item.original_filename === "upload-fail.png",
  );
  ok(
    failedFile && failedFile.status === "FAILED" && failedFile.stored_size_bytes === "0",
    "failed upload persisted as FAILED with stored_size_bytes 0",
  );
  const failedDb = await prisma.storedFile.findUniqueOrThrow({
    where: { id: failedFile.id },
  });
  ok(
    (await provider.exists(failedDb.objectKey)) === false,
    "failed upload did not leave an orphan object",
  );

  // 12. Aislamiento cruzado entre proyectos
  expectError(
    await apiJson("GET", `/api/v1/files/${jpegData.id}`, { apiKey: keyB.secret }),
    404,
    "FILE_NOT_FOUND",
    "key B cannot read file A",
  );
  const crossDownload = await rawGet(keyB.secret, `/api/v1/files/${jpegData.id}/download`);
  ok(crossDownload.status === 404, "key B cannot download file A");
  expectError(
    await apiJson("POST", `/api/v1/files/${pngData.id}/signed-url`, {
      apiKey: keyB.secret,
      body: {},
    }),
    404,
    "FILE_NOT_FOUND",
    "key B cannot sign URL for file A",
  );
  expectError(
    await apiJson("PATCH", `/api/v1/files/${pngData.id}/metadata`, {
      apiKey: keyB.secret,
      body: { category: "general_document" },
    }),
    404,
    "FILE_NOT_FOUND",
    "key B cannot update metadata of file A",
  );
  expectError(
    await apiJson("DELETE", `/api/v1/files/${jpegData.id}`, { apiKey: keyB.secret }),
    404,
    "FILE_NOT_FOUND",
    "key B cannot delete file A",
  );
  expectError(
    await apiJson("GET", `/api/v1/files/${idemB.id}`, { apiKey: keyA.secret }),
    404,
    "FILE_NOT_FOUND",
    "key A cannot read file B",
  );
  expectError(
    await apiJson("GET", `/api/v1/files/${jpegData.id}`, { apiKey: keyC.secret }),
    404,
    "FILE_NOT_FOUND",
    "key C cannot read file A",
  );
  const listB = await apiJson("GET", "/api/v1/files?limit=100", {
    apiKey: keyB.secret,
  });
  expectStatus(listB, 200, "list files B");
  ok(
    listB.body.data.items.length === 1 &&
      listB.body.data.items[0].id === idemB.id,
    "key B list is isolated to project B",
  );
  const statsB = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyB.secret,
  });
  expectStatus(statsB, 200, "storage stats project B");
  ok(
    statsB.body.data.file_count === 1 &&
      statsB.body.data.stored_bytes === String(jpegImage.length),
    "project B stats do not include project A files",
  );

  // 13. Reconciliación de huérfanos PENDING con R2 y PostgreSQL reales
  const orphanId = randomUUID();
  const orphanObjectKey = `${projectA.storage_prefix}files/2099/01/${orphanId}/original.png`;
  const orphanBytes = Buffer.from("orphan-object");
  const orphanSha = sha256Buffer(orphanBytes);
  await provider.upload(orphanObjectKey, orphanBytes, {
    contentType: "image/png",
    contentLength: orphanBytes.length,
  });
  await prisma.storedFile.create({
    data: {
      id: orphanId,
      projectId: projectA.id,
      originalFilename: "orphan.png",
      originalMimeType: "image/png",
      originalExtension: "png",
      mimeType: "image/png",
      extension: "png",
      originalSizeBytes: BigInt(orphanBytes.length),
      storedSizeBytes: BigInt(orphanBytes.length),
      storedPhysicalBytes: BigInt(orphanBytes.length),
      originalSha256: orphanSha,
      storageProvider: "r2",
      bucket: config.storage.r2.bucket,
      objectKey: orphanObjectKey,
      category: "general_document",
      status: "PENDING",
      visibility: "PRIVATE",
      createdByApiKeyId: keyA.id,
    },
  });
  const oldDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await prisma.$executeRaw`UPDATE stored_files SET updated_at = ${oldDate} WHERE id = CAST(${orphanId} AS uuid)`;
  const reconcileResult = await reconcileStoredFiles({
    prisma,
    provider,
    config,
    audit,
    olderThanMinutes: 60,
    projectId: projectA.id,
  });
  ok(
    reconcileResult.examined >= 1 &&
      reconcileResult.orphanObjectsDeleted >= 1 &&
      reconcileResult.errors === 0,
    `reconciliation cleans orphan PENDING files (examined=${reconcileResult.examined}, cleaned=${reconcileResult.orphanObjectsDeleted}, errors=${reconcileResult.errors})`,
  );
  ok(
    (await provider.exists(orphanObjectKey)) === false,
    "reconciliation removed orphan R2 object",
  );
  const orphanDb = await prisma.storedFile.findUniqueOrThrow({
    where: { id: orphanId },
  });
  ok(
    orphanDb.status === "FAILED" && orphanDb.storedSizeBytes === 0n,
    "orphan record marked FAILED after reconciliation",
  );

  // 14. Auditoría sin secretos ni URLs firmadas
  const auditItems: Json[] = [];
  let auditPage = 1;
  let auditTotalPages = 1;
  do {
    const auditPageResult = await apiJson(
      "GET",
      `/api/v1/projects/${projectA.id}/audit-logs?page=${auditPage}&limit=100`,
      { token: superToken },
    );
    expectStatus(auditPageResult, 200, `project A audit page ${auditPage}`);
    auditItems.push(...auditPageResult.body.data.items);
    auditTotalPages = auditPageResult.body.data.pagination.total_pages;
    auditPage += 1;
  } while (auditPage <= auditTotalPages && auditPage <= 10);

  const auditActions = new Set(auditItems.map((item: Json) => item.action));
  for (const expectedAction of [
    "FILE_UPLOADED",
    "FILE_METADATA_UPDATED",
    "FILE_SIGNED_URL_CREATED",
    "FILE_DELETED",
    "FILE_UPLOAD_FAILED",
    "FILE_DELETE_FAILED",
  ]) {
    ok(auditActions.has(expectedAction), `audit contains action ${expectedAction}`);
  }
  const auditText = JSON.stringify(auditItems);
  for (const secretValue of [
    keyA.secret,
    keyB.secret,
    keyC.secret,
    keyAReadOnly.secret,
    superPassword,
  ]) {
    ok(
      !auditText.includes(secretValue),
      "audit logs must not contain API key secrets or passwords",
    );
  }
  ok(
    !auditText.includes("X-Amz-Signature") && !auditText.includes(signedUrl),
    "audit logs must not contain signed URLs",
  );
  ok(
    !auditText.includes("object_key") && !auditText.includes("objectKey"),
    "audit logs must not expose physical object keys",
  );

  // 15. Temporales limpios
  const tempEntries = await readdir(tempDir);
  if (tempEntries.length > 0) {
    const { stat } = await import("node:fs/promises");
    const details: string[] = [];
    for (const entry of tempEntries) {
      const info = await stat(join(tempDir, entry));
      details.push(`${entry}(${info.size}B)`);
    }
    console.log("[S04] Temporales restantes:", details.join(", "));
  }
  ok(
    tempEntries.length === 0,
    `temporary upload directory must be empty after requests (remaining=${tempEntries.length})`,
  );

  // 16. Limpieza controlada de objetos creados en la sesión
  const bucketNow = await listAllBucketObjects();
  const sessionPrefixes = [
    projectA.storage_prefix as string,
    projectB.storage_prefix as string,
    projectC.storage_prefix as string,
  ];
  const sessionObjects = bucketNow.filter((object) =>
    sessionPrefixes.some((prefix) => object.key.startsWith(prefix)),
  );
  const sessionBytes = sessionObjects.reduce((total, object) => total + object.size, 0);
  ok(
    sessionObjects.every((object) => !initialKeys.has(object.key)),
    "session objects must not include preexisting keys",
  );
  console.log(
    `[S04] Objetos de prueba en R2 pendientes de limpieza: ${sessionObjects.length} (${sessionBytes} bytes)`,
  );

  let cleanupConfirmed = true;
  let deletedObjects = 0;

  if (sessionObjects.length > 0) {
    const confirmation = await askCleanupConfirmation();
    cleanupConfirmed = confirmation === "ELIMINAR";
    if (!cleanupConfirmed) {
      console.log("[S04] Limpieza cancelada. Inventario pendiente:");
      for (const object of sessionObjects) {
        console.log(`  - ${object.key} (${object.size} bytes)`);
      }
    } else {
      for (const object of sessionObjects) {
        ok(
          sessionPrefixes.some((prefix) => object.key.startsWith(prefix)),
          "refusing to delete an object outside the session project prefixes",
        );
        ok(!initialKeys.has(object.key), "refusing to delete a preexisting object");
        await provider.delete(object.key);
        deletedObjects += 1;
      }
      await prisma.storedFile.updateMany({
        where: {
          projectId: { in: [projectA.id, projectB.id, projectC.id] },
          status: { in: ["READY", "DELETING", "PENDING"] },
        },
        data: { status: "DELETED", deletedAt: new Date() },
      });
    }
  }

  const finalObjects = await listAllBucketObjects();
  const finalSessionObjects = finalObjects.filter((object) =>
    sessionPrefixes.some((prefix) => object.key.startsWith(prefix)),
  );
  const preexistingPreserved = [...initialKeys].every((key) =>
    finalObjects.some((object) => object.key === key),
  );
  ok(preexistingPreserved, "preexisting objects must remain untouched");
  if (cleanupConfirmed) {
    ok(
      finalSessionObjects.length === 0,
      "all session objects must be removed from R2 after confirmed cleanup",
    );
  }

  console.log(
    `[S04] Limpieza: confirmada=${cleanupConfirmed}, eliminados=${deletedObjects}, restantes_sesion=${finalSessionObjects.length}, bucket_final_objetos=${finalObjects.length}, preexistentes_intactos=${preexistingPreserved}`,
  );
  console.log(
    `[S04] Integración completada correctamente (assertions=${checks}, archivos_creados=${createdFileIds.size})`,
  );
}

try {
  await main();
} catch (error) {
  console.error(`[S04] ERROR: ${error instanceof Error ? error.message : "Error desconocido"}`);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([mainApp.close(), failureApp.close()]);
  provider.destroy?.();
  await prisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
}
