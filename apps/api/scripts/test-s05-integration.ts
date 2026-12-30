import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { AppConfig } from "../src/config/env.js";
import { loadConfig } from "../src/config/env.js";
import { createPrismaClient } from "../src/config/prisma.js";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/modules/auth/password.js";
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

const runId = randomUUID().slice(0, 8);
const baseConfig = loadConfig();
if (baseConfig.nodeEnv === "production") {
  throw new Error("S05 integration tests must not run with NODE_ENV=production.");
}

const tempDir = await mkdtemp(join(tmpdir(), "unyx-s05-upload-"));

function highRateLimits(base: AppConfig, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...base,
    apiHost: "127.0.0.1",
    apiPort: 0,
    logLevel: "silent",
    uploadTempDir: tempDir,
    rateLimit: { max: 100_000, windowMs: 60_000 },
    apiRateLimit: { max: 100_000, windowMs: 60_000 },
    loginRateLimit: { max: 100_000, windowMs: 60_000 },
    refreshRateLimit: { max: 100_000, windowMs: 60_000 },
    adminRateLimit: { max: 100_000, windowMs: 60_000 },
    ...overrides,
  };
}

const config = highRateLimits(baseConfig);
const prisma = createPrismaClient(config);
const provider = createStorageProvider(config);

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
const lowBenefitApp = await buildApp({
  config: highRateLimits(baseConfig, {
    optimization: { ...baseConfig.optimization, minSavingPercent: 99 },
  }),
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
const lowBenefitBase = await listen(lowBenefitApp);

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
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const response = await fetch(`${options.baseUrl ?? mainBase}/api/v1/files`, {
    method: "POST",
    headers,
    body: form,
  });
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
): Promise<{ status: number; headers: Headers; bytes: Buffer }> {
  const response = await fetch(`${mainBase}${path}`, {
    headers: { "X-API-Key": apiKey },
  });
  return {
    status: response.status,
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer()),
  };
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

function rawPixels(width: number, height: number, withAlpha: boolean): Buffer {
  const channels = withAlpha ? 4 : 3;
  const buffer = Buffer.allocUnsafe(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      buffer[offset] = Math.floor((x * 255) / width);
      buffer[offset + 1] = Math.floor((y * 255) / height);
      buffer[offset + 2] = (x * 3 + y * 5) % 256;
      if (withAlpha) {
        buffer[offset + 3] = x < width / 3 ? 0 : 255;
      }
    }
  }
  return buffer;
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
  console.log(`[S05] Inicio de pruebas de integración (run=${runId})`);

  const initialObjects = await listAllBucketObjects();
  const initialKeys = new Set(initialObjects.map((object) => object.key));
  console.log(
    `[S05] Inventario inicial del bucket: objetos=${initialObjects.length}, bytes=${initialObjects.reduce((total, object) => total + object.size, 0)}`,
  );

  const superEmail = `super.s05.${runId}@example.test`;
  const superPassword = `S05-Super-${randomBytes(12).toString("hex")}`;
  await prisma.user.create({
    data: {
      email: superEmail,
      name: "S05 Super Admin",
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

  const createProject = async (
    name: string,
    slug: string,
    quotaBytes: string,
    maxFileSizeBytes = "26214400",
  ): Promise<Json> => {
    const result = await apiJson("POST", "/api/v1/projects", {
      token: superToken,
      body: {
        name,
        slug,
        storage_quota_bytes: quotaBytes,
        max_file_size_bytes: maxFileSizeBytes,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
        default_visibility: "PRIVATE",
      },
    });
    expectStatus(result, 201, `create project ${name}`);
    return result.body.data.project;
  };

  const projectA = await createProject(
    "ALTOSA-S05-DEV",
    `altosa-s05-${runId}`,
    "209715200",
  );
  // Proyecto con cuota ajustada para demostrar que la cuota cuenta el espacio
  // físico total (original + optimizado) en KEEP_ORIGINAL.
  const projectB = await createProject(
    "ALTOSA-S05-QUOTA",
    `altosa-s05-quota-${runId}`,
    "104857600",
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
  const createKey = async (projectId: string, name: string): Promise<{ id: string; secret: string }> => {
    const result = await apiJson("POST", `/api/v1/projects/${projectId}/api-keys`, {
      token: superToken,
      body: { name, scopes: allScopes },
    });
    expectStatus(result, 201, `create API key ${name}`);
    return { id: result.body.data.api_key.id, secret: result.body.data.secret };
  };
  const keyA = await createKey(projectA.id, "altosa-s05");

  // Fixtures reales generados con Sharp
  const productJpeg = await sharp(rawPixels(2000, 1200, false), {
    raw: { width: 2000, height: 1200, channels: 3 },
  })
    .jpeg({ quality: 92 })
    .toBuffer();
  const deliveryJpeg = await sharp(rawPixels(1200, 900, false), {
    raw: { width: 1200, height: 900, channels: 3 },
  })
    .jpeg({ quality: 95 })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const warehousePng = await sharp(rawPixels(1800, 1200, false), {
    raw: { width: 1800, height: 1200, channels: 3 },
  })
    .png()
    .toBuffer();
  const signaturePng = await sharp(rawPixels(600, 400, true), {
    raw: { width: 600, height: 400, channels: 4 },
  })
    .png()
    .toBuffer();
  const invoicePdf = createTestPdf();

  const createdFileIds = new Set<string>();

  const uploadOk = async (
    apiKey: string,
    file: UploadFileInput,
    fields: Record<string, string>,
    label: string,
    options: { baseUrl?: string; idempotencyKey?: string } = {},
  ): Promise<Json> => {
    const result = await uploadFile(apiKey, file, fields, options);
    expectStatus(result, 201, label);
    const data = result.body.data;
    ok(data?.id && data?.status === "READY", `${label}: READY with id`);
    ok(data?.object_key === undefined, `${label}: no object_key exposed`);
    createdFileIds.add(data.id);
    return data;
  };

  // 1. product_image: OPTIMIZED_ONLY + miniatura + sin ampliación + resized 1920
  const productData = await uploadOk(
    keyA.secret,
    { buffer: productJpeg, filename: "silla.jpg", mimeType: "image/jpeg" },
    {
      category: "product_image",
      external_module: "catalog",
      external_entity_type: "product",
      external_entity_id: "PRD-000789",
      metadata: JSON.stringify({ sku: "SKU-001" }),
    },
    "upload product_image JPEG",
  );
  ok(productData.optimization_status === "OPTIMIZED", "product optimized");
  ok(productData.primary_representation === "OPTIMIZED", "product primary optimized");
  ok(productData.retention_policy === "OPTIMIZED_ONLY", "product OPTIMIZED_ONLY policy");
  ok(productData.optimization_profile === "product_image", "product profile");
  ok(productData.original_retained === false, "product original not retained");
  ok(productData.mime_type === "image/webp" && productData.extension === "webp", "stored WebP");
  ok(
    productData.original_mime_type === "image/jpeg" &&
      productData.original_extension === "jpg",
    "original MIME/extension preserved in metadata",
  );
  ok(productData.original_size_bytes === String(productJpeg.length), "original size");
  ok(Number(productData.stored_size_bytes) < productJpeg.length, "optimized smaller");
  ok(productData.original_sha256 === sha256Buffer(productJpeg), "original SHA");
  ok(productData.stored_sha256 !== productData.original_sha256, "stored SHA differs");
  ok(productData.original_width === 2000 && productData.original_height === 1200, "original dims");
  ok(productData.stored_width === 1920 && productData.stored_height === 1152, "resized dims");
  ok(
    Number(productData.compression_percent) > 5 &&
      typeof productData.processing_time_ms === "number",
    "compression metrics real",
  );
  ok(
    Array.isArray(productData.variants) &&
      productData.variants.length === 1 &&
      productData.variants[0].variant_type === "THUMBNAIL",
    "product has thumbnail variant",
  );
  ok(
    productData.stored_physical_bytes ===
      String(Number(productData.stored_size_bytes) + Number(productData.variants[0].size_bytes)),
    "physical bytes include optimized + thumbnail",
  );
  ok(
    productData.variants[0].width === 400 && productData.variants[0].height === 240,
    "thumbnail dimensions",
  );

  const productDownload = await rawGet(
    keyA.secret,
    `/api/v1/files/${productData.id}/download`,
  );
  ok(productDownload.status === 200, "product primary download status");
  ok(productDownload.headers.get("content-type")?.includes("image/webp") === true, "primary content-type webp");
  ok(
    sha256Buffer(productDownload.bytes) === productData.stored_sha256 &&
      productDownload.bytes.length === Number(productData.stored_size_bytes),
    "primary download SHA equals stored SHA",
  );
  const productStoredMeta = await sharp(productDownload.bytes).metadata();
  ok(
    productStoredMeta.format === "webp" &&
      productStoredMeta.width === 1920 &&
      productStoredMeta.height === 1152 &&
      productStoredMeta.exif === undefined,
    "stored WebP dimensions and metadata stripped",
  );

  const thumbnailDownload = await rawGet(
    keyA.secret,
    `/api/v1/files/${productData.id}/thumbnail`,
  );
  ok(thumbnailDownload.status === 200, "thumbnail endpoint status");
  ok(
    sha256Buffer(thumbnailDownload.bytes) === productData.variants[0].sha256,
    "thumbnail SHA matches variant",
  );
  ok(
    thumbnailDownload.headers.get("content-disposition")?.startsWith("inline") === true,
    "thumbnail inline disposition",
  );

  // El original no se conserva en OPTIMIZED_ONLY
  const missingOriginal = await rawGet(
    keyA.secret,
    `/api/v1/files/${productData.id}/download?representation=original`,
  );
  ok(missingOriginal.status === 404, "original not available in OPTIMIZED_ONLY");
  const missingOriginalBody = JSON.parse(missingOriginal.bytes.toString("utf8"));
  ok(
    missingOriginalBody?.error?.code === "REPRESENTATION_NOT_FOUND",
    "original missing returns REPRESENTATION_NOT_FOUND",
  );

  // 2. delivery_photo: KEEP_ORIGINAL + orientación EXIF + original intacto
  const deliveryData = await uploadOk(
    keyA.secret,
    { buffer: deliveryJpeg, filename: "entrega.jpg", mimeType: "image/jpeg" },
    {
      category: "delivery_photo",
      external_module: "logistics",
      external_entity_type: "delivery",
      external_entity_id: "ENT-000123",
      metadata: JSON.stringify({ warehouse: "GYE", order_id: "PED-000456" }),
    },
    "upload delivery_photo EXIF JPEG",
  );
  ok(deliveryData.optimization_status === "OPTIMIZED", "delivery optimized");
  ok(deliveryData.retention_policy === "KEEP_ORIGINAL", "delivery KEEP_ORIGINAL");
  ok(deliveryData.original_retained === true, "delivery original retained");
  ok(deliveryData.primary_representation === "OPTIMIZED", "delivery primary optimized");
  ok(deliveryData.mime_type === "image/webp", "delivery stored WebP");
  ok(deliveryData.original_width === 900 && deliveryData.original_height === 1200, "EXIF orientation corrected dims");
  ok(deliveryData.stored_width === 900 && deliveryData.stored_height === 1200, "optimized rotated dims");
  ok(
    Array.isArray(deliveryData.variants) &&
      deliveryData.variants.length === 1 &&
      deliveryData.variants[0].variant_type === "ORIGINAL" &&
      deliveryData.variants[0].sha256 === sha256Buffer(deliveryJpeg),
    "delivery retains original variant with original SHA",
  );
  ok(
    deliveryData.stored_physical_bytes ===
      String(deliveryJpeg.length + Number(deliveryData.stored_size_bytes)),
    "physical bytes include original + optimized",
  );
  const deliveryOriginal = await rawGet(
    keyA.secret,
    `/api/v1/files/${deliveryData.id}/download?representation=original`,
  );
  ok(deliveryOriginal.status === 200, "delivery original download");
  ok(
    deliveryOriginal.headers.get("content-type")?.includes("image/jpeg") === true &&
      sha256Buffer(deliveryOriginal.bytes) === sha256Buffer(deliveryJpeg) &&
      deliveryOriginal.bytes.equals(deliveryJpeg),
    "retained original is byte-identical",
  );
  const deliveryPrimary = await rawGet(
    keyA.secret,
    `/api/v1/files/${deliveryData.id}/download`,
  );
  ok(deliveryPrimary.status === 200, "delivery primary download");
  const deliveryMeta = await sharp(deliveryPrimary.bytes).metadata();
  ok(
    deliveryMeta.width === 900 &&
      deliveryMeta.height === 1200 &&
      deliveryMeta.exif === undefined,
    "delivery optimized rotated and EXIF stripped",
  );
  ok(
    sha256Buffer(deliveryPrimary.bytes) === deliveryData.stored_sha256,
    "delivery primary SHA matches stored SHA",
  );
  const deliverySigned = await apiJson(
    "POST",
    `/api/v1/files/${deliveryData.id}/signed-url`,
    {
      apiKey: keyA.secret,
      body: { expires_in_seconds: 300, representation: "original" },
    },
  );
  expectStatus(deliverySigned, 200, "signed URL for retained original");
  ok(deliverySigned.body.data.representation === "original", "signed representation original");
  const signedOriginalResponse = await fetch(deliverySigned.body.data.url);
  const signedOriginalBytes = Buffer.from(await signedOriginalResponse.arrayBuffer());
  ok(
    signedOriginalResponse.status === 200 &&
      signedOriginalBytes.equals(deliveryJpeg),
    "signed URL returns retained original bytes",
  );

  // 3. warehouse_evidence: OPTIMIZED_ONLY sin thumbnail
  const warehouseData = await uploadOk(
    keyA.secret,
    { buffer: warehousePng, filename: "movimiento.png", mimeType: "image/png" },
    {
      category: "warehouse_evidence",
      external_module: "warehouse",
      external_entity_type: "movement",
      external_entity_id: "MOV-000111",
    },
    "upload warehouse_evidence PNG",
  );
  ok(
    warehouseData.optimization_status === "OPTIMIZED" &&
      warehouseData.primary_representation === "OPTIMIZED" &&
      warehouseData.retention_policy === "OPTIMIZED_ONLY" &&
      warehouseData.original_retained === false,
    "warehouse optimized only",
  );
  ok(
    warehouseData.stored_width === 1600 && warehouseData.stored_height === 1067,
    "warehouse resized to max 1600 preserving aspect",
  );
  ok(warehouseData.variants.length === 0, "warehouse has no extra variants");
  ok(
    warehouseData.stored_physical_bytes === warehouseData.stored_size_bytes,
    "warehouse physical equals optimized",
  );

  // 4. delivery_signature: WebP lossless, sin redimensionar, transparencia
  const signatureData = await uploadOk(
    keyA.secret,
    { buffer: signaturePng, filename: "firma.png", mimeType: "image/png" },
    {
      category: "delivery_signature",
      external_module: "logistics",
      external_entity_type: "delivery",
      external_entity_id: "ENT-000123",
    },
    "upload delivery_signature PNG",
  );
  ok(
    signatureData.optimization_status === "OPTIMIZED" &&
      signatureData.retention_policy === "KEEP_ORIGINAL" &&
      signatureData.original_retained === true,
    "signature optimized keeping original",
  );
  ok(
    signatureData.stored_width === 600 && signatureData.stored_height === 400,
    "signature not resized",
  );
  const signaturePrimary = await rawGet(
    keyA.secret,
    `/api/v1/files/${signatureData.id}/download`,
  );
  const signatureMeta = await sharp(signaturePrimary.bytes).metadata();
  ok(
    signatureMeta.format === "webp" &&
      signatureMeta.hasAlpha === true &&
      signatureMeta.width === 600 &&
      signatureMeta.height === 400,
    "signature WebP preserves transparency",
  );
  ok(
    signatureData.variants.some(
      (variant: Json) =>
        variant.variant_type === "ORIGINAL" &&
        variant.sha256 === sha256Buffer(signaturePng),
    ),
    "signature retains original variant",
  );

  // 5. PDF invoice: ORIGINAL_ONLY, sin Sharp
  const pdfData = await uploadOk(
    keyA.secret,
    { buffer: invoicePdf, filename: "factura.pdf", mimeType: "application/pdf" },
    {
      category: "invoice",
      external_module: "orders",
      external_entity_type: "order",
      external_entity_id: "PED-000456",
    },
    "upload PDF invoice",
  );
  ok(
    pdfData.optimization_status === "NOT_REQUIRED" &&
      pdfData.primary_representation === "ORIGINAL" &&
      pdfData.retention_policy === "ORIGINAL_ONLY" &&
      pdfData.optimization_profile === "invoice",
    "PDF kept ORIGINAL_ONLY",
  );
  ok(
    pdfData.mime_type === "application/pdf" &&
      pdfData.original_mime_type === "application/pdf" &&
      pdfData.stored_size_bytes === String(invoicePdf.length) &&
      pdfData.stored_physical_bytes === String(invoicePdf.length) &&
      pdfData.variants.length === 0,
    "PDF stored untouched without variants",
  );
  ok(pdfData.original_width === null && pdfData.stored_width === null, "PDF dims null");
  const pdfDownload = await rawGet(keyA.secret, `/api/v1/files/${pdfData.id}/download`);
  ok(
    pdfDownload.status === 200 && pdfDownload.bytes.equals(invoicePdf),
    "PDF download byte-identical",
  );

  // 6. Categoría desconocida: fallback seguro ORIGINAL_ONLY
  const unknownData = await uploadOk(
    keyA.secret,
    { buffer: productJpeg, filename: "custom.jpg", mimeType: "image/jpeg" },
    { category: `custom_category_${runId}` },
    "upload unknown category image",
  );
  ok(
    unknownData.optimization_status === "NOT_REQUIRED" &&
      unknownData.optimization_profile === "original" &&
      unknownData.primary_representation === "ORIGINAL" &&
      unknownData.retention_policy === "ORIGINAL_ONLY" &&
      unknownData.original_retained === true &&
      unknownData.mime_type === "image/jpeg" &&
      unknownData.stored_size_bytes === String(productJpeg.length) &&
      unknownData.variants.length === 0,
    "unknown category uses safe ORIGINAL_ONLY",
  );
  ok(
    unknownData.original_width === 2000 && unknownData.original_height === 1200,
    "ORIGINAL_ONLY image still reports dimensions",
  );

  // 7. SKIPPED_NO_BENEFIT con umbral alto en app separada
  const lowBenefitResult = await uploadFile(
    keyA.secret,
    { buffer: productJpeg, filename: "skip.jpg", mimeType: "image/jpeg" },
    { category: "product_image", external_entity_id: "SKIP-001" },
    { baseUrl: lowBenefitBase },
  );
  expectStatus(lowBenefitResult, 201, "low-benefit upload");
  const lowBenefitData = lowBenefitResult.body.data;
  createdFileIds.add(lowBenefitData.id);
  ok(
    lowBenefitData.optimization_status === "SKIPPED_NO_BENEFIT" &&
      lowBenefitData.primary_representation === "ORIGINAL" &&
      lowBenefitData.mime_type === "image/jpeg" &&
      lowBenefitData.original_retained === true &&
      lowBenefitData.variants.length === 0 &&
      lowBenefitData.stored_size_bytes === String(productJpeg.length) &&
      lowBenefitData.stored_physical_bytes === String(productJpeg.length),
    "insufficient saving keeps original without redundant objects",
  );
  ok(
    lowBenefitData.compression_percent === null &&
      typeof lowBenefitData.processing_time_ms === "number",
    "skipped optimization keeps original as primary and reports processing time",
  );

  // 8. Fallo de almacenamiento en carga optimizada: FAILED sin variantes ni huérfanos
  const failureUpload = await uploadFile(
    keyA.secret,
    { buffer: deliveryJpeg, filename: "fail-optimized.jpg", mimeType: "image/jpeg" },
    { category: "delivery_photo" },
    { baseUrl: failureBase },
  );
  expectError(failureUpload, 502, "STORAGE_UPLOAD_FAILED", "optimized upload failure");
  const failedList = await apiJson(
    "GET",
    "/api/v1/files?status=FAILED&limit=100",
    { apiKey: keyA.secret },
  );
  expectStatus(failedList, 200, "list FAILED files");
  const failedFile = failedList.body.data.items.find(
    (item: Json) => item.original_filename === "fail-optimized.jpg",
  );
  ok(
    failedFile &&
      failedFile.status === "FAILED" &&
      failedFile.stored_size_bytes === "0" &&
      failedFile.stored_physical_bytes === "0" &&
      failedFile.variants.length === 0,
    "failed optimized upload is FAILED with zero stored size and no variants",
  );
  const failedDb = await prisma.storedFile.findUniqueOrThrow({
    where: { id: failedFile.id },
  });
  ok((await provider.exists(failedDb.objectKey)) === false, "no orphan object for failed upload");

  // 9. Idempotencia con archivo optimizado
  const idemKey = `s05-idem-${runId}-0001`;
  const idemFirst = await uploadOk(
    keyA.secret,
    { buffer: productJpeg, filename: "idem-silla.jpg", mimeType: "image/jpeg" },
    { category: "product_image" },
    "idempotent optimized upload first",
    { idempotencyKey: idemKey },
  );
  const idemRetry = await uploadFile(
    keyA.secret,
    { buffer: productJpeg, filename: "idem-silla.jpg", mimeType: "image/jpeg" },
    { category: "product_image" },
    { idempotencyKey: idemKey },
  );
  expectStatus(idemRetry, 201, "idempotent optimized replay");
  ok(
    idemRetry.body.data.id === idemFirst.id &&
      idemRetry.headers.get("idempotency-replayed") === "true" &&
      idemRetry.body.data.variants.length === idemFirst.variants.length,
    "idempotency replays optimized result with variants",
  );
  expectError(
    await uploadFile(
      keyA.secret,
      { buffer: warehousePng, filename: "idem-other.png", mimeType: "image/png" },
      { category: "product_image" },
      { idempotencyKey: idemKey },
    ),
    409,
    "IDEMPOTENCY_CONFLICT",
    "idempotency conflict with different content",
  );

  // 10. Cuota con espacio físico total: KEEP_ORIGINAL no cabe si solo cabe el optimizado
  // Ajustamos la cuota de B a original + 1 KB (el físico real incluye además el optimizado)
  const patchB = await apiJson("PATCH", `/api/v1/projects/${projectB.id}`, {
    token: superToken,
    body: { storage_quota_bytes: String(deliveryJpeg.length + 1024) },
  });
  expectStatus(patchB, 200, "set tight quota on project B");
  const keyB = await createKey(projectB.id, "quota-b");
  expectError(
    await uploadFile(
      keyB.secret,
      { buffer: deliveryJpeg, filename: "quota.jpg", mimeType: "image/jpeg" },
      { category: "delivery_photo" },
    ),
    413,
    "STORAGE_QUOTA_EXCEEDED",
    "physical total quota includes retained original",
  );
  const bPrefix = projectB.storage_prefix as string;
  const bObjects = (await listAllBucketObjects()).filter((object) =>
    object.key.startsWith(bPrefix),
  );
  ok(bObjects.length === 0, "quota failure left no objects in project B");

  // 11. Estadísticas reales y aislamiento
  const statsA = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyA.secret,
  });
  expectStatus(statsA, 200, "storage stats A");
  const listA = await apiJson("GET", "/api/v1/files?status=READY&limit=100", {
    apiKey: keyA.secret,
  });
  expectStatus(listA, 200, "list READY files A");
  const readyItems: Json[] = listA.body.data.items;
  const expectedPhysical = readyItems.reduce(
    (total: number, item: Json) => total + Number(item.stored_physical_bytes),
    0,
  );
  const sumPrimary = readyItems.reduce(
    (total: number, item: Json) => total + Number(item.stored_size_bytes),
    0,
  );
  ok(
    statsA.body.data.file_count === readyItems.length &&
      statsA.body.data.stored_bytes === String(expectedPhysical),
    "stats use physical stored bytes including variants",
  );
  ok(
    expectedPhysical > sumPrimary,
    "physical total exceeds primary total because originals/thumbnails are counted",
  );
  ok(
    statsA.body.data.quota_bytes === "209715200" &&
      statsA.body.data.remaining_bytes === String(209715200 - expectedPhysical),
    "stats quota and remaining",
  );
  ok(
    statsA.body.data.by_category.reduce(
      (total: number, row: Json) => total + Number(row.stored_bytes),
      0,
    ) === expectedPhysical,
    "stats category distribution sums physical bytes",
  );
  const statsB = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyB.secret,
  });
  expectStatus(statsB, 200, "storage stats B");
  ok(statsB.body.data.file_count === 0 && statsB.body.data.stored_bytes === "0", "project B stats isolated");
  expectError(
    await apiJson("GET", `/api/v1/files/${productData.id}`, { apiKey: keyB.secret }),
    404,
    "FILE_NOT_FOUND",
    "key B cannot read file A",
  );
  const crossDownload = await rawGet(
    keyB.secret,
    `/api/v1/files/${productData.id}/download`,
  );
  ok(crossDownload.status === 404, "key B cannot download file A");
  const listB = await apiJson("GET", "/api/v1/files?status=READY&limit=100", {
    apiKey: keyB.secret,
  });
  expectStatus(listB, 200, "list B");
  ok(listB.body.data.items.length === 0, "key B list isolated");

  // 12. Eliminación de archivo con variantes (original + optimizado)
  const deleteData = await uploadOk(
    keyA.secret,
    { buffer: deliveryJpeg, filename: "delete-delivery.jpg", mimeType: "image/jpeg" },
    { category: "delivery_photo" },
    "upload file to delete with variants",
  );
  const deleteDb = await prisma.storedFile.findUniqueOrThrow({
    where: { id: deleteData.id },
    include: { variants: true },
  });
  ok(deleteDb.variants.length === 1, "delete candidate has original variant");
  const keysToDelete = [
    deleteDb.objectKey,
    ...deleteDb.variants.map((variant) => variant.objectKey),
  ];
  const deleteResult = await apiJson("DELETE", `/api/v1/files/${deleteData.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(deleteResult, 200, "delete optimized file with variants");
  ok(deleteResult.body.data.status === "DELETED", "deleted status");
  for (const key of keysToDelete) {
    ok((await provider.exists(key)) === false, "all objects (primary and variants) deleted from R2");
  }
  const getDeleted = await apiJson("GET", `/api/v1/files/${deleteData.id}`, {
    apiKey: keyA.secret,
  });
  expectStatus(getDeleted, 200, "deleted metadata retained");
  ok(getDeleted.body.data.status === "DELETED", "deleted file retains metadata");
  const statsAfterDelete = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: keyA.secret,
  });
  expectStatus(statsAfterDelete, 200, "stats after delete");
  ok(
    statsAfterDelete.body.data.file_count === statsA.body.data.file_count &&
      statsAfterDelete.body.data.stored_bytes ===
        statsA.body.data.stored_bytes,
    "stats return to prior totals after deleting the extra file and its variants",
  );

  // 13. Auditoría sin secretos ni URLs firmadas + campos de optimización
  const auditItems: Json[] = [];
  let auditPage = 1;
  let totalPages = 1;
  do {
    const pageResult = await apiJson(
      "GET",
      `/api/v1/projects/${projectA.id}/audit-logs?page=${auditPage}&limit=100`,
      { token: superToken },
    );
    expectStatus(pageResult, 200, `audit page ${auditPage}`);
    auditItems.push(...pageResult.body.data.items);
    totalPages = pageResult.body.data.pagination.total_pages;
    auditPage += 1;
  } while (auditPage <= totalPages && auditPage <= 10);

  const uploadedAudit = auditItems.filter((item: Json) => item.action === "FILE_UPLOADED");
  ok(uploadedAudit.length >= 8, "audit logs uploaded files");
  ok(
    uploadedAudit.some(
      (item: Json) =>
        item.metadata?.optimization_status === "OPTIMIZED" &&
        item.metadata?.primary_representation === "OPTIMIZED" &&
        item.metadata?.optimization_profile === "product_image",
    ),
    "audit includes optimization metadata",
  );
  const auditText = JSON.stringify(auditItems);
  for (const secretValue of [keyA.secret, keyB.secret, superPassword]) {
    ok(!auditText.includes(secretValue), "audit logs contain no secrets");
  }
  ok(
    !auditText.includes("X-Amz-Signature") &&
      !auditText.includes(deliverySigned.body.data.url),
    "audit logs contain no signed URLs",
  );
  ok(
    !auditText.includes("objectKey") && !auditText.includes("object_key"),
    "audit logs contain no object keys",
  );

  // 14. Temporales limpios
  const tempEntries = await readdir(tempDir);
  ok(tempEntries.length === 0, "temporary upload directory is empty");

  // 15. Limpieza controlada de R2
  const bucketNow = await listAllBucketObjects();
  const sessionPrefixes = [
    projectA.storage_prefix as string,
    projectB.storage_prefix as string,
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
    `[S05] Objetos de prueba en R2 pendientes de limpieza: ${sessionObjects.length} (${sessionBytes} bytes)`,
  );

  let cleanupConfirmed = true;
  let deletedObjects = 0;
  if (sessionObjects.length > 0) {
    const confirmation = await askCleanupConfirmation();
    cleanupConfirmed = confirmation === "ELIMINAR";
    if (!cleanupConfirmed) {
      console.log("[S05] Limpieza cancelada. Inventario pendiente:");
      for (const object of sessionObjects) {
        console.log(`  - ${object.key} (${object.size} bytes)`);
      }
    } else {
      for (const object of sessionObjects) {
        ok(
          sessionPrefixes.some((prefix) => object.key.startsWith(prefix)),
          "refusing to delete outside session project prefixes",
        );
        ok(!initialKeys.has(object.key), "refusing to delete preexisting object");
        await provider.delete(object.key);
        deletedObjects += 1;
      }
      await prisma.storedFile.updateMany({
        where: {
          projectId: { in: [projectA.id, projectB.id] },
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
  ok(preexistingPreserved, "preexisting objects remain untouched");
  if (cleanupConfirmed) {
    ok(
      finalSessionObjects.length === 0,
      "all session objects removed from R2 after confirmed cleanup",
    );
  }

  console.log(
    `[S05] Limpieza: confirmada=${cleanupConfirmed}, eliminados=${deletedObjects}, restantes_sesion=${finalSessionObjects.length}, bucket_final_objetos=${finalObjects.length}, preexistentes_intactos=${preexistingPreserved}`,
  );
  console.log(
    `[S05] Integración completada correctamente (assertions=${checks}, archivos_creados=${createdFileIds.size})`,
  );
}

try {
  await main();
} catch (error) {
  console.error(`[S05] ERROR: ${error instanceof Error ? error.message : "Error desconocido"}`);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([mainApp.close(), failureApp.close(), lowBenefitApp.close()]);
  provider.destroy?.();
  await prisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
}
