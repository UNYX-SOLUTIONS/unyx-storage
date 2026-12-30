import type { FastifyPluginAsync } from "fastify";
import type { ApiKeyScope } from "@unyx/shared";
import type { AuthGuards } from "../auth/auth.middleware.js";

export interface TestingRoutesOptions {
  guards: AuthGuards;
}

const scopeRoutes: Array<{ path: string; scope: ApiKeyScope }> = [
  { path: "read", scope: "files:read" },
  { path: "list", scope: "files:list" },
  { path: "upload", scope: "files:upload" },
  { path: "delete", scope: "files:delete" },
  { path: "metadata", scope: "files:metadata" },
  { path: "signed-url", scope: "files:signed-url" },
  { path: "stats", scope: "storage:stats" },
];

/**
 * Rutas internas SOLO para pruebas de integración del middleware de API Keys.
 * No se registran en producción; buildApp exige enableTestRoutes=true y
 * NODE_ENV distinto de production.
 */
export const testingRoutes: FastifyPluginAsync<TestingRoutesOptions> = async (
  app,
  options,
) => {
  app.get(
    "/api/v1/test/storage/whoami",
    {
      preHandler: [options.guards.requireApiKey],
      schema: {
        tags: ["Internal Test"],
        summary: "Contexto autenticado de API Key (solo pruebas)",
        security: [{ apiKeyAuth: [] }],
      },
    },
    async (request) => ({
      success: true,
      data: {
        security_context: request.securityContext,
        api_key: {
          key_prefix: request.apiKeyAuth?.keyPrefix,
          scopes: request.apiKeyAuth?.scopes,
        },
      },
    }),
  );

  for (const route of scopeRoutes) {
    app.get(
      `/api/v1/test/storage/${route.path}`,
      {
        preHandler: [
          options.guards.requireApiKey,
          options.guards.requireScope(route.scope),
        ],
        schema: {
          tags: ["Internal Test"],
          summary: `Prueba de scope ${route.scope} (solo pruebas)`,
          security: [{ apiKeyAuth: [] }],
        },
      },
      async (request) => ({
        success: true,
        data: {
          allowed: true,
          scope: route.scope,
          project_id: request.apiKeyAuth?.projectId,
          api_key_id: request.apiKeyAuth?.apiKeyId,
        },
      }),
    );
  }
};
