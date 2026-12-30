import type { FastifyServerOptions } from "fastify";
import pino from "pino";
import type { AppConfig } from "./env.js";

export function createLoggerOptions(
  config: AppConfig,
): FastifyServerOptions["logger"] {
  return {
    level: config.logLevel,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        "req.headers.authorization",
        'req.headers["x-api-key"]',
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "password",
        "*.password",
        "*.secret",
        "*.secretAccessKey",
        "*.secret_access_key",
        "*.accessKeyId",
        "*.access_key_id",
        "*.connectionString",
        "*.connection_string",
        "*.databaseUrl",
        "*.database_url",
        "*.signedUrl",
        "*.signed_url",
        "*.token",
      ],
      censor: "[REDACTED]",
    },
  };
}
