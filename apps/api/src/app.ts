import { randomUUID } from "node:crypto";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { AppConfig } from "./config/env.js";
import { loadConfig } from "./config/env.js";
import { registerSecurity } from "./plugins/security.js";
import { registerSwagger } from "./plugins/swagger.js";
import { healthRoutes } from "./routes/health.js";
import {
  createReadinessService,
  type ReadinessChecker,
} from "./services/readiness.js";

export interface BuildAppOptions {
  config?: AppConfig;
  readiness?: ReadinessChecker;
  logger?: FastifyServerOptions["logger"];
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const readinessService = options.readiness
    ? undefined
    : createReadinessService(config);
  const readiness = options.readiness ?? readinessService!.check;

  const app = Fastify({
    logger: options.logger ?? { level: config.logLevel },
    genReqId: () => randomUUID(),
    trustProxy: false,
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  await registerSecurity(app, config);
  await registerSwagger(app, config);
  await app.register(healthRoutes, { readiness });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: `Route ${request.method} ${request.url} not found`,
        request_id: request.id,
      },
    });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode =
      typeof error.statusCode === "number" && error.statusCode >= 400
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error }, "Unhandled request error");
    }

    let code = "INTERNAL_ERROR";
    let message = "Internal server error";

    if (statusCode === 400 && error.validation) {
      code = "VALIDATION_ERROR";
      message = error.message;
    } else if (statusCode === 400) {
      code = "BAD_REQUEST";
      message = error.message;
    } else if (statusCode === 404) {
      code = "NOT_FOUND";
      message = "Resource not found";
    } else if (statusCode === 429) {
      code = "RATE_LIMITED";
      message = "Too many requests";
    } else if (statusCode < 500) {
      code = error.code || "REQUEST_ERROR";
      message = error.message;
    } else if (config.nodeEnv !== "production") {
      message = error.message;
    }

    reply.code(statusCode).send({
      success: false,
      error: {
        code,
        message,
        request_id: request.id,
      },
    });
  });

  if (readinessService) {
    app.addHook("onClose", async () => {
      await readinessService.close();
    });
  }

  return app;
}
