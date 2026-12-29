import type { ReadinessResponse } from "@unyx/shared";
import { SERVICE_NAMES } from "@unyx/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";
import type { ReadinessChecker } from "../src/services/readiness.js";

const testConfig: AppConfig = {
  nodeEnv: "test",
  host: "127.0.0.1",
  port: 4000,
  logLevel: "silent",
  databaseUrl: "postgresql://unyx:unyx@127.0.0.1:5433/unyx_storage",
  databasePoolMax: 1,
  s3: {
    endpoint: "http://127.0.0.1:9000",
    region: "us-east-1",
    accessKey: "test-access-key",
    secretKey: "test-secret-key",
    bucket: "unyx-storage",
    forcePathStyle: true,
  },
  corsOrigins: ["http://localhost:3000"],
  rateLimit: { max: 1000, windowMs: 60000 },
  readinessTimeoutMs: 1000,
};

const readyResponse: ReadinessResponse = {
  status: "ready",
  service: SERVICE_NAMES.api,
  timestamp: "2026-01-01T00:00:00.000Z",
  checks: {
    database: { status: "up", latency_ms: 1.25 },
    storage: {
      status: "up",
      latency_ms: 2.5,
      bucket: "unyx-storage",
      endpoint: "http://127.0.0.1:9000",
    },
  },
};

const notReadyResponse: ReadinessResponse = {
  status: "not_ready",
  service: SERVICE_NAMES.api,
  timestamp: "2026-01-01T00:00:00.000Z",
  checks: {
    database: { status: "down", latency_ms: 1000, error: "connection refused" },
    storage: {
      status: "up",
      latency_ms: 2.5,
      bucket: "unyx-storage",
      endpoint: "http://127.0.0.1:9000",
    },
  },
};

describe("system health routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({
      config: testConfig,
      readiness: async () => readyResponse,
      logger: false,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /health returns liveness information", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();

    const body = response.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("unyx-storage-api");
    expect(body.version).toBe("0.1.0");
    expect(typeof body.uptime_seconds).toBe("number");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it("GET /ready returns 200 when dependencies are available", async () => {
    const response = await app.inject({ method: "GET", url: "/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(readyResponse);
  });

  it("GET /ready returns 503 when a dependency is down", async () => {
    const failingApp = await buildApp({
      config: testConfig,
      readiness: async () => notReadyResponse,
      logger: false,
    });

    try {
      const response = await failingApp.inject({ method: "GET", url: "/ready" });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual(notReadyResponse);
    } finally {
      await failingApp.close();
    }
  });

  it("returns standardized error for unknown routes", async () => {
    const response = await app.inject({ method: "GET", url: "/does-not-exist" });

    expect(response.statusCode).toBe(404);
    const body = response.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.request_id).toBeTruthy();
  });

  it("serves the OpenAPI document under /docs", async () => {
    const specResponse = await app.inject({ method: "GET", url: "/docs/json" });
    expect(specResponse.statusCode).toBe(200);

    const spec = specResponse.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe("UNYX Storage API");
    expect(spec.paths["/health"]).toBeTruthy();
    expect(spec.paths["/ready"]).toBeTruthy();

    const uiResponse = await app.inject({ method: "GET", url: "/docs" });
    expect([200, 302].includes(uiResponse.statusCode)).toBe(true);
  });
});
