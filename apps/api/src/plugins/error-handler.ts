import type { FastifyError, FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import { buildErrorResponse } from "../utils/errors.js";
import { sanitizeLogString, sanitizeUrlForLogging } from "../utils/log-sanitizer.js";

export function registerErrorHandling(
  app: FastifyInstance,
  config: AppConfig,
): void {
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(
      buildErrorResponse({
        code: "NOT_FOUND",
        message: `Route ${request.method} ${sanitizeUrlForLogging(request.url)} not found`,
        statusCode: 404,
        requestId: request.id,
      }),
    );
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const appError = error instanceof AppError ? error : undefined;
    const statusCode =
      appError?.statusCode ??
      (typeof error.statusCode === "number" && error.statusCode >= 400
        ? error.statusCode
        : 500);

    if (statusCode >= 500) {
      request.log.error(
        {
          request_id: request.id,
          error: {
            name: error.name,
            code: appError?.code ?? error.code,
            status_code: statusCode,
            message: sanitizeLogString(error.message || "Internal error"),
            ...(config.nodeEnv !== "production"
              ? { stack: sanitizeLogString(error.stack ?? "") }
              : {}),
          },
        },
        "request failed",
      );
    }

    let code = "INTERNAL_ERROR";
    let message = "Internal server error";
    let details: unknown;

    if (appError) {
      code = appError.code;
      message = sanitizeLogString(appError.message);
      details = appError.details;
    } else if (statusCode === 400 && error.validation) {
      code = "VALIDATION_ERROR";
      message = sanitizeLogString(error.message);
      details = config.nodeEnv !== "production" ? error.validation : undefined;
    } else if (statusCode === 400) {
      code = "BAD_REQUEST";
      message = sanitizeLogString(error.message);
    } else if (statusCode === 404) {
      code = "NOT_FOUND";
      message = "Resource not found";
    } else if (statusCode === 429) {
      code = "RATE_LIMITED";
      message = "Too many requests";
    } else if (statusCode < 500) {
      code = error.code || "REQUEST_ERROR";
      message = sanitizeLogString(error.message);
    } else if (config.nodeEnv !== "production") {
      message = sanitizeLogString(error.message || "Internal server error");
    }

    // Si la petición tenía cuerpo sin consumir (p. ej. multipart rechazado en
    // un preHandler), drenarlo evita cierres de conexión en clientes HTTP.
    if (!request.raw.destroyed && !request.raw.readableEnded) {
      request.raw.resume();
    }

    reply.code(statusCode).send(
      buildErrorResponse({
        code,
        message,
        statusCode,
        requestId: request.id,
        details,
      }),
    );
  });
}
