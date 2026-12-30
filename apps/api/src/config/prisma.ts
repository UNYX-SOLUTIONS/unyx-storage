import { PrismaClient } from "@prisma/client";
import type { AppConfig } from "./env.js";

export function createPrismaClient(config: AppConfig): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: config.databaseUrl,
      },
    },
    log: [],
  });
}
