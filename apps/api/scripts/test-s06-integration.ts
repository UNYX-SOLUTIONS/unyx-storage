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
import type { StorageObject } from "@unyx/shared";
import { sha256Buffer } from "../src/utils/sha256.js";

type Json = any;

interface HttpResult {
  status: number;
  body: Json;
  headers: Headers;
}

interface RequestOptions {
  token?: string;
  apiKey?: string;
  projectId?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

const runId = randomUUID().slice(0, 8);
const baseConfig = loadConfig();
if (baseConfig.nodeEnv === "production") {
  throw new Error("S06 integration tests must not run with NODE_ENV=production.");
}

const tempDir = await mkdtemp(join(tmpdir(), "unyx-s06-"));

const config: AppConfig = {
  ...baseConfig,
  apiHost: "127.0.0.1",
  apiPort: 0,
  logLevel: (process.env.S06_LOG_LEVEL as AppConfig["logLevel"]) ?? "silent",
  uploadTempDir: tempDir,
  rateLimit: { max: 100_000, windowMs: 60_000 },
  apiRateLimit: { max: 100_000, windowMs: 60_000 },
  loginRateLimit: { max: 100_000, windowMs: 60_000 },
  refreshRateLimit: { max: 100_000, windowMs: 60_000 },
  adminRateLimit: { max: 100_000, windowMs: 60_000 },
};

const prisma = createPrismaClient(config);
const provider: StorageProvider = createStorageProvider(config);
const app = await buildApp({ config });

await app.listen({ host: "127.0.0.1", port: 0 });
const address = app.server.address();
if (!address || typeof address === "string") {
  throw new Error("Could not determine test server address.");
}
const baseUrl = `http://127.0.0.1:${address.port}`;

let checks = 0;
let testInitialKeys = new Set<string>();
let testProjectPrefixes: string[] = [];
let cleanupFinished = false;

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
  if (options.projectId) headers["X-Project-Id"] = options.projectId;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < (method === "GET" ? 2 : 1); attempt += 1) {
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && method === "GET") {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
  if (!response) {
    throw new Error(
      `${method} ${path} failed: ${lastError instanceof Error ? lastError.message : "unknown"}`,
    );
  }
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

async function multipartRequest(
  path: string,
  file: UploadFileInput | null,
  fields: Record<string, string>,
  options: {
    token?: string;
    apiKey?: string;
    projectId?: string;
    extraFiles?: UploadFileInput[];
  },
): Promise<HttpResult> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  if (file) {
    form.append(
      "file",
      new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }),
      file.filename,
    );
  }
  for (const extra of options.extraFiles ?? []) {
    form.append(
      "file",
      new Blob([new Uint8Array(extra.buffer)], { type: extra.mimeType }),
      extra.filename,
    );
  }
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["X-API-Key"] = options.apiKey;
  if (options.projectId) headers["X-Project-Id"] = options.projectId;

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers,
      body: form,
    });
  } catch (error) {
    throw new Error(
      `POST multipart ${path} (${file?.filename ?? "no-file"}) failed: ${error instanceof Error ? error.message : "unknown"}`,
    );
  }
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

