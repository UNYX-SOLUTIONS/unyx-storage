import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import { parseInput } from "../../utils/validation.js";
import type { AuthGuards } from "./auth.middleware.js";
import type { AuthService } from "./auth.service.js";
import { passwordSchema } from "./password.js";

export interface AuthRoutesOptions {
  authService: AuthService;
  guards: AuthGuards;
  config: AppConfig;
}

const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(256),
  })
  .strict();

const refreshSchema = z
  .object({
    refresh_token: z.string().trim().min(20).max(512),
  })
  .strict();

const changePasswordSchema = z
  .object({
    current_password: z.string().min(1).max(256),
    new_password: passwordSchema,
  })
  .strict();

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (
  app,
  options,
) => {
  const { authService, guards, config } = options;

  app.post(
    "/api/v1/auth/login",
    {
      config: {
        rateLimit: {
          max: config.loginRateLimit.max,
          timeWindow: config.loginRateLimit.windowMs,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Iniciar sesión administrativa",
        description:
          "Autentica un usuario activo y devuelve un access token JWT de corta duración y un refresh token opaco.",
      },
    },
    async (request) => {
      const input = parseInput(loginSchema, request.body);
      const result = await authService.login(
        input.email,
        input.password,
        request.id,
      );
      return { success: true, data: result };
    },
  );

  app.post(
    "/api/v1/auth/refresh",
    {
      config: {
        rateLimit: {
          max: config.refreshRateLimit.max,
          timeWindow: config.refreshRateLimit.windowMs,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Rotar refresh token",
        description:
          "Consume el refresh token actual, lo revoca y emite un nuevo par de tokens.",
      },
    },
    async (request) => {
      const input = parseInput(refreshSchema, request.body);
      const result = await authService.refresh(input.refresh_token);
      return { success: true, data: result };
    },
  );

  app.post(
    "/api/v1/auth/logout",
    {
      config: {
        rateLimit: {
          max: config.refreshRateLimit.max,
          timeWindow: config.refreshRateLimit.windowMs,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Cerrar sesión",
        description:
          "Revoca el refresh token indicado. La operación es idempotente.",
      },
    },
    async (request) => {
      const input = parseInput(refreshSchema, request.body);
      const result = await authService.logout(input.refresh_token, request.id);
      return { success: true, data: result };
    },
  );

  app.get(
    "/api/v1/auth/me",
    {
      preHandler: guards.requireAuth,
      schema: {
        tags: ["Auth"],
        summary: "Usuario autenticado",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const user = await authService.getMe(request.auth!.userId);
      return { success: true, data: { user } };
    },
  );

  app.post(
    "/api/v1/auth/change-password",
    {
      preHandler: guards.requireAuth,
      config: {
        rateLimit: {
          max: config.adminRateLimit.max,
          timeWindow: config.adminRateLimit.windowMs,
        },
      },
      schema: {
        tags: ["Auth"],
        summary: "Cambiar contraseña",
        description:
          "Cambia la contraseña del usuario autenticado, revoca sus sesiones e invalida sus access tokens previos.",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const input = parseInput(changePasswordSchema, request.body);
      const result = await authService.changePassword(
        request.auth!.userId,
        input.current_password,
        input.new_password,
        request.id,
      );
      return { success: true, data: result };
    },
  );
};
