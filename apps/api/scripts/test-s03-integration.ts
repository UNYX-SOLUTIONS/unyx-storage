import { randomBytes, randomUUID } from "node:crypto";
import type { AppConfig } from "../src/config/env.js";
import { loadConfig } from "../src/config/env.js";
import { createPrismaClient } from "../src/config/prisma.js";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/modules/auth/password.js";

type Json = any;

interface HttpResult {
  status: number;
  body: Json;
  headers: Headers;
}

interface RequestOptions {
  token?: string;
  apiKey?: string;
  body?: unknown;
  baseUrl?: string;
}

const config = loadConfig();
if (config.nodeEnv === "production") {
  throw new Error("S03 integration tests must not run with NODE_ENV=production.");
}

const prisma = createPrismaClient(config);
const runId = randomUUID().slice(0, 8);
const superEmail = `super.${runId}@example.test`;
const superPassword = `S03-Super-${randomBytes(12).toString("hex")}`;
const userPassword = `S03-User-${randomBytes(12).toString("hex")}`;

let checks = 0;

function ok(condition: unknown, message: string): asserts condition {
  checks += 1;
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function failMessage(result: HttpResult): string {
  const error = result.body?.error;
  return `status=${result.status} code=${error?.code ?? "n/a"} message=${error?.message ?? "n/a"}`;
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

async function request(
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["X-API-Key"] = options.apiKey;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${options.baseUrl ?? mainBaseUrl}${path}`, {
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

function highRateLimits(base: AppConfig): AppConfig {
  return {
    ...base,
    apiHost: "127.0.0.1",
    apiPort: 0,
    logLevel: "silent",
    rateLimit: { max: 100_000, windowMs: 60_000 },
    apiRateLimit: { max: 100_000, windowMs: 60_000 },
    loginRateLimit: { max: 100_000, windowMs: 60_000 },
    refreshRateLimit: { max: 100_000, windowMs: 60_000 },
    adminRateLimit: { max: 100_000, windowMs: 60_000 },
  };
}

async function listen(app: Awaited<ReturnType<typeof buildApp>>): Promise<string> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine test server address.");
  }
  return `http://127.0.0.1:${address.port}`;
}

const mainConfig = highRateLimits(config);
const mainApp = await buildApp({
  config: mainConfig,
  enableTestRoutes: true,
});
const mainBaseUrl = await listen(mainApp);

const limitedConfig: AppConfig = {
  ...mainConfig,
  loginRateLimit: { max: 3, windowMs: 60_000 },
  adminRateLimit: { max: 2, windowMs: 60_000 },
  apiRateLimit: { max: 2, windowMs: 60_000 },
};
const limitedApp = await buildApp({
  config: limitedConfig,
  enableTestRoutes: true,
});
const limitedBase = await listen(limitedApp);

const shortLivedConfig: AppConfig = {
  ...mainConfig,
  auth: {
    ...mainConfig.auth,
    accessTokenTtlSeconds: 1,
    refreshTokenTtlSeconds: 1,
  },
};
const shortLivedApp = await buildApp({ config: shortLivedConfig });
const shortLivedBase = await listen(shortLivedApp);

interface Session {
  access: string;
  refresh: string;
  userId: string;
}

function readSession(body: Json, label: string): Session {
  const data = body?.data;
  ok(body?.success === true, `${label}: expected success envelope`);
  ok(
    typeof data?.access_token === "string" &&
      typeof data?.refresh_token === "string" &&
      typeof data?.user?.id === "string",
    `${label}: expected tokens and user`,
  );
  return {
    access: data.access_token,
    refresh: data.refresh_token,
    userId: data.user.id,
  };
}

async function login(
  email: string,
  password: string,
  baseUrl?: string,
): Promise<Session> {
  const result = await request("POST", "/api/v1/auth/login", {
    body: { email, password },
    baseUrl,
  });
  expectStatus(result, 200, `login ${email}`);
  ok(
    result.body?.data?.user?.passwordHash === undefined &&
      result.body?.data?.user?.password_hash === undefined,
    "login response must not include passwordHash",
  );
  return readSession(result.body, `login ${email}`);
}

async function run(): Promise<void> {
  console.log(`[S03] Inicio de pruebas de integración (run=${runId})`);

  // Crear SUPER_ADMIN ficticio para la prueba (la creación real se hace con admin:bootstrap)
  const superUser = await prisma.user.create({
    data: {
      email: superEmail,
      name: "S03 Super Admin",
      passwordHash: await hashPassword(superPassword),
      role: "SUPER_ADMIN",
      status: "ACTIVE",
    },
  });

  // 1. Login administrativo, errores y JWT
  const superSession = await login(superEmail, superPassword);
  ok(superSession.userId === superUser.id, "super admin login must return same user");
  expectError(
    await request("POST", "/api/v1/auth/login", {
      body: { email: superEmail, password: "wrong-password" },
    }),
    401,
    "INVALID_CREDENTIALS",
    "login wrong password",
  );
  expectError(
    await request("POST", "/api/v1/auth/login", {
      body: { email: `unknown.${runId}@example.test`, password: "wrong-password" },
    }),
    401,
    "INVALID_CREDENTIALS",
    "login unknown email",
  );

  const me = await request("GET", "/api/v1/auth/me", { token: superSession.access });
  expectStatus(me, 200, "auth/me");
  ok(me.body?.data?.user?.email === superEmail, "auth/me returns current user");
  expectError(
    await request("GET", "/api/v1/auth/me"),
    401,
    "AUTH_REQUIRED",
    "auth/me without token",
  );
  expectError(
    await request("GET", "/api/v1/auth/me", {
      token: `${superSession.access}tampered`,
    }),
    401,
    "INVALID_TOKEN",
    "auth/me tampered JWT",
  );

  // Token expirado con servidor de TTL corto
  const shortSession = await login(superEmail, superPassword, shortLivedBase);
  await new Promise((resolve) => setTimeout(resolve, 1250));
  expectError(
    await request("GET", "/api/v1/auth/me", {
      token: shortSession.access,
      baseUrl: shortLivedBase,
    }),
    401,
    "TOKEN_EXPIRED",
    "expired access token",
  );
  expectError(
    await request("POST", "/api/v1/auth/refresh", {
      body: { refresh_token: shortSession.refresh },
      baseUrl: shortLivedBase,
    }),
    401,
    "INVALID_REFRESH_TOKEN",
    "expired refresh token",
  );

  // 2. Usuarios y roles
  const adminEmail = `admin.${runId}@example.test`;
  const ownerEmail = `owner.${runId}@example.test`;
  const readerEmail = `reader.${runId}@example.test`;
  const disabledEmail = `disabled.${runId}@example.test`;

  const createAdmin = await request("POST", "/api/v1/users", {
    token: superSession.access,
    body: {
      email: adminEmail,
      name: "S03 Admin",
      password: userPassword,
      role: "ADMIN",
    },
  });
  expectStatus(createAdmin, 201, "super creates ADMIN user");
  const adminUser = createAdmin.body.data.user;
  ok(adminUser.passwordHash === undefined, "user response hides passwordHash");
  ok(adminUser.role === "ADMIN", "created ADMIN role");

  const adminSession = await login(adminEmail, userPassword);
  expectError(
    await request("POST", "/api/v1/users", {
      token: adminSession.access,
      body: {
        email: `forbidden-super.${runId}@example.test`,
        name: "Forbidden Super",
        password: userPassword,
        role: "SUPER_ADMIN",
      },
    }),
    403,
    "FORBIDDEN",
    "ADMIN cannot create SUPER_ADMIN",
  );

  const createOwner = await request("POST", "/api/v1/users", {
    token: adminSession.access,
    body: {
      email: ownerEmail,
      name: "S03 Project Owner",
      password: userPassword,
      role: "VIEWER",
    },
  });
  expectStatus(createOwner, 201, "ADMIN creates VIEWER user");
  const ownerUser = createOwner.body.data.user;
  const ownerSession = await login(ownerEmail, userPassword);

  expectError(
    await request("POST", "/api/v1/users", {
      token: ownerSession.access,
      body: {
        email: `viewer-denied.${runId}@example.test`,
        name: "Viewer Denied",
        password: userPassword,
      },
    }),
    403,
    "FORBIDDEN",
    "VIEWER cannot create users",
  );
  expectError(
    await request("GET", "/api/v1/users", { token: ownerSession.access }),
    403,
    "FORBIDDEN",
    "VIEWER cannot list users",
  );

  const createReader = await request("POST", "/api/v1/users", {
    token: superSession.access,
    body: {
      email: readerEmail,
      name: "S03 Project Reader",
      password: userPassword,
      role: "VIEWER",
    },
  });
  expectStatus(createReader, 201, "create READER user");
  const readerUser = createReader.body.data.user;
  const readerSession = await login(readerEmail, userPassword);

  const disabledCreate = await request("POST", "/api/v1/users", {
    token: superSession.access,
    body: {
      email: disabledEmail,
      name: "S03 Disabled User",
      password: userPassword,
      role: "VIEWER",
    },
  });
  expectStatus(disabledCreate, 201, "create user to disable");
  const disabledUser = disabledCreate.body.data.user;
  const disabledSession = await login(disabledEmail, userPassword);

  // Validación de entrada y paginación de usuarios
  expectError(
    await request("POST", "/api/v1/users", {
      token: superSession.access,
      body: {
        email: "not-an-email",
        name: "Bad User",
        password: "short",
        extra_field: true,
      },
    }),
    400,
    "VALIDATION_ERROR",
    "invalid user payload",
  );
  const usersPage = await request(
    "GET",
    "/api/v1/users?page=1&limit=2&role=VIEWER",
    { token: superSession.access },
  );
  expectStatus(usersPage, 200, "list users paginated");
  ok(usersPage.body.data.items.length <= 2, "users pagination limit respected");
  ok(
    usersPage.body.data.pagination.page === 1 &&
      usersPage.body.data.pagination.limit === 2,
    "users pagination metadata",
  );
  ok(
    usersPage.body.data.items.every(
      (user: Json) => user.passwordHash === undefined,
    ),
    "users list hides passwordHash",
  );
  expectError(
    await request("GET", "/api/v1/users?limit=101", {
      token: superSession.access,
    }),
    400,
    "VALIDATION_ERROR",
    "invalid users pagination limit",
  );

  // Deshabilitar usuario y verificar revocación
  const disableResult = await request(
    "PATCH",
    `/api/v1/users/${disabledUser.id}`,
    {
      token: superSession.access,
      body: { status: "DISABLED" },
    },
  );
  expectStatus(disableResult, 200, "disable user");
  ok(disableResult.body.data.user.status === "DISABLED", "user disabled");
  expectError(
    await request("POST", "/api/v1/auth/login", {
      body: { email: disabledEmail, password: userPassword },
    }),
    401,
    "INVALID_CREDENTIALS",
    "disabled user login rejected",
  );
  expectError(
    await request("GET", "/api/v1/auth/me", { token: disabledSession.access }),
    401,
    "ACCOUNT_UNAVAILABLE",
    "disabled user access token rejected",
  );
  expectError(
    await request("POST", "/api/v1/auth/refresh", {
      body: { refresh_token: disabledSession.refresh },
    }),
    401,
    "INVALID_REFRESH_TOKEN",
    "disabled user refresh rejected",
  );

  // 3. Proyectos y aislamiento
  const projectASlug = `project-a-${runId}`;
  const projectBSlug = `project-b-${runId}`;
  expectError(
    await request("POST", "/api/v1/projects", {
      token: superSession.access,
      body: {
        name: "Invalid Prefix Project",
        slug: `invalid-prefix-${runId}`,
        storage_prefix: "projects/attacker/",
      },
    }),
    400,
    "VALIDATION_ERROR",
    "client cannot set storage_prefix",
  );

  const createProjectA = await request("POST", "/api/v1/projects", {
    token: superSession.access,
    body: {
      name: "S03 Project A",
      slug: projectASlug,
      description: "Project A",
      storage_quota_bytes: "5368709120",
      max_file_size_bytes: "52428800",
      allowed_mime_types: ["image/png", "application/pdf"],
      default_visibility: "PRIVATE",
    },
  });
  expectStatus(createProjectA, 201, "create Project A");
  const projectA = createProjectA.body.data.project;
  ok(
    projectA.storage_prefix === `projects/${projectA.id}/`,
    "storage_prefix derived from project UUID",
  );
  ok(
    projectA.storage_quota_bytes === "5368709120" &&
      projectA.max_file_size_bytes === "52428800",
    "BigInt sizes serialized as strings",
  );
  ok(projectA.status === "ACTIVE", "Project A ACTIVE");

  const createProjectB = await request("POST", "/api/v1/projects", {
    token: adminSession.access,
    body: {
      name: "S03 Project B",
      slug: projectBSlug,
      storage_quota_bytes: null,
      max_file_size_bytes: "10485760",
    },
  });
  expectStatus(createProjectB, 201, "ADMIN creates Project B");
  const projectB = createProjectB.body.data.project;
  ok(projectB.storage_prefix === `projects/${projectB.id}/`, "Project B prefix");

  // ADMIN no asignado no puede ver Project A (aislamiento horizontal)
  expectError(
    await request("GET", `/api/v1/projects/${projectA.id}`, {
      token: adminSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "non-member ADMIN cannot access Project A",
  );
  expectError(
    await request("PATCH", `/api/v1/projects/${projectA.id}`, {
      token: adminSession.access,
      body: { name: "Hacked" },
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "non-member ADMIN cannot modify Project A",
  );
  expectError(
    await request("POST", "/api/v1/projects", {
      token: ownerSession.access,
      body: { name: "Viewer Project", slug: `viewer-project-${runId}` },
    }),
    403,
    "FORBIDDEN",
    "VIEWER cannot create projects",
  );

  const listProjectsAdmin = await request("GET", "/api/v1/projects", {
    token: adminSession.access,
  });
  expectStatus(listProjectsAdmin, 200, "ADMIN lists projects");
  ok(
    listProjectsAdmin.body.data.items.every(
      (project: Json) => project.id === projectB.id,
    ),
    "ADMIN only lists assigned projects",
  );
  const listProjectsSuper = await request(
    "GET",
    `/api/v1/projects?search=${projectASlug}`,
    { token: superSession.access },
  );
  expectStatus(listProjectsSuper, 200, "SUPER_ADMIN lists projects with search");
  ok(
    listProjectsSuper.body.data.items.some(
      (project: Json) => project.id === projectA.id,
    ),
    "SUPER_ADMIN sees Project A",
  );

  // 4. Miembros y permisos
  const addOwner = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/members`,
    {
      token: superSession.access,
      body: { user_id: ownerUser.id, role: "OWNER" },
    },
  );
  expectStatus(addOwner, 201, "add ownerUser as OWNER of Project A");
  expectError(
    await request("POST", `/api/v1/projects/${projectA.id}/members`, {
      token: superSession.access,
      body: { user_id: ownerUser.id, role: "READER" },
    }),
    409,
    "MEMBER_ALREADY_EXISTS",
    "duplicate member rejected",
  );
  const addReader = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/members`,
    {
      token: adminSession.access,
      body: { user_id: readerUser.id, role: "READER" },
    },
  );
  expectStatus(addReader, 201, "add readerUser as READER of Project B");

  // ownerUser (OWNER A) no puede acceder a B (aislamiento horizontal)
  expectError(
    await request("GET", `/api/v1/projects/${projectB.id}`, {
      token: ownerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "OWNER of A cannot access Project B",
  );
  expectError(
    await request("GET", `/api/v1/projects/${projectB.id}/members`, {
      token: ownerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "OWNER of A cannot list members of B",
  );
  // readerUser (READER B) no puede ver A ni administrar B
  expectError(
    await request("GET", `/api/v1/projects/${projectA.id}`, {
      token: readerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "READER of B cannot access Project A",
  );
  expectError(
    await request("PATCH", `/api/v1/projects/${projectB.id}`, {
      token: readerSession.access,
      body: { description: "Nope" },
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "READER cannot modify Project B",
  );
  expectError(
    await request("POST", `/api/v1/projects/${projectB.id}/members`, {
      token: readerSession.access,
      body: { user_id: ownerUser.id, role: "READER" },
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "READER cannot add members",
  );

  // OWNER A puede actualizar su proyecto; campos no permitidos rechazados
  const patchA = await request("PATCH", `/api/v1/projects/${projectA.id}`, {
    token: ownerSession.access,
    body: { description: "Updated A", storage_quota_bytes: "6442450944" },
  });
  expectStatus(patchA, 200, "OWNER updates Project A");
  ok(
    patchA.body.data.project.storage_quota_bytes === "6442450944",
    "updated quota serialized as string",
  );
  expectError(
    await request("PATCH", `/api/v1/projects/${projectA.id}`, {
      token: ownerSession.access,
      body: { storage_prefix: "projects/other/" },
    }),
    400,
    "VALIDATION_ERROR",
    "storage_prefix cannot be updated",
  );

  // ADMIN de B asigna MANAGER y luego lo degrada a READER (prueba de roles)
  const addManager = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/members`,
    {
      token: adminSession.access,
      body: { user_id: ownerUser.id, role: "MANAGER" },
    },
  );
  expectStatus(addManager, 201, "add ownerUser as MANAGER of Project B");
  const managerCanReadB = await request(
    "GET",
    `/api/v1/projects/${projectB.id}`,
    { token: ownerSession.access },
  );
  expectStatus(managerCanReadB, 200, "MANAGER reads Project B");
  expectError(
    await request("PATCH", `/api/v1/projects/${projectB.id}`, {
      token: ownerSession.access,
      body: { name: "Manager Hacked" },
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "MANAGER cannot modify project",
  );
  const demoteManager = await request(
    "PATCH",
    `/api/v1/projects/${projectB.id}/members/${ownerUser.id}`,
    {
      token: adminSession.access,
      body: { role: "READER" },
    },
  );
  expectStatus(demoteManager, 200, "OWNER B demotes MANAGER to READER");
  ok(demoteManager.body.data.member.role === "READER", "role updated to READER");

  const membersB = await request(
    "GET",
    `/api/v1/projects/${projectB.id}/members?page=1&limit=1`,
    { token: readerSession.access },
  );
  expectStatus(membersB, 200, "READER lists members of B");
  ok(
    membersB.body.data.items.length === 1 &&
      membersB.body.data.pagination.limit === 1,
    "members pagination",
  );
  expectError(
    await request(
      "DELETE",
      `/api/v1/projects/${projectB.id}/members/${ownerUser.id}`,
      { token: readerSession.access },
    ),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "READER cannot remove members",
  );
  const removeMember = await request(
    "DELETE",
    `/api/v1/projects/${projectB.id}/members/${ownerUser.id}`,
    { token: adminSession.access },
  );
  expectStatus(removeMember, 200, "OWNER B removes demoted member");
  expectError(
    await request("GET", `/api/v1/projects/${projectB.id}`, {
      token: ownerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "removed member loses access",
  );

  // 5. API Keys
  expectError(
    await request("POST", `/api/v1/projects/${projectB.id}/api-keys`, {
      token: readerSession.access,
      body: { name: "reader-denied" },
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "READER cannot create API keys",
  );

  const createKeyA = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys`,
    {
      token: ownerSession.access,
      body: { name: "default-key" },
    },
  );
  expectStatus(createKeyA, 201, "OWNER A creates default API key");
  const keyA = createKeyA.body.data.api_key;
  const keyASecret: string = createKeyA.body.data.secret;
  ok(keyASecret.startsWith("unyx_dev_"), "API key has expected format");
  ok(keyA.key_prefix === keyASecret.slice(0, keyASecret.lastIndexOf("_")), "prefix matches");
  ok(keyA.key_hash === undefined, "API key response hides hash");
  ok(
    JSON.stringify(keyA.scopes) ===
      JSON.stringify(["files:read", "files:list", "files:metadata"]),
    "default scopes are least privilege without files:delete",
  );

  const createKeyAAll = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys`,
    {
      token: ownerSession.access,
      body: {
        name: "all-scopes-key",
        scopes: [
          "files:upload",
          "files:read",
          "files:list",
          "files:delete",
          "files:metadata",
          "files:signed-url",
          "storage:stats",
        ],
      },
    },
  );
  expectStatus(createKeyAAll, 201, "OWNER A creates all-scopes API key");
  const keyAAll = createKeyAAll.body.data.api_key;
  const keyAAllSecret: string = createKeyAAll.body.data.secret;

  const createKeyB = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/api-keys`,
    {
      token: adminSession.access,
      body: { name: "read-only-b", scopes: ["files:read"] },
    },
  );
  expectStatus(createKeyB, 201, "OWNER B creates API key");
  const keyBSecret: string = createKeyB.body.data.secret;

  expectError(
    await request("POST", `/api/v1/projects/${projectA.id}/api-keys`, {
      token: ownerSession.access,
      body: { name: "invalid-scope", scopes: ["files:admin"] },
    }),
    400,
    "VALIDATION_ERROR",
    "invalid scope rejected",
  );
  expectError(
    await request("POST", `/api/v1/projects/${projectA.id}/api-keys`, {
      token: ownerSession.access,
      body: { name: "empty-scopes", scopes: [] },
    }),
    400,
    "VALIDATION_ERROR",
    "empty scopes rejected",
  );
  expectError(
    await request("POST", `/api/v1/projects/${projectA.id}/api-keys`, {
      token: ownerSession.access,
      body: {
        name: "past-expiry",
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      },
    }),
    400,
    "INVALID_EXPIRATION",
    "past expiration rejected",
  );

  // Autenticación por API Key y scopes mediante rutas internas de prueba
  const whoA = await request(
    "GET",
    "/api/v1/test/storage/whoami?project_id=" + projectB.id,
    { apiKey: keyASecret },
  );
  expectStatus(whoA, 200, "API key A whoami");
  ok(
    whoA.body.data.security_context.actorType === "API_KEY" &&
      whoA.body.data.security_context.projectId === projectA.id,
    "API key context scoped to its own project (query param ignored)",
  );
  ok(
    whoA.body.data.security_context.scopes.includes("files:read") &&
      !whoA.body.data.security_context.scopes.includes("files:delete"),
    "API key context carries its scopes",
  );

  const whoB = await request("GET", "/api/v1/test/storage/whoami", {
    apiKey: keyBSecret,
  });
  expectStatus(whoB, 200, "API key B whoami");
  ok(
    whoB.body.data.security_context.projectId === projectB.id,
    "API key B restricted to Project B",
  );

  // Scopes
  const allowedRead = await request("GET", "/api/v1/test/storage/read", {
    apiKey: keyASecret,
  });
  expectStatus(allowedRead, 200, "files:read allowed");
  const allowedList = await request("GET", "/api/v1/test/storage/list", {
    apiKey: keyASecret,
  });
  expectStatus(allowedList, 200, "files:list allowed");
  const allowedMetadata = await request("GET", "/api/v1/test/storage/metadata", {
    apiKey: keyASecret,
  });
  expectStatus(allowedMetadata, 200, "files:metadata allowed");
  for (const [path, scope] of [
    ["upload", "files:upload"],
    ["delete", "files:delete"],
    ["signed-url", "files:signed-url"],
    ["stats", "storage:stats"],
  ] as const) {
    expectError(
      await request("GET", `/api/v1/test/storage/${path}`, {
        apiKey: keyASecret,
      }),
      403,
      "INSUFFICIENT_SCOPE",
      `default key denied ${scope}`,
    );
  }
  for (const path of [
    "upload",
    "read",
    "list",
    "delete",
    "metadata",
    "signed-url",
    "stats",
  ]) {
    const result = await request("GET", `/api/v1/test/storage/${path}`, {
      apiKey: keyAAllSecret,
    });
    expectStatus(result, 200, `all-scopes key allowed ${path}`);
  }
  expectError(
    await request("GET", "/api/v1/test/storage/list", { apiKey: keyBSecret }),
    403,
    "INSUFFICIENT_SCOPE",
    "read-only key denied files:list",
  );
  // API key no sirve para endpoints administrativos ni query params
  expectError(
    await request("GET", "/api/v1/projects", { apiKey: keyASecret }),
    401,
    "AUTH_REQUIRED",
    "API key cannot access admin endpoint",
  );
  expectError(
    await request(
      "GET",
      `/api/v1/test/storage/whoami?api_key=${encodeURIComponent(keyASecret)}`,
    ),
    401,
    "API_KEY_REQUIRED",
    "API key rejected in query parameter",
  );

  // Listado, metadatos y aislamiento de API Keys
  const listKeysA = await request(
    "GET",
    `/api/v1/projects/${projectA.id}/api-keys?page=1&limit=1`,
    { token: ownerSession.access },
  );
  expectStatus(listKeysA, 200, "list API keys A");
  ok(
    listKeysA.body.data.items.length === 1 &&
      !JSON.stringify(listKeysA.body).includes(keyASecret) &&
      !JSON.stringify(listKeysA.body).includes("key_hash"),
    "API key list excludes secret and hash",
  );
  expectError(
    await request("GET", `/api/v1/projects/${projectA.id}/api-keys`, {
      token: readerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "non-member cannot list Project A keys",
  );
  expectError(
    await request("GET", `/api/v1/projects/${projectA.id}/api-keys`, {
      token: adminSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "ADMIN non-member cannot list Project A keys",
  );
  const crossKey = await request(
    "GET",
    `/api/v1/projects/${projectB.id}/api-keys/${keyA.id}`,
    { token: adminSession.access },
  );
  expectError(
    crossKey,
    404,
    "API_KEY_NOT_FOUND",
    "Project B cannot read Project A API key",
  );

  // Revocación
  const createTempKey = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys`,
    { token: ownerSession.access, body: { name: "revoke-me", scopes: ["files:read"] } },
  );
  expectStatus(createTempKey, 201, "create temp key");
  const tempKey = createTempKey.body.data.api_key;
  const tempSecret: string = createTempKey.body.data.secret;
  expectStatus(
    await request("GET", "/api/v1/test/storage/read", { apiKey: tempSecret }),
    200,
    "temp key works before revoke",
  );
  const revokeKey = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys/${tempKey.id}/revoke`,
    { token: ownerSession.access },
  );
  expectStatus(revokeKey, 200, "revoke temp key");
  ok(
    revokeKey.body.data.api_key.status === "REVOKED" &&
      revokeKey.body.data.api_key.revoked_at !== null,
    "revoked key retains audit metadata",
  );
  expectError(
    await request("GET", "/api/v1/test/storage/read", { apiKey: tempSecret }),
    401,
    "API_KEY_REVOKED",
    "revoked key rejected",
  );
  const revokeAgain = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys/${tempKey.id}/revoke`,
    { token: ownerSession.access },
  );
  expectStatus(revokeAgain, 200, "revoke idempotent");
  const getTemp = await request(
    "GET",
    `/api/v1/projects/${projectA.id}/api-keys/${tempKey.id}`,
    { token: ownerSession.access },
  );
  expectStatus(getTemp, 200, "revoked key remains queryable");
  ok(getTemp.body.data.api_key.status === "REVOKED", "revoked key not physically deleted");

  // Expiración
  const expKey = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys`,
    {
      token: ownerSession.access,
      body: {
        name: "expiring-key",
        scopes: ["files:read"],
        expires_at: new Date(Date.now() + 2000).toISOString(),
      },
    },
  );
  expectStatus(expKey, 201, "create expiring key");
  const expSecret: string = expKey.body.data.secret;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expectError(
    await request("GET", "/api/v1/test/storage/read", { apiKey: expSecret }),
    401,
    "API_KEY_EXPIRED",
    "expired API key rejected",
  );

  // Rotación controlada
  const rotate1 = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys/${keyA.id}/rotate`,
    { token: ownerSession.access, body: {} },
  );
  expectStatus(rotate1, 200, "rotate key A");
  const rotatedKey = rotate1.body.data.api_key;
  const rotatedSecret: string = rotate1.body.data.secret;
  ok(rotatedKey.rotated_from_id === keyA.id, "rotation records rotated_from_id");
  ok(
    rotate1.body.data.previous_api_key.status === "ACTIVE",
    "old key remains active by default",
  );
  expectStatus(
    await request("GET", "/api/v1/test/storage/whoami", { apiKey: keyASecret }),
    200,
    "old key still works during transition",
  );
  expectStatus(
    await request("GET", "/api/v1/test/storage/whoami", { apiKey: rotatedSecret }),
    200,
    "new rotated key works",
  );
  const rotate2 = await request(
    "POST",
    `/api/v1/projects/${projectA.id}/api-keys/${rotatedKey.id}/rotate`,
    { token: ownerSession.access, body: { revoke_old: true } },
  );
  expectStatus(rotate2, 200, "rotate with revoke_old=true");
  const rotatedSecret2: string = rotate2.body.data.secret;
  ok(
    rotate2.body.data.previous_api_key.status === "REVOKED",
    "revoke_old revokes previous key",
  );
  expectError(
    await request("GET", "/api/v1/test/storage/whoami", {
      apiKey: rotatedSecret,
    }),
    401,
    "API_KEY_REVOKED",
    "previous rotated key revoked",
  );
  expectStatus(
    await request("GET", "/api/v1/test/storage/whoami", {
      apiKey: rotatedSecret2,
    }),
    200,
    "final rotated key works",
  );
  expectError(
    await request(
      "POST",
      `/api/v1/projects/${projectA.id}/api-keys/${tempKey.id}/rotate`,
      { token: ownerSession.access, body: {} },
    ),
    409,
    "API_KEY_REVOKED",
    "revoked key cannot be rotated",
  );

  const keyAAllMeta = await request(
    "GET",
    `/api/v1/projects/${projectA.id}/api-keys/${keyAAll.id}`,
    { token: ownerSession.access },
  );
  expectStatus(keyAAllMeta, 200, "API key metadata after use");
  ok(
    keyAAllMeta.body.data.api_key.last_used_at !== null,
    "last_used_at updated on use",
  );

  // 6. Suspensión, reactivación y archivo
  const suspendB = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/suspend`,
    { token: adminSession.access },
  );
  expectStatus(suspendB, 200, "suspend Project B");
  ok(suspendB.body.data.project.status === "SUSPENDED", "Project B SUSPENDED");
  expectError(
    await request("GET", "/api/v1/test/storage/whoami", { apiKey: keyBSecret }),
    403,
    "PROJECT_SUSPENDED",
    "API key rejected when project suspended",
  );
  expectError(
    await request("PATCH", `/api/v1/projects/${projectB.id}`, {
      token: adminSession.access,
      body: { description: "blocked" },
    }),
    403,
    "PROJECT_SUSPENDED",
    "suspended project cannot be modified",
  );
  expectError(
    await request("POST", `/api/v1/projects/${projectB.id}/api-keys`, {
      token: adminSession.access,
      body: { name: "blocked-key" },
    }),
    403,
    "PROJECT_SUSPENDED",
    "suspended project cannot create API keys",
  );
  const reactivateB = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/reactivate`,
    { token: adminSession.access },
  );
  expectStatus(reactivateB, 200, "reactivate Project B");
  ok(reactivateB.body.data.project.status === "ACTIVE", "Project B ACTIVE again");
  expectStatus(
    await request("GET", "/api/v1/test/storage/whoami", { apiKey: keyBSecret }),
    200,
    "API key works after reactivation",
  );

  // 7. Refresh rotation, logout y cambio de contraseña
  const refresh1 = await request("POST", "/api/v1/auth/refresh", {
    body: { refresh_token: ownerSession.refresh },
  });
  expectStatus(refresh1, 200, "refresh owner session");
  const ownerSession2 = readSession(refresh1.body, "owner refresh");
  ok(
    ownerSession2.refresh !== ownerSession.refresh,
    "refresh token rotated (new value)",
  );
  expectError(
    await request("POST", "/api/v1/auth/refresh", {
      body: { refresh_token: ownerSession.refresh },
    }),
    401,
    "INVALID_REFRESH_TOKEN",
    "reused refresh token rejected",
  );
  const logout = await request("POST", "/api/v1/auth/logout", {
    body: { refresh_token: ownerSession2.refresh },
  });
  expectStatus(logout, 200, "logout");
  expectError(
    await request("POST", "/api/v1/auth/refresh", {
      body: { refresh_token: ownerSession2.refresh },
    }),
    401,
    "INVALID_REFRESH_TOKEN",
    "refresh after logout rejected",
  );

  const newOwnerPassword = `S03-Owner-New-${randomBytes(12).toString("hex")}`;
  expectError(
    await request("POST", "/api/v1/auth/change-password", {
      token: ownerSession2.access,
      body: {
        current_password: "wrong-current-password",
        new_password: newOwnerPassword,
      },
    }),
    400,
    "INVALID_CURRENT_PASSWORD",
    "change password with wrong current password",
  );
  const changePassword = await request("POST", "/api/v1/auth/change-password", {
    token: ownerSession2.access,
    body: { current_password: userPassword, new_password: newOwnerPassword },
  });
  expectStatus(changePassword, 200, "change owner password");
  expectError(
    await request("GET", "/api/v1/auth/me", { token: ownerSession2.access }),
    401,
    "TOKEN_REVOKED",
    "old access token invalid after password change",
  );
  expectError(
    await request("POST", "/api/v1/auth/login", {
      body: { email: ownerEmail, password: userPassword },
    }),
    401,
    "INVALID_CREDENTIALS",
    "old password rejected",
  );
  const newOwnerSession = await login(ownerEmail, newOwnerPassword);

  // 8. Rate limiting (servidor con límites bajos)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await request("POST", "/api/v1/auth/login", {
      baseUrl: limitedBase,
      body: { email: `ratelimit.${runId}@example.test`, password: "wrong-password" },
    });
    expectStatus(result, 401, `login rate limit attempt ${attempt}`);
  }
  const limitedLogin = await request("POST", "/api/v1/auth/login", {
    baseUrl: limitedBase,
    body: { email: `ratelimit.${runId}@example.test`, password: "wrong-password" },
  });
  expectError(limitedLogin, 429, "RATE_LIMITED", "login rate limit exceeded");

  for (let index = 0; index < 2; index += 1) {
    expectStatus(
      await request("GET", "/api/v1/test/storage/whoami", {
        baseUrl: limitedBase,
        apiKey: keyAAllSecret,
      }),
      200,
      `API key rate limit attempt ${index + 1}`,
    );
  }
  expectError(
    await request("GET", "/api/v1/test/storage/whoami", {
      baseUrl: limitedBase,
      apiKey: keyAAllSecret,
    }),
    429,
    "RATE_LIMITED",
    "API key rate limit exceeded",
  );

  expectStatus(
    await request("GET", "/api/v1/users", {
      baseUrl: limitedBase,
      token: superSession.access,
    }),
    200,
    "admin rate limit attempt 1",
  );
  expectStatus(
    await request("GET", "/api/v1/users", {
      baseUrl: limitedBase,
      token: superSession.access,
    }),
    200,
    "admin rate limit attempt 2",
  );
  expectError(
    await request("GET", "/api/v1/users", {
      baseUrl: limitedBase,
      token: superSession.access,
    }),
    429,
    "RATE_LIMITED",
    "admin rate limit exceeded",
  );

  // 9. Auditoría y filtros
  const allAuditItems: Json[] = [];
  let auditPage = 1;
  let auditTotalPages = 1;
  do {
    const auditPageResult = await request(
      "GET",
      `/api/v1/audit-logs?page=${auditPage}&limit=100`,
      { token: superSession.access },
    );
    expectStatus(auditPageResult, 200, `SUPER_ADMIN audit page ${auditPage}`);
    allAuditItems.push(...auditPageResult.body.data.items);
    auditTotalPages = auditPageResult.body.data.pagination.total_pages;
    auditPage += 1;
  } while (auditPage <= auditTotalPages && auditPage <= 10);

  const actions = new Set(allAuditItems.map((item: Json) => item.action));
  for (const expectedAction of [
    "AUTH_LOGIN_SUCCESS",
    "AUTH_LOGIN_FAILED",
    "AUTH_LOGOUT",
    "PASSWORD_CHANGED",
    "USER_CREATED",
    "USER_UPDATED",
    "PROJECT_CREATED",
    "PROJECT_UPDATED",
    "PROJECT_SUSPENDED",
    "PROJECT_REACTIVATED",
    "PROJECT_MEMBER_ADDED",
    "PROJECT_MEMBER_ROLE_CHANGED",
    "PROJECT_MEMBER_REMOVED",
    "PROJECT_ACCESS_DENIED",
    "API_KEY_CREATED",
    "API_KEY_ROTATED",
    "API_KEY_REVOKED",
    "API_KEY_AUTH_FAILED",
    "API_KEY_SCOPE_DENIED",
  ]) {
    ok(actions.has(expectedAction), `audit contains action ${expectedAction}`);
  }
  expectError(
    await request("GET", "/api/v1/audit-logs", { token: adminSession.access }),
    403,
    "FORBIDDEN",
    "ADMIN cannot read global audit logs",
  );

  const failedLogins = await request(
    "GET",
    `/api/v1/audit-logs?outcome=FAILURE&action=AUTH_LOGIN_FAILED&limit=5`,
    { token: superSession.access },
  );
  expectStatus(failedLogins, 200, "filter audit logs by outcome/action");
  ok(
    failedLogins.body.data.items.length > 0 &&
      failedLogins.body.data.items.every(
        (item: Json) =>
          item.outcome === "FAILURE" && item.action === "AUTH_LOGIN_FAILED",
      ),
    "audit filters applied",
  );

  const projectAudit = await request(
    "GET",
    `/api/v1/projects/${projectA.id}/audit-logs?page=1&limit=100`,
    { token: newOwnerSession.access },
  );
  expectStatus(projectAudit, 200, "OWNER A reads Project A audit logs");
  ok(
    projectAudit.body.data.items.length > 0 &&
      projectAudit.body.data.items.every(
        (item: Json) => item.project_id === projectA.id,
      ),
    "project audit isolated to project A",
  );
  expectError(
    await request("GET", `/api/v1/projects/${projectA.id}/audit-logs`, {
      token: readerSession.access,
    }),
    403,
    "PROJECT_ACCESS_DENIED",
    "non-member cannot read Project A audit",
  );
  expectError(
    await request("GET", `/api/v1/projects/${projectB.id}/audit-logs`, {
      token: readerSession.access,
    }),
    403,
    "INSUFFICIENT_PROJECT_ROLE",
    "READER cannot read project audit",
  );

  // No secretos en auditoría
  const auditText = JSON.stringify(allAuditItems);
  for (const secretValue of [
    superPassword,
    userPassword,
    newOwnerPassword,
    keyASecret,
    keyAAllSecret,
    keyBSecret,
    rotatedSecret,
    rotatedSecret2,
    tempSecret,
    expSecret,
  ]) {
    ok(
      !auditText.includes(secretValue),
      "audit logs must not contain passwords, API key secrets or tokens",
    );
  }
  ok(!auditText.includes("key_hash"), "audit logs must not contain API key hashes");

  // 10. Archivo final de Project B
  const archiveB = await request(
    "POST",
    `/api/v1/projects/${projectB.id}/archive`,
    { token: adminSession.access },
  );
  expectStatus(archiveB, 200, "archive Project B");
  ok(
    archiveB.body.data.project.status === "ARCHIVED" &&
      archiveB.body.data.project.archived_at !== null,
    "Project B archived with archived_at",
  );
  expectError(
    await request("GET", "/api/v1/test/storage/whoami", { apiKey: keyBSecret }),
    403,
    "PROJECT_ARCHIVED",
    "archived project rejects API keys",
  );
  expectError(
    await request("POST", `/api/v1/projects/${projectB.id}/reactivate`, {
      token: adminSession.access,
    }),
    409,
    "INVALID_PROJECT_STATE",
    "archived project cannot be reactivated",
  );
  const listArchived = await request(
    "GET",
    "/api/v1/projects?status=ARCHIVED&limit=100",
    { token: superSession.access },
  );
  expectStatus(listArchived, 200, "filter archived projects");
  ok(
    listArchived.body.data.items.some(
      (project: Json) => project.id === projectB.id,
    ),
    "archived Project B visible in filter",
  );

  console.log(`[S03] Integración completada correctamente (assertions=${checks})`);
}

try {
  await run();
} catch (error) {
  console.error(
    `[S03] ERROR: ${error instanceof Error ? error.message : "Error desconocido"}`,
  );
  process.exitCode = 1;
} finally {
  await Promise.allSettled([
    mainApp.close(),
    limitedApp.close(),
    shortLivedApp.close(),
  ]);
  await prisma.$disconnect();
}
