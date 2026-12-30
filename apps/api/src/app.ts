import { randomUUID } from "node:crypto";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { AppConfig } from "./config/env.js";
import { loadConfig } from "./config/env.js";
import { createLoggerOptions } from "./config/logger.js";
import { createPrismaClient } from "./config/prisma.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import { createAuditService } from "./modules/audit/audit.service.js";
import { createApiKeysService } from "./modules/api-keys/api-keys.service.js";
import { apiKeysRoutes } from "./modules/api-keys/api-keys.routes.js";
import { createAuthGuards } from "./modules/auth/auth.middleware.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { createAuthService } from "./modules/auth/auth.service.js";
import { filesRoutes } from "./modules/files/files.routes.js";
import { createFilesService } from "./modules/files/files.service.js";
import {
  createReadinessService,
  healthRoutes,
  type ReadinessChecker,
} from "./modules/health/index.js";
import { infoRoutes } from "./modules/info/info.routes.js";
import { createOptimizationService } from "./modules/optimization/index.js";
import { optimizationRoutes } from "./modules/optimization/optimization.routes.js";
import { projectsRoutes } from "./modules/projects/projects.routes.js";
import { createProjectsService } from "./modules/projects/projects.service.js";
import { testingRoutes } from "./modules/testing/testing.routes.js";
import { usersRoutes } from "./modules/users/users.routes.js";
import { createUsersService } from "./modules/users/users.service.js";
import { registerErrorHandling } from "./plugins/error-handler.js";
import { registerSecurity } from "./plugins/security.js";
import { registerSwagger } from "./plugins/swagger.js";
import {
  createStorageProvider,
  type StorageProvider,
} from "./providers/storage/index.js";
import { sanitizeUrlForLogging } from "./utils/log-sanitizer.js";

export interface BuildAppOptions {
  config?: AppConfig;
  readiness?: ReadinessChecker;
  logger?: FastifyServerOptions["logger"];
  enableTestRoutes?: boolean;
  storageProvider?: StorageProvider;
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const prisma = createPrismaClient(config);
  const ownsStorageProvider = options.storageProvider === undefined;
  const storageProvider =
    options.storageProvider ?? createStorageProvider(config);
  const readinessService = options.readiness
    ? undefined
    : createReadinessService(config, { prisma, storageProvider });
  const readiness = options.readiness ?? readinessService!.check;

  const app = Fastify({
    logger: options.logger ?? createLoggerOptions(config),
    genReqId: () => randomUUID(),
    trustProxy: config.trustProxy,
    logController: new LogController({ disableRequestLogging: true }),
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.addHook("onResponse", async (request, reply) => {
    request.log.info(
      {
        request_id: request.id,
        method: request.method,
        route: request.routeOptions.url ?? null,
        url: sanitizeUrlForLogging(request.url),
        status_code: reply.statusCode,
        response_time_ms: Math.round(reply.elapsedTime * 100) / 100,
      },
      "request completed",
    );
  });

  await registerSecurity(app, config);
  if (config.swaggerEnabled) {
    await registerSwagger(app, config);
  }

  await app.register(jwt, {
    secret: config.auth.jwtSecret,
    sign: {
      algorithm: "HS256",
      iss: config.auth.jwtIssuer,
      aud: config.auth.jwtAudience,
    },
    verify: {
      allowedIss: config.auth.jwtIssuer,
      allowedAud: config.auth.jwtAudience,
      algorithms: ["HS256"],
    },
  });

  await app.register(multipart, {
    limits: {
      fileSize: config.limits.maxUploadSizeMb * 1024 * 1024,
      files: 1,
      fields: 10,
      fieldNameSize: 100,
      fieldSize: 32 * 1024,
      parts: 20,
    },
  });

  registerErrorHandling(app, config);

  const auditService = createAuditService(prisma);
  const authService = createAuthService({
    app,
    prisma,
    config,
    audit: auditService,
  });
  const guards = createAuthGuards({
    app,
    prisma,
    config,
    audit: auditService,
  });
  const usersService = createUsersService(prisma, auditService);
  const projectsService = createProjectsService(prisma, config, auditService);
  const apiKeysService = createApiKeysService(prisma, config, auditService);
  const optimizationService = createOptimizationService(config);
  const filesService = createFilesService({
    prisma,
    provider: storageProvider,
    audit: auditService,
    config,
    optimization: optimizationService,
    logger: app.log,
  });

  await app.register(healthRoutes, { readiness });
  await app.register(infoRoutes, { config });
  await app.register(authRoutes, { authService, guards, config });
  await app.register(usersRoutes, { usersService, guards, config });
  await app.register(projectsRoutes, { projectsService, guards, config });
  await app.register(apiKeysRoutes, { apiKeysService, guards, config });
  await app.register(filesRoutes, { filesService, guards, config });
  await app.register(optimizationRoutes, {
    guards,
    config,
    optimizationService,
  });
  await app.register(auditRoutes, { auditService, guards, config });

  if (options.enableTestRoutes && config.nodeEnv !== "production") {
    await app.register(testingRoutes, { guards });
  }

  app.addHook("onClose", async () => {
    if (readinessService) {
      await readinessService.close();
    }
    if (ownsStorageProvider) {
      storageProvider.destroy?.();
    }
    await prisma.$disconnect();
  });

  return app;
}
