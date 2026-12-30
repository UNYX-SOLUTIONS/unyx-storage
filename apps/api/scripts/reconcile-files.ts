import { loadConfig } from "../src/config/env.js";
import { createPrismaClient } from "../src/config/prisma.js";
import { createAuditService } from "../src/modules/audit/audit.service.js";
import { reconcileStoredFiles } from "../src/modules/files/reconciliation.service.js";
import { createStorageProvider } from "../src/providers/storage/index.js";

function stripLeadingDoubleDash(value: string): string {
  return value.replace(/^--/, "");
}

const config = loadConfig();
if (config.nodeEnv === "production") {
  console.warn("Aviso: reconciliación ejecutada con NODE_ENV=production.");
}

const args = process.argv.slice(2);
let olderThanMinutes = 60;
let projectId: string | undefined;
let dryRun = false;

for (let index = 0; index < args.length; index += 1) {
  const arg = stripLeadingDoubleDash(args[index] ?? "");
  if (arg === "dry-run") {
    dryRun = true;
  } else if (arg.startsWith("older-than-minutes=")) {
    olderThanMinutes = Number(arg.slice("older-than-minutes=".length));
  } else if (arg.startsWith("project-id=")) {
    projectId = arg.slice("project-id=".length);
  }
}

if (!Number.isInteger(olderThanMinutes) || olderThanMinutes < 1) {
  throw new Error("older-than-minutes must be a positive integer.");
}

const prisma = createPrismaClient(config);
const provider = createStorageProvider(config);

try {
  const result = await reconcileStoredFiles({
    prisma,
    provider,
    config,
    audit: createAuditService(prisma),
    olderThanMinutes,
    ...(projectId ? { projectId } : {}),
    dryRun,
  });
  console.log(JSON.stringify({ success: true, ...result }));
} finally {
  provider.destroy?.();
  await prisma.$disconnect();
}
