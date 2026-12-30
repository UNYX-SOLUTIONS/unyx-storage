import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient, User } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import type { AuditService } from "../audit/audit.service.js";
import { toSafeUser, type SafeUser } from "../users/user.serializer.js";
import { hashPassword, verifyPassword } from "./password.js";
import { generateRefreshToken, hashRefreshToken } from "./tokens.js";

export interface AuthServiceDependencies {
  app: FastifyInstance;
  prisma: PrismaClient;
  config: AppConfig;
  audit: AuditService;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  user: SafeUser;
}

export interface AuthService {
  login(email: string, password: string, requestId: string): Promise<AuthResponse>;
  refresh(refreshToken: string): Promise<AuthResponse>;
  logout(refreshToken: string, requestId: string): Promise<{ logged_out: true }>;
  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    requestId: string,
  ): Promise<{ changed: true }>;
  getMe(userId: string): Promise<SafeUser>;
  signAccessToken(user: Pick<User, "id" | "tokenVersion">): Promise<string>;
}

export function createAuthService(
  dependencies: AuthServiceDependencies,
): AuthService {
  const { app, prisma, config, audit } = dependencies;

  const dummyPassword = randomBytes(32).toString("hex");
  let dummyHashPromise: Promise<string> | undefined;

  async function getDummyHash(): Promise<string> {
    dummyHashPromise ??= hashPassword(dummyPassword);
    return dummyHashPromise;
  }

  async function signAccessToken(
    user: Pick<User, "id" | "tokenVersion">,
  ): Promise<string> {
    return app.jwt.sign(
      { sub: user.id, typ: "access", ver: user.tokenVersion },
      { expiresIn: config.auth.accessTokenTtlSeconds },
    );
  }

  function buildAuthResponse(
    user: User,
    refreshToken: string,
    accessToken: string,
  ): AuthResponse {
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: config.auth.accessTokenTtlSeconds,
      user: toSafeUser(user),
    };
  }

  async function createRefreshSession(
    userId: string,
    client: PrismaClient | Prisma.TransactionClient = prisma,
  ): Promise<string> {
    const refreshToken = generateRefreshToken();
    await client.refreshSession.create({
      data: {
        userId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: new Date(
          Date.now() + config.auth.refreshTokenTtlSeconds * 1000,
        ),
      },
    });
    return refreshToken;
  }

  return {
    async login(email, password, requestId) {
      const normalizedEmail = email.trim().toLowerCase();
      const user = await prisma.user.findUnique({
        where: { email: normalizedEmail },
      });

      let passwordValid = false;
      if (user) {
        passwordValid = await verifyPassword(user.passwordHash, password);
      } else {
        await verifyPassword(await getDummyHash(), password);
      }

      if (!user || !passwordValid || user.status !== "ACTIVE") {
        await audit.record({
          actorType: "USER",
          ...(user ? { actorUserId: user.id } : {}),
          action: "AUTH_LOGIN_FAILED",
          resourceType: "auth",
          outcome: "FAILURE",
          requestId,
          metadata: { reason: "INVALID_CREDENTIALS" },
        });
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password.",
        );
      }

      const updatedUser = await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
      const refreshToken = await createRefreshSession(updatedUser.id);
      const accessToken = await signAccessToken(updatedUser);

      await audit.record({
        actorType: "USER",
        actorUserId: updatedUser.id,
        action: "AUTH_LOGIN_SUCCESS",
        resourceType: "auth",
        resourceId: updatedUser.id,
        outcome: "SUCCESS",
        requestId,
      });

      return buildAuthResponse(updatedUser, refreshToken, accessToken);
    },

    async refresh(refreshToken) {
      const tokenHash = hashRefreshToken(refreshToken);
      const now = new Date();

      const rotated = await prisma.$transaction(async (tx) => {
        const session = await tx.refreshSession.findUnique({
          where: { tokenHash },
          include: { user: true },
        });

        if (
          !session ||
          session.revokedAt !== null ||
          session.expiresAt <= now ||
          session.user.status !== "ACTIVE"
        ) {
          throw new AppError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Invalid or expired refresh token.",
          );
        }

        const consumed = await tx.refreshSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now, lastUsedAt: now },
        });

        if (consumed.count !== 1) {
          throw new AppError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Invalid or expired refresh token.",
          );
        }

        const newRefreshToken = generateRefreshToken();
        await tx.refreshSession.create({
          data: {
            userId: session.userId,
            tokenHash: hashRefreshToken(newRefreshToken),
            expiresAt: new Date(
              Date.now() + config.auth.refreshTokenTtlSeconds * 1000,
            ),
          },
        });

        return { user: session.user, refreshToken: newRefreshToken };
      });

      const accessToken = await signAccessToken(rotated.user);
      return buildAuthResponse(rotated.user, rotated.refreshToken, accessToken);
    },

    async logout(refreshToken, requestId) {
      const tokenHash = hashRefreshToken(refreshToken);
      const session = await prisma.refreshSession.findUnique({
        where: { tokenHash },
      });

      if (session && session.revokedAt === null) {
        const now = new Date();
        await prisma.refreshSession.update({
          where: { id: session.id },
          data: { revokedAt: now, lastUsedAt: now },
        });
        await audit.record({
          actorType: "USER",
          actorUserId: session.userId,
          action: "AUTH_LOGOUT",
          resourceType: "auth",
          resourceId: session.id,
          outcome: "SUCCESS",
          requestId,
        });
      }

      return { logged_out: true };
    },

    async changePassword(userId, currentPassword, newPassword, requestId) {
      const user = await prisma.user.findUnique({ where: { id: userId } });

      if (!user || user.status !== "ACTIVE") {
        throw new AppError(401, "ACCOUNT_UNAVAILABLE", "Account is not available.");
      }

      const currentValid = await verifyPassword(user.passwordHash, currentPassword);
      if (!currentValid) {
        throw new AppError(
          400,
          "INVALID_CURRENT_PASSWORD",
          "Current password is incorrect.",
        );
      }

      const reusesCurrent = await verifyPassword(user.passwordHash, newPassword);
      if (reusesCurrent) {
        throw new AppError(
          400,
          "PASSWORD_REUSE",
          "New password must be different from the current password.",
        );
      }

      const newHash = await hashPassword(newPassword);
      const now = new Date();

      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: {
            passwordHash: newHash,
            passwordChangedAt: now,
            tokenVersion: { increment: 1 },
          },
        }),
        prisma.refreshSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now, lastUsedAt: now },
        }),
      ]);

      await audit.record({
        actorType: "USER",
        actorUserId: user.id,
        action: "PASSWORD_CHANGED",
        resourceType: "user",
        resourceId: user.id,
        outcome: "SUCCESS",
        requestId,
      });

      return { changed: true };
    },

    async getMe(userId) {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user || user.status !== "ACTIVE") {
        throw new AppError(401, "ACCOUNT_UNAVAILABLE", "Account is not available.");
      }
      return toSafeUser(user);
    },

    signAccessToken,
  };
}
