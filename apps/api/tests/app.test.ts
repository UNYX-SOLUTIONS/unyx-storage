import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import {
  notReadyResponse,
  readyResponse,
  storageDownResponse,
  testConfig,
} from "./helpers.js";

describe("system routes", () => {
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

  it("GET /health returns the expected liveness payload", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.json()).toEqual({
      status: "ok",
      service: "unyx-storage-api",
      version: "0.1.0",
    });
  });

  it("GET /ready returns 200 when PostgreSQL and R2 are available", async () => {
    const response = await app.inject({ method: "GET", url: "/ready" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toEqual(readyResponse);
    expect(body.checks.database.status).toBe("up");
    expect(body.checks.storage.provider).toBe("r2");
    expect(body.checks.storage.status).toBe("up");
    expect(body.checks.storage.integration_status).toBe("integrated");
    expect(body.checks.storage.verified).toBe(true);
  });

  it("GET /ready returns 503 when PostgreSQL is not available", async () => {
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

  it("GET /ready returns 503 when R2 is not available", async () => {
    const failingApp = await buildApp({
      config: testConfig,
      readiness: async () => storageDownResponse,
      logger: false,
    });

    try {
      const response = await failingApp.inject({ method: "GET", url: "/ready" });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual(storageDownResponse);
    } finally {
      await failingApp.close();
    }
  });

  it("GET /api/v1/info returns non-sensitive service information", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/info" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      service: "unyx-storage-api",
      version: "0.1.0",
      environment: "test",
      storage: {
        provider: "r2",
        integration_status: "integrated",
        verified: true,
      },
      limits: {
        max_upload_size_mb: 25,
        max_image_pixels: 40_000_000,
        max_processing_concurrency: 2,
        max_processing_queue: 10,
        optimization_min_saving_percent: 5,
        optimization_timeout_seconds: 30,
        signed_url_expiration_seconds: 300,
      },
      supported_formats: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf",
      ],
    });
    expect(Array.isArray(body.optimization_profiles)).toBe(true);
    expect(
      body.optimization_profiles.some(
        (profile: { name: string }) => profile.name === "delivery_signature",
      ),
    ).toBe(true);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("test-secret-access-key");
    expect(serialized).not.toContain("test-access-key-id");
    expect(serialized).not.toContain("test_password");
    expect(serialized).not.toContain("r2.cloudflarestorage.com");
    expect(serialized).not.toContain("unyx-storage-dev");
  });

  it("returns a standardized 404 error with request id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/does-not-exist?token=should-not-leak",
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers["x-request-id"]).toBeTruthy();
    const body = response.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.request_id).toBe(response.headers["x-request-id"]);
    expect(JSON.stringify(body)).not.toContain("should-not-leak");
  });

  it("rejects unauthenticated access to /api/v1/auth/me", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/me" });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("AUTH_REQUIRED");
  });

  it("rejects invalid and expired JWTs before touching the database", async () => {
    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: "Bearer not-a-jwt" },
    });
    expect(invalid.statusCode).toBe(401);
    expect(invalid.json().error.code).toBe("INVALID_TOKEN");

    const expiredToken = app.jwt.sign(
      { sub: randomUUID(), typ: "access", ver: 0 },
      { expiresIn: 1 },
    );
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const expired = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error.code).toBe("TOKEN_EXPIRED");
  });

  it("serves the OpenAPI document and Swagger UI under /docs", async () => {
    const specResponse = await app.inject({ method: "GET", url: "/docs/json" });
    expect(specResponse.statusCode).toBe(200);

    const spec = specResponse.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe("UNYX Storage API");
    expect(spec.paths["/health"]).toBeTruthy();
    expect(spec.paths["/ready"]).toBeTruthy();
    expect(spec.paths["/api/v1/info"]).toBeTruthy();

    const uiResponse = await app.inject({ method: "GET", url: "/docs" });
    expect([200, 302]).toContain(uiResponse.statusCode);
  });

  it("does not expose Swagger routes when swaggerEnabled is false", async () => {
    const swaggerDisabledApp = await buildApp({
      config: { ...testConfig, swaggerEnabled: false },
      readiness: async () => readyResponse,
      logger: false,
    });
    try {
      await swaggerDisabledApp.ready();
      const docs = await swaggerDisabledApp.inject({
        method: "GET",
        url: "/docs",
      });
      const spec = await swaggerDisabledApp.inject({
        method: "GET",
        url: "/docs/json",
      });
      const health = await swaggerDisabledApp.inject({
        method: "GET",
        url: "/health",
      });
      expect(docs.statusCode).toBe(404);
      expect(spec.statusCode).toBe(404);
      expect(health.statusCode).toBe(200);
    } finally {
      await swaggerDisabledApp.close();
    }
  });
});