async function rawGet(
  path: string,
  options: { token?: string; apiKey?: string; projectId?: string },
): Promise<{ status: number; headers: Headers; bytes: Buffer; text?: string }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["X-API-Key"] = options.apiKey;
  if (options.projectId) headers["X-Project-Id"] = options.projectId;
  let response: Response | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetch(`${baseUrl}${path}`, { headers });
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
  if (!response) {
    throw new Error(
      `GET raw ${path} failed: ${lastError instanceof Error ? lastError.message : "unknown"}`,
    );
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new Error(
      `GET raw ${path} body failed: ${error instanceof Error ? error.message : "unknown"}`,
    );
  }
  return {
    status: response.status,
    headers: response.headers,
    bytes,
    ...(response.headers.get("content-type")?.includes("application/json")
      ? { text: bytes.toString("utf8") }
      : {}),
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

const ANIMATED_WEBP_BASE64 =
  "UklGRkYBAABXRUJQVlA4WAoAAAACAAAAHwAAHwAAQU5JTQYAAAAAAAAAAABBTk1GXAAAAAAAAAAAAB8AAB8AAGQAAAJWUDggRAAAALADAJ0BKiAAIAA+bTSWR6QjIiEoCACADYllAMkCgH4AAtaQY7UAAP7wm0P/yC5YXXI1//ID/kB/yA//kB/+m9mp84AAQU5NRlQAAAAAAAAAAAAfAAAfAABkAAAAVlA4IDwAAADUAgCdASogACAAPm00lkeCgIAAANiWUAdgAExQ4dowAP75Hdv//kB//kB//kB//ID//iF3shz/9P4AAABBTk1GWgAAAAAAAAAAAB8AAB8AAGQAAABWUDggQgAAAHQDAJ0BKiAAIAA+bTSWR4KAgAAA2JZQC7LoB+AH4AAuiJgusAD+5Yc//a0Bwar/M//+++FEduv9CX9kpi2p8YAAAA==";

async function main(): Promise<void> {
  console.log(`[S06] Inicio de pruebas de integración (run=${runId})`);
  console.log(`[S06] API de prueba: ${baseUrl}`);

  const initialObjects = await listAllBucketObjects();
  const initialKeys = new Set(initialObjects.map((object) => object.key));
  testInitialKeys = initialKeys;
  console.log(
    `[S06] Inventario inicial del bucket: objetos=${initialObjects.length}, bytes=${initialObjects.reduce((total, object) => total + object.size, 0)}`,
  );

  // Usuarios de prueba
  const superEmail = `super.s06.${runId}@example.test`;
  const managerEmail = `manager.s06.${runId}@example.test`;
  const readerEmail = `reader.s06.${runId}@example.test`;
  const superPassword = `S06-Super-${randomBytes(12).toString("hex")}`;
  const managerPassword = `S06-Manager-${randomBytes(12).toString("hex")}`;
  const readerPassword = `S06-Reader-${randomBytes(12).toString("hex")}`;

  const superUser = await prisma.user.create({
    data: {
      email: superEmail,
      name: "S06 Super Admin",
      passwordHash: await hashPassword(superPassword),
      role: "SUPER_ADMIN",
      status: "ACTIVE",
    },
  });
  const managerUser = await prisma.user.create({
    data: {
      email: managerEmail,
      name: "S06 Project Manager",
      passwordHash: await hashPassword(managerPassword),
      role: "VIEWER",
      status: "ACTIVE",
    },
  });
  const readerUser = await prisma.user.create({
    data: {
      email: readerEmail,
      name: "S06 Project Reader",
      passwordHash: await hashPassword(readerPassword),
      role: "VIEWER",
      status: "ACTIVE",
    },
  });

  const login = async (email: string, password: string): Promise<string> => {
    const result = await apiJson("POST", "/api/v1/auth/login", {
      body: { email, password },
    });
    expectStatus(result, 200, `login ${email}`);
    return result.body.data.access_token as string;
  };
  const superToken = await login(superEmail, superPassword);
  const managerToken = await login(managerEmail, managerPassword);
  const readerToken = await login(readerEmail, readerPassword);

  const createProject = async (
    name: string,
    slug: string,
    quotaBytes: string,
  ): Promise<Json> => {
    const result = await apiJson("POST", "/api/v1/projects", {
      token: superToken,
      body: {
        name,
        slug,
        storage_quota_bytes: quotaBytes,
        max_file_size_bytes: "26214400",
        allowed_mime_types: [
          "image/jpeg",
          "image/png",
          "image/webp",
          "application/pdf",
        ],
        default_visibility: "PRIVATE",
      },
    });
    expectStatus(result, 201, `create project ${name}`);
    return result.body.data.project;
  };

  const projectA = await createProject(
    "ALTOSA-S06-DEV",
    `altosa-s06-${runId}`,
    "209715200",
  );
  const projectB = await createProject(
    "ALTOSA-S06-OTRO",
    `altosa-s06-otro-${runId}`,
    "104857600",
  );
  testProjectPrefixes = [
    projectA.storage_prefix as string,
    projectB.storage_prefix as string,
  ];

  const addMember = async (
    projectId: string,
    userId: string,
    role: "OWNER" | "MANAGER" | "READER",
  ): Promise<void> => {
    const result = await apiJson("POST", `/api/v1/projects/${projectId}/members`, {
      token: superToken,
      body: { user_id: userId, role },
    });
    expectStatus(result, 201, `add member ${role}`);
  };
  await addMember(projectA.id, managerUser.id, "MANAGER");
  await addMember(projectA.id, readerUser.id, "READER");

  const allScopes = [
    "files:upload",
    "files:read",
    "files:list",
    "files:delete",
    "files:metadata",
    "files:signed-url",
    "storage:stats",
  ];
  const keyResult = await apiJson(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys`,
    {
      token: superToken,
      body: { name: "S06 integración", scopes: allScopes },
    },
  );
  expectStatus(keyResult, 201, "create API key S06");
  const apiKeySecret: string = keyResult.body.data.secret;

  // 1. /api/v1/info ampliado
  const infoResult = await apiJson("GET", "/api/v1/info");
  expectStatus(infoResult, 200, "public service info");
  const info = infoResult.body;
  ok(
    info.service === "unyx-storage-api" && typeof info.version === "string",
    "info service and version",
  );
  ok(
    info.environment === baseConfig.nodeEnv,
    "info environment matches config",
  );
  ok(
    info.storage.provider === baseConfig.storage.provider &&
      info.storage.integration_status === "integrated" &&
      info.storage.verified === true,
    "info storage status",
  );
  ok(
    info.limits.max_upload_size_mb === baseConfig.limits.maxUploadSizeMb &&
      info.limits.max_image_pixels === baseConfig.limits.maxImagePixels &&
      info.limits.max_processing_concurrency ===
        baseConfig.limits.maxProcessingConcurrency &&
      info.limits.max_processing_queue === baseConfig.optimization.maxQueue &&
      info.limits.optimization_min_saving_percent ===
        baseConfig.optimization.minSavingPercent &&
      info.limits.optimization_timeout_seconds ===
        baseConfig.optimization.timeoutSeconds &&
      info.limits.signed_url_expiration_seconds ===
        baseConfig.limits.signedUrlExpirationSeconds,
    "info limits expose configured values",
  );
  ok(
    Array.isArray(info.supported_formats) &&
      ["image/jpeg", "image/png", "image/webp", "application/pdf"].every((mime) =>
        info.supported_formats.includes(mime),
      ),
    "info supported formats",
  );
  const productProfile = info.optimization_profiles.find(
    (profile: Json) => profile.name === "product_image",
  );
  ok(
    productProfile &&
      productProfile.output_format === "webp" &&
      productProfile.quality === 85 &&
      productProfile.max_dimension_px === 1920 &&
      productProfile.lossless === false &&
      productProfile.retention_policy === "OPTIMIZED_ONLY" &&
      productProfile.generate_thumbnail === true,
    "info product_image profile contract",
  );
  const originalProfile = info.optimization_profiles.find(
    (profile: Json) => profile.name === "invoice",
  );
  ok(
    originalProfile &&
      originalProfile.output_format === "original" &&
      originalProfile.retention_policy === "ORIGINAL_ONLY" &&
      originalProfile.generate_thumbnail === false,
    "info ORIGINAL_ONLY profile contract",
  );
  const infoText = JSON.stringify(info);
  for (const secretValue of [
    baseConfig.auth.jwtSecret,
    baseConfig.auth.apiKeyHashSecret,
    baseConfig.storage.r2.secretAccessKey,
    baseConfig.storage.r2.accessKeyId,
    baseConfig.databaseUrl,
  ]) {
    ok(
      secretValue.length > 0 && !infoText.includes(secretValue),
      "info response contains no secrets",
    );
  }
  ok(
    !infoText.includes("accessKey") && !infoText.includes("secretAccessKey"),
    "info response exposes no credentials fields",
  );

  // 2. Fixtures y carga base con API Key
  const productJpeg = await sharp(rawPixels(1600, 1000, false), {
    raw: { width: 1600, height: 1000, channels: 3 },
  })
    .jpeg({ quality: 92 })
    .toBuffer();
  const alphaPng = await sharp(rawPixels(600, 400, true), {
    raw: { width: 600, height: 400, channels: 4 },
  })
    .png()
    .toBuffer();
  const invoicePdf = createTestPdf();
  const animatedWebp = Buffer.from(ANIMATED_WEBP_BASE64, "base64");

  const createdFileIds = new Set<string>();
  const uploadAsApiKey = async (
    file: UploadFileInput,
    fields: Record<string, string>,
    label: string,
  ): Promise<Json> => {
    const result = await multipartRequest("/api/v1/files", file, fields, {
      apiKey: apiKeySecret,
    });
    expectStatus(result, 201, label);
    const data = result.body.data;
    ok(data?.id && data.status === "READY", `${label}: READY with id`);
    ok(data.object_key === undefined, `${label}: no object key exposed`);
    createdFileIds.add(data.id);
    return data;
  };

  const productA = await uploadAsApiKey(
    { buffer: productJpeg, filename: `Silla-Madera-S06-${runId}.jpg`, mimeType: "image/jpeg" },
    { category: "product_image", external_module: "erp_altosa" },
    "upload Silla-Madera",
  );
  const productB = await uploadAsApiKey(
    { buffer: productJpeg, filename: `Silla-Oficina-S06-${runId}.jpg`, mimeType: "image/jpeg" },
    { category: "product_image", external_module: "erp_altosa" },
    "upload Silla-Oficina",
  );
  const invoiceFile = await uploadAsApiKey(
    { buffer: invoicePdf, filename: `Factura-S06-${runId}.pdf`, mimeType: "application/pdf" },
    { category: "invoice", external_module: "erp_altosa" },
    "upload Factura PDF",
  );
  const signatureFile = await uploadAsApiKey(
    { buffer: alphaPng, filename: `Firma-S06-${runId}.png`, mimeType: "image/png" },
    { category: "delivery_signature", external_module: "erp_altosa" },
    "upload Firma PNG",
  );
  ok(
    productA.optimization_status === "OPTIMIZED" &&
      productA.mime_type === "image/webp" &&
      productA.variants.some((variant: Json) => variant.variant_type === "THUMBNAIL"),
    "product A optimized with thumbnail",
  );
  ok(
    invoiceFile.optimization_status === "NOT_REQUIRED" &&
      invoiceFile.primary_representation === "ORIGINAL" &&
      invoiceFile.variants.length === 0,
    "invoice PDF kept original",
  );
  ok(
    signatureFile.optimization_status === "OPTIMIZED" &&
      signatureFile.original_retained === true &&
      signatureFile.variants.some((variant: Json) => variant.variant_type === "ORIGINAL"),
    "signature optimized keeping original",
  );

  // 3. Autenticación JWT + X-Project-Id y roles
  expectError(
    await apiJson("GET", "/api/v1/files", { token: readerToken }),
    400,
    "PROJECT_ID_REQUIRED",
    "JWT file list requires X-Project-Id",
  );
  expectError(
    await apiJson("GET", "/api/v1/storage/stats", { token: readerToken }),
    400,
    "PROJECT_ID_REQUIRED",
    "JWT stats requires X-Project-Id",
  );

  const readerList = await apiJson("GET", "/api/v1/files", {
    token: readerToken,
    projectId: projectA.id,
  });
  expectStatus(readerList, 200, "reader lists files with X-Project-Id");
  ok(
    readerList.body.data.items.length === 4 &&
      readerList.body.data.pagination.total === 4,
    "reader sees project A files",
  );

  const readerProject = await apiJson("GET", `/api/v1/projects/${projectA.id}`, {
    token: readerToken,
  });
  expectStatus(readerProject, 200, "reader gets project detail");
  ok(
    readerProject.body.data.project_role === "READER",
    "project detail exposes READER role",
  );
  const managerProject = await apiJson("GET", `/api/v1/projects/${projectA.id}`, {
    token: managerToken,
  });
  expectStatus(managerProject, 200, "manager gets project detail");
  ok(
    managerProject.body.data.project_role === "MANAGER",
    "project detail exposes MANAGER role",
  );

  expectError(
    await apiJson("GET", "/api/v1/files", {
      token: readerToken,
      projectId: projectB.id,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "reader cannot access project B via header",
  );
  expectError(
    await apiJson("GET", `/api/v1/files/${productA.id}`, {
      token: readerToken,
      projectId: projectB.id,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "reader cannot read project A file with project B header",
  );

  const apiKeyWithForeignHeader = await apiJson("GET", "/api/v1/files", {
    apiKey: apiKeySecret,
    projectId: projectB.id,
  });
  expectStatus(apiKeyWithForeignHeader, 200, "API key ignores X-Project-Id");
  ok(
    apiKeyWithForeignHeader.body.data.pagination.total === 4,
    "API key remains scoped to its own project",
  );

  const readerFile = await apiJson("GET", `/api/v1/files/${productA.id}`, {
    token: readerToken,
    projectId: projectA.id,
  });
  expectStatus(readerFile, 200, "reader gets file detail");
  ok(readerFile.body.data.id === productA.id, "reader file detail matches");

  const readerDownload = await rawGet(`/api/v1/files/${productA.id}/download`, {
    token: readerToken,
    projectId: projectA.id,
  });
  ok(
    readerDownload.status === 200 &&
      readerDownload.headers.get("content-type")?.includes("image/webp") === true &&
      sha256Buffer(readerDownload.bytes) === productA.stored_sha256,
    "reader downloads primary representation",
  );

  const readerSigned = await apiJson(
    "POST",
    `/api/v1/files/${productA.id}/signed-url`,
    {
      token: readerToken,
      projectId: projectA.id,
      body: { representation: "primary", expires_in_seconds: 120 },
    },
  );
  expectStatus(readerSigned, 200, "reader creates signed URL via JWT");
  ok(
    typeof readerSigned.body.data.url === "string" &&
      readerSigned.body.data.expires_in_seconds === 120 &&
      readerSigned.body.data.representation === "primary",
    "signed URL response contract with JWT",
  );
  let signedFetch: Response;
  try {
    signedFetch = await fetch(readerSigned.body.data.url);
  } catch (error) {
    const cause =
      error instanceof Error && "cause" in error
        ? (error as Error & { cause?: { code?: string; message?: string } }).cause
        : undefined;
    throw new Error(
      `signed URL fetch failed (host=${new URL(readerSigned.body.data.url).host}): ${error instanceof Error ? error.message : "unknown"} cause=${cause?.code ?? ""}:${cause?.message ?? ""}`,
    );
  }
  const signedBytes = Buffer.from(await signedFetch.arrayBuffer());
  ok(
    signedFetch.status === 200 && signedBytes.equals(readerDownload.bytes),
    "JWT signed URL downloads same primary bytes",
  );

  // 4. Estadísticas ampliadas (JWT y API Key)
  const statsByJwt = await apiJson("GET", "/api/v1/storage/stats", {
    token: readerToken,
    projectId: projectA.id,
  });
  expectStatus(statsByJwt, 200, "reader gets enhanced stats");
  const statsByKey = await apiJson("GET", "/api/v1/storage/stats", {
    apiKey: apiKeySecret,
  });
  expectStatus(statsByKey, 200, "API key gets enhanced stats");
  const stats = statsByJwt.body.data;
  ok(
    JSON.stringify(stats) === JSON.stringify(statsByKey.body.data),
    "JWT and API key stats are identical",
  );
  const baseFiles = [productA, productB, invoiceFile, signatureFile];
  const expectedOriginal = baseFiles.reduce(
    (total, file) => total + Number(file.original_size_bytes),
    0,
  );
  const expectedPrimary = baseFiles.reduce(
    (total, file) => total + Number(file.stored_size_bytes),
    0,
  );
  const expectedStored = baseFiles.reduce(
    (total, file) => total + Number(file.stored_physical_bytes),
    0,
  );
  const expectedVariant = expectedStored - expectedPrimary;
  const expectedSavings = expectedOriginal - expectedStored;
  ok(
    stats.file_count === 4 &&
      stats.ready_file_count === 4 &&
      stats.optimized_file_count === 3,
    "stats counters (total, ready, optimized)",
  );
  ok(
    stats.stored_bytes === String(expectedStored) &&
      stats.original_bytes === String(expectedOriginal) &&
      stats.primary_bytes === String(expectedPrimary) &&
      stats.variant_bytes === String(expectedVariant) &&
      stats.net_savings_bytes === String(expectedSavings),
    "stats byte breakdown (stored/original/primary/variant/net savings)",
  );
  ok(
    expectedVariant > 0 && Number(stats.net_savings_bytes) > 0,
    "stats reflect variants and positive net savings",
  );
  ok(
    stats.quota_bytes === "209715200" &&
      stats.remaining_bytes === String(209715200 - expectedStored),
    "stats quota and remaining",
  );
  ok(
    stats.by_category.reduce(
      (total: number, row: Json) => total + Number(row.stored_bytes),
      0,
    ) === expectedStored,
    "stats by_category sums physical bytes",
  );
  ok(
    stats.by_mime_type.some(
      (row: Json) => row.mime_type === "image/webp" && row.file_count === 3,
    ) && stats.by_mime_type.some((row: Json) => row.mime_type === "application/pdf"),
    "stats by_mime_type breakdown",
  );

  // 5. Permisos de lectura/escritura por rol
  expectError(
    await multipartRequest(
      "/api/v1/files",
      null,
      { category: "product_image" },
      { token: readerToken, projectId: projectA.id },
    ),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "reader cannot upload via JWT",
  );
  expectError(
    await apiJson("PATCH", `/api/v1/files/${productA.id}/metadata`, {
      token: readerToken,
      projectId: projectA.id,
      body: { category: "product_image" },
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "reader cannot update metadata",
  );
  expectError(
    await apiJson("DELETE", `/api/v1/files/${productA.id}`, {
      token: readerToken,
      projectId: projectA.id,
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "reader cannot delete files",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      null,
      { profile: "product_image" },
      { token: readerToken, projectId: projectA.id },
    ),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "reader cannot run optimization lab",
  );

  const managerUpload = await multipartRequest(
    "/api/v1/files",
    { buffer: productJpeg, filename: `Gerente-S06-${runId}.jpg`, mimeType: "image/jpeg" },
    {
      category: "product_image",
      external_module: "erp_altosa",
      external_entity_type: "product",
      external_entity_id: "PRD-JWT-01",
      metadata: JSON.stringify({ uploaded_via: "jwt_manager" }),
    },
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(managerUpload, 201, "manager uploads via JWT");
  const managerFile = managerUpload.body.data;
  createdFileIds.add(managerFile.id);
  ok(
    managerFile.status === "READY" &&
      managerFile.original_filename === `Gerente-S06-${runId}.jpg` &&
      managerFile.external_entity_id === "PRD-JWT-01" &&
      managerFile.metadata?.uploaded_via === "jwt_manager",
    "JWT upload persists metadata and external reference",
  );

  const metadataUpdate = await apiJson(
    "PATCH",
    `/api/v1/files/${managerFile.id}/metadata`,
    {
      token: managerToken,
      projectId: projectA.id,
      body: {
        category: "catalog",
        external_module: "altosa_erp",
        external_entity_type: "item",
        external_entity_id: "ITM-0007",
        metadata: { updated_via: "jwt_manager", checked: true },
      },
    },
  );
  expectStatus(metadataUpdate, 200, "manager updates file metadata");
  ok(
    metadataUpdate.body.data.category === "catalog" &&
      metadataUpdate.body.data.external_module === "altosa_erp" &&
      metadataUpdate.body.data.external_entity_type === "item" &&
      metadataUpdate.body.data.external_entity_id === "ITM-0007" &&
      metadataUpdate.body.data.metadata?.updated_via === "jwt_manager" &&
      metadataUpdate.body.data.metadata?.checked === true,
    "metadata update reflected in response",
  );
  const metadataReload = await apiJson("GET", `/api/v1/files/${managerFile.id}`, {
    token: managerToken,
    projectId: projectA.id,
  });
  expectStatus(metadataReload, 200, "reload updated file metadata");
  ok(
    metadataReload.body.data.category === "catalog" &&
      metadataReload.body.data.external_entity_id === "ITM-0007" &&
      metadataReload.body.data.metadata?.checked === true,
    "metadata update persisted",
  );

  expectError(
    await apiJson("DELETE", `/api/v1/files/${managerFile.id}`, {
      token: managerToken,
      projectId: projectA.id,
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "manager cannot delete files (owner only)",
  );

  const managerFileRow = await prisma.storedFile.findUniqueOrThrow({
    where: { id: managerFile.id },
    include: { variants: true },
  });
  const managerKeys = [
    managerFileRow.objectKey,
    ...managerFileRow.variants.map((variant) => variant.objectKey),
  ];
  const ownerDelete = await apiJson("DELETE", `/api/v1/files/${managerFile.id}`, {
    token: superToken,
    projectId: projectA.id,
  });
  expectStatus(ownerDelete, 200, "owner deletes file via JWT");
  ok(ownerDelete.body.data.status === "DELETED", "owner delete marks DELETED");
  for (const key of managerKeys) {
    ok(
      (await provider.exists(key)) === false,
      "deleted JWT file objects removed from R2",
    );
  }
  const statsAfterDelete = await apiJson("GET", "/api/v1/storage/stats", {
    token: superToken,
    projectId: projectA.id,
  });
  expectStatus(statsAfterDelete, 200, "stats after JWT delete");
  ok(
    statsAfterDelete.body.data.file_count === 4 &&
      statsAfterDelete.body.data.stored_bytes === stats.stored_bytes,
    "stats return to base totals after JWT delete",
  );

  // 6. Búsqueda, filtros y paginación
  const search = async (query: string, label: string): Promise<Json> => {
    const result = await apiJson("GET", `/api/v1/files?${query}`, {
      token: readerToken,
      projectId: projectA.id,
    });
    expectStatus(result, 200, label);
    return result.body.data;
  };
  const silla = await search("search=silla", "search silla");
  ok(
    silla.pagination.total === 2 &&
      silla.items.length === 2 &&
      silla.items.every((item: Json) =>
        item.original_filename.toLowerCase().includes("silla"),
      ),
    "search filters by filename case-insensitively",
  );
  const sillaUpper = await search("search=SILLA", "search SILLA uppercase");
  ok(sillaUpper.pagination.total === 2, "search is case-insensitive");
  const factura = await search("search=FACTURA", "search FACTURA uppercase");
  ok(
    factura.pagination.total === 1 &&
      factura.items[0].id === invoiceFile.id,
    "search FACTURA returns invoice",
  );
  const noMatch = await search(`search=inexistente-${runId}`, "search no match");
  ok(noMatch.pagination.total === 0 && noMatch.items.length === 0, "search no match");

  const filtered = await search(
    "search=Silla&category=product_image",
    "search + category filter",
  );
  ok(filtered.pagination.total === 2, "search combined with category match");
  const filteredEmpty = await search(
    "search=Silla&category=invoice",
    "search + category no match",
  );
  ok(filteredEmpty.pagination.total === 0, "search combined with category no match");
  const statusReady = await search("status=READY", "filter READY");
  ok(statusReady.pagination.total === 4, "status filter READY includes 4");
  const statusFailed = await search("status=FAILED", "filter FAILED");
  ok(statusFailed.pagination.total === 0, "status filter FAILED empty");

  const page1 = await search("page=1&limit=2", "pagination page 1");
  const page2 = await search("page=2&limit=2", "pagination page 2");
  ok(
    page1.items.length === 2 &&
      page2.items.length === 2 &&
      page1.pagination.total === 4 &&
      page1.pagination.total_pages === 2 &&
      page2.pagination.page === 2 &&
      page1.items[0].id !== page2.items[0].id,
    "pagination splits files and reports metadata",
  );

  // 7. Laboratorio de optimización
  const countRows = async (): Promise<{ files: number; variants: number }> => ({
    files: await prisma.storedFile.count({ where: { projectId: projectA.id } }),
    variants: await prisma.fileVariant.count({
      where: { file: { projectId: projectA.id } },
    }),
  });
  const beforeLabRows = await countRows();
  const beforeLabBucketKeys = new Set(
    (await listAllBucketObjects()).map((object) => object.key),
  );

  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      null,
      { profile: "product_image" },
      { token: managerToken },
    ),
    400,
    "PROJECT_ID_REQUIRED",
    "lab requires X-Project-Id",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      null,
      { profile: "product_image" },
      { token: managerToken, projectId: projectA.id },
    ),
    400,
    "FILE_REQUIRED",
    "lab requires a file",
  );

  const labPreview = await multipartRequest(
    "/api/v1/optimization/preview",
    { buffer: productJpeg, filename: "lab-product.jpg", mimeType: "image/jpeg" },
    {
      profile: "product_image",
      quality: "82",
      max_dimension: "800",
      lossless: "false",
      generate_thumbnail: "true",
    },
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(labPreview, 200, "manager creates product lab preview");
  const preview = labPreview.body.data;
  const previewId: string = preview.preview_id;
  ok(
    typeof previewId === "string" &&
      /^[0-9a-f-]{36}$/.test(previewId) &&
      preview.persisted === false,
    "preview returns UUID and persisted=false",
  );
  ok(
    new Date(preview.expires_at).getTime() > Date.now(),
    "preview expires_at is in the future",
  );
  ok(
    preview.profile.name === "product_image" &&
      preview.profile.max_dimension_px === 800 &&
      preview.profile.quality === 82 &&
      preview.profile.lossless === false &&
      preview.profile.generate_thumbnail === true,
    "preview reports overridden profile parameters",
  );
  ok(
    preview.original.filename === "lab-product.jpg" &&
      preview.original.mime_type === "image/jpeg" &&
      preview.original.width === 1600 &&
      preview.original.height === 1000 &&
      preview.original.size_bytes === String(productJpeg.length) &&
      preview.original.has_alpha === false,
    "preview original metrics",
  );
  ok(
    preview.optimized.mime_type === "image/webp" &&
      preview.optimized.width === 800 &&
      preview.optimized.height === 500 &&
      preview.optimized.has_alpha === false &&
      preview.optimized.quality === 82 &&
      preview.optimized.lossless === false &&
      preview.optimized.sha256.length === 64 &&
      Number(preview.optimized.size_bytes) > 0 &&
      Number(preview.optimized.size_bytes) < productJpeg.length &&
      preview.optimized.saving_bytes ===
        String(productJpeg.length - Number(preview.optimized.size_bytes)) &&
      typeof preview.optimized.compression_percent === "number",
    "preview optimized metrics",
  );
  ok(
    preview.thumbnail &&
      preview.thumbnail.mime_type === "image/webp" &&
      preview.thumbnail.width === 400 &&
      preview.thumbnail.height === 250 &&
      preview.thumbnail.sha256.length === 64 &&
      Number(preview.thumbnail.size_bytes) > 0,
    "preview thumbnail metrics",
  );
  ok(
    typeof preview.processing_time_ms === "number" &&
      preview.processing_time_ms >= 0 &&
      preview.resized.max_dimension_px === 800,
    "preview processing time and resize info",
  );

  // Sin persistencia: ni BD ni R2
  const afterPreviewRows = await countRows();
  ok(
    afterPreviewRows.files === beforeLabRows.files &&
      afterPreviewRows.variants === beforeLabRows.variants,
    "lab preview creates no StoredFile or FileVariant rows",
  );
  const afterPreviewBucketKeys = (await listAllBucketObjects()).map(
    (object) => object.key,
  );
  ok(
    afterPreviewBucketKeys.length === beforeLabBucketKeys.size &&
      afterPreviewBucketKeys.every((key) => beforeLabBucketKeys.has(key)),
    "lab preview writes no objects to R2",
  );

  const optimizedResult = await rawGet(
    `/api/v1/optimization/preview/${previewId}/result?kind=optimized`,
    { token: managerToken, projectId: projectA.id },
  );
  ok(
    optimizedResult.status === 200 &&
      optimizedResult.headers.get("content-type")?.includes("image/webp") === true &&
      optimizedResult.headers.get("x-unyx-sha256") === preview.optimized.sha256 &&
      optimizedResult.headers.get("cache-control")?.includes("no-store") === true &&
      sha256Buffer(optimizedResult.bytes) === preview.optimized.sha256 &&
      optimizedResult.bytes.length === Number(preview.optimized.size_bytes),
    "optimized preview result headers, hash and size",
  );
  const optimizedMeta = await sharp(optimizedResult.bytes).metadata();
  ok(
    optimizedMeta.format === "webp" &&
      optimizedMeta.width === 800 &&
      optimizedMeta.height === 500 &&
      optimizedMeta.hasAlpha === false,
    "optimized preview binary is WebP 800x500 without alpha",
  );

  const thumbnailResult = await rawGet(
    `/api/v1/optimization/preview/${previewId}/result?kind=thumbnail`,
    { token: managerToken, projectId: projectA.id },
  );
  ok(
    thumbnailResult.status === 200 &&
      thumbnailResult.headers.get("content-type")?.includes("image/webp") === true &&
      thumbnailResult.headers.get("x-unyx-sha256") === preview.thumbnail.sha256 &&
      sha256Buffer(thumbnailResult.bytes) === preview.thumbnail.sha256,
    "thumbnail preview result hash and content type",
  );
  const thumbnailMeta = await sharp(thumbnailResult.bytes).metadata();
  ok(
    thumbnailMeta.format === "webp" &&
      thumbnailMeta.width === 400 &&
      thumbnailMeta.height === 250,
    "thumbnail preview binary is WebP 400x250",
  );

  const readerPreviewAttempt = await rawGet(
    `/api/v1/optimization/preview/${previewId}/result?kind=optimized`,
    { token: readerToken, projectId: projectA.id },
  );
  ok(
    readerPreviewAttempt.status === 404 &&
      JSON.parse(readerPreviewAttempt.text ?? "{}")?.error?.code ===
        "PREVIEW_NOT_FOUND",
    "preview is isolated to its creator (reader gets 404)",
  );
  const apiKeyPreviewAttempt = await rawGet(
    `/api/v1/optimization/preview/${previewId}/result?kind=optimized`,
    { apiKey: apiKeySecret },
  );
  ok(
    apiKeyPreviewAttempt.status === 401 &&
      JSON.parse(apiKeyPreviewAttempt.text ?? "{}")?.error?.code ===
        "AUTH_REQUIRED",
    "API key cannot access optimization lab previews",
  );
  expectError(
    await apiJson(
      "GET",
      `/api/v1/optimization/preview/${previewId}/result?kind=optimized`,
      { token: managerToken, projectId: projectB.id },
    ),
    403,
    "PROJECT_ACCESS_DENIED",
    "preview result enforces project membership",
  );

  // Errores del laboratorio
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      { buffer: invoicePdf, filename: "lab.pdf", mimeType: "application/pdf" },
      { profile: "product_image" },
      { token: managerToken, projectId: projectA.id },
    ),
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    "lab rejects PDF",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      { buffer: animatedWebp, filename: "animado.webp", mimeType: "image/webp" },
      { profile: "product_image" },
      { token: managerToken, projectId: projectA.id },
    ),
    415,
    "ANIMATED_IMAGE_UNSUPPORTED",
    "lab rejects animated WebP",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      { buffer: productJpeg, filename: "lab-quality.jpg", mimeType: "image/jpeg" },
      { profile: "product_image", quality: "101" },
      { token: managerToken, projectId: projectA.id },
    ),
    400,
    "VALIDATION_ERROR",
    "lab rejects quality out of range",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      { buffer: productJpeg, filename: "lab-dim.jpg", mimeType: "image/jpeg" },
      { profile: "product_image", max_dimension: "10" },
      { token: managerToken, projectId: projectA.id },
    ),
    400,
    "VALIDATION_ERROR",
    "lab rejects max_dimension out of range",
  );
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      null,
      { profile: "product_image", campo_desconocido: "x" },
      { token: managerToken, projectId: projectA.id },
    ),
    400,
    "UNKNOWN_FORM_FIELD",
    "lab rejects unknown form field",
  );
  // PNG con alfa + pérdida de transparencia real (lossless): has_alpha real
  const alphaPreview = await multipartRequest(
    "/api/v1/optimization/preview",
    { buffer: alphaPng, filename: "lab-firma.png", mimeType: "image/png" },
    {
      profile: "delivery_signature",
      lossless: "true",
      generate_thumbnail: "false",
    },
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(alphaPreview, 200, "manager creates alpha lab preview");
  const alphaData = alphaPreview.body.data;
  const alphaPreviewId: string = alphaData.preview_id;
  ok(
    alphaData.original.mime_type === "image/png" &&
      alphaData.original.width === 600 &&
      alphaData.original.height === 400 &&
      alphaData.original.has_alpha === true,
    "alpha preview reports original alpha",
  );
  ok(
    alphaData.profile.lossless === true &&
      alphaData.profile.generate_thumbnail === false &&
      alphaData.optimized.lossless === true &&
      alphaData.optimized.quality === null &&
      alphaData.optimized.has_alpha === true &&
      alphaData.thumbnail === null,
    "lossless alpha preview reports real output alpha and no thumbnail",
  );
  const alphaResult = await rawGet(
    `/api/v1/optimization/preview/${alphaPreviewId}/result?kind=optimized`,
    { token: managerToken, projectId: projectA.id },
  );
  ok(
    alphaResult.status === 200 &&
      sha256Buffer(alphaResult.bytes) === alphaData.optimized.sha256,
    "alpha preview binary matches reported hash",
  );
  const alphaMeta = await sharp(alphaResult.bytes).metadata();
  ok(
    alphaMeta.format === "webp" &&
      alphaMeta.width === 600 &&
      alphaMeta.height === 400 &&
      alphaMeta.hasAlpha === true,
    "alpha preview WebP really preserves transparency",
  );

  const deletePreview = await apiJson(
    "DELETE",
    `/api/v1/optimization/preview/${previewId}`,
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(deletePreview, 200, "delete lab preview");
  ok(deletePreview.body.data.removed === true, "first preview delete removed=true");
  const deletedPreviewGet = await rawGet(
    `/api/v1/optimization/preview/${previewId}/result?kind=optimized`,
    { token: managerToken, projectId: projectA.id },
  );
  ok(
    deletedPreviewGet.status === 404 &&
      JSON.parse(deletedPreviewGet.text ?? "{}")?.error?.code ===
        "PREVIEW_NOT_FOUND",
    "deleted preview is no longer available",
  );
  const deletePreviewAgain = await apiJson(
    "DELETE",
    `/api/v1/optimization/preview/${previewId}`,
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(deletePreviewAgain, 200, "delete lab preview idempotent");
  ok(deletePreviewAgain.body.data.removed === false, "second delete removed=false");
  const releaseAlpha = await apiJson(
    "DELETE",
    `/api/v1/optimization/preview/${alphaPreviewId}`,
    { token: managerToken, projectId: projectA.id },
  );
  expectStatus(releaseAlpha, 200, "release alpha preview");
  ok(releaseAlpha.body.data.removed === true, "alpha preview released");

  // No hubo persistencia durante todo el laboratorio
  const finalLabRows = await countRows();
  ok(
    finalLabRows.files === beforeLabRows.files &&
      finalLabRows.variants === beforeLabRows.variants,
    "full lab flow leaves StoredFile/FileVariant untouched",
  );
  const finalLabStats = await apiJson("GET", "/api/v1/storage/stats", {
    token: managerToken,
    projectId: projectA.id,
  });
  expectStatus(finalLabStats, 200, "stats after lab flow");
  ok(
    finalLabStats.body.data.file_count === 4 &&
      finalLabStats.body.data.stored_bytes === stats.stored_bytes,
    "stats untouched after lab flow",
  );

  // Rechazo de múltiples archivos: se prueba al final porque Fastify responde
  // antes de consumir todo el cuerpo y la conexión HTTP puede resetearse.
  expectError(
    await multipartRequest(
      "/api/v1/optimization/preview",
      { buffer: productJpeg, filename: "lab-two-1.jpg", mimeType: "image/jpeg" },
      { profile: "product_image" },
      {
        token: managerToken,
        projectId: projectA.id,
        extraFiles: [
          { buffer: alphaPng, filename: "lab-two-2.png", mimeType: "image/png" },
        ],
      },
    ),
    400,
    "INVALID_MULTIPART",
    "lab rejects multiple files",
  );

  const tempEntries = await readdir(tempDir);
  ok(tempEntries.length === 0, "temporary upload/lab directory is empty");

  // 8. Limpieza controlada de R2
  const bucketNow = await listAllBucketObjects();
  const sessionPrefixes = testProjectPrefixes;
  const sessionObjects = bucketNow.filter((object) =>
    sessionPrefixes.some((prefix) => object.key.startsWith(prefix)),
  );
  const sessionBytes = sessionObjects.reduce(
    (total, object) => total + object.size,
    0,
  );
  ok(
    sessionObjects.every((object) => !initialKeys.has(object.key)),
    "session objects must not include preexisting keys",
  );
  console.log(
    `[S06] Objetos de prueba en R2 pendientes de limpieza: ${sessionObjects.length} (${sessionBytes} bytes)`,
  );

  let cleanupConfirmed = true;
  let deletedObjects = 0;
  if (sessionObjects.length > 0) {
    const confirmation = await askCleanupConfirmation();
    cleanupConfirmed = confirmation === "ELIMINAR";
    if (!cleanupConfirmed) {
      console.log("[S06] Limpieza cancelada. Inventario pendiente:");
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
    cleanupFinished = true;
    ok(
      finalSessionObjects.length === 0,
      "all session objects removed from R2 after confirmed cleanup",
    );
  }

  console.log(
    `[S06] Limpieza: confirmada=${cleanupConfirmed}, eliminados=${deletedObjects}, restantes_sesion=${finalSessionObjects.length}, bucket_final_objetos=${finalObjects.length}, preexistentes_intactos=${preexistingPreserved}`,
  );
  console.log(
    `[S06] Integración completada correctamente (assertions=${checks}, archivos_creados=${createdFileIds.size}, usuarios=${[superUser.id, managerUser.id, readerUser.id].length})`,
  );
}

try {
  await main();
} catch (error) {
  const cause =
    error instanceof Error && "cause" in error
      ? (error as Error & { cause?: unknown }).cause
      : undefined;
  console.error(
    `[S06] ERROR: ${error instanceof Error ? error.message : "Error desconocido"}`,
  );
  if (cause) {
    console.error(
      `[S06] CAUSA: ${cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause)}`,
    );
  }
  process.exitCode = 1;
} finally {
  await app.close().catch(() => undefined);
  if (process.exitCode === 1 && !cleanupFinished && testProjectPrefixes.length > 0) {
    try {
      const objects = await listAllBucketObjects();
      let autoDeleted = 0;
      for (const object of objects) {
        const isSessionObject = testProjectPrefixes.some((prefix) =>
          object.key.startsWith(prefix),
        );
        if (!isSessionObject || testInitialKeys.has(object.key)) {
          continue;
        }
        await provider.delete(object.key);
        autoDeleted += 1;
      }
      const failedProjects = await prisma.project.findMany({
        where: { storagePrefix: { in: testProjectPrefixes } },
        select: { id: true },
      });
      if (failedProjects.length > 0) {
        await prisma.storedFile
          .updateMany({
            where: {
              projectId: { in: failedProjects.map((project) => project.id) },
              status: { in: ["READY", "DELETING", "PENDING"] },
            },
            data: { status: "DELETED", deletedAt: new Date() },
          })
          .catch(() => undefined);
      }
      console.error(
        `[S06] Limpieza automática tras error: eliminados=${autoDeleted}`,
      );
    } catch (cleanupError) {
      console.error(
        `[S06] No se pudo completar la limpieza automática: ${cleanupError instanceof Error ? cleanupError.message : "error desconocido"}`,
      );
    }
  }
  provider.destroy?.();
  await prisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
}
