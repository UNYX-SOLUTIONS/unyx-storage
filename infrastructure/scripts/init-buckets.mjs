import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import {
  createS3Client,
  ensureBucket,
} from "../../packages/storage-sdk/dist/index.js";

const envFile = resolve(process.cwd(), ".env");

if (existsSync(envFile) && process.env.UNYX_SKIP_ENV_FILE !== "1") {
  loadEnvFile(envFile);
}

function requireEnv(name) {
  const value = process.env[name];

  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function parseBoolean(value, fallback) {
  if (value === undefined) {
    return fallback;
  }

  return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
}

function formatError(error) {
  if (error instanceof AggregateError) {
    const nested = error.errors.map(formatError).filter(Boolean).join("; ");
    return nested || error.message || error.name || "AggregateError";
  }

  if (error instanceof Error) {
    const code = typeof error.code === "string" && error.code ? `${error.code}: ` : "";
    return `${code}${error.message || error.name}`;
  }

  return String(error);
}

async function main() {
  const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
  const region = process.env.S3_REGION ?? "us-east-1";
  const accessKey = requireEnv("S3_ACCESS_KEY");
  const secretKey = requireEnv("S3_SECRET_KEY");
  const bucket = requireEnv("S3_BUCKET");
  const forcePathStyle = parseBoolean(process.env.S3_FORCE_PATH_STYLE, true);

  const client = createS3Client({
    endpoint,
    region,
    accessKey,
    secretKey,
    forcePathStyle,
  });

  try {
    const result = await ensureBucket(client, bucket);
    console.log(
      JSON.stringify({
        success: true,
        bucket: result.bucket,
        action: result.action,
        endpoint,
      }),
    );
  } finally {
    client.destroy();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    JSON.stringify({
      success: false,
      error: formatError(error),
    }),
  );
  process.exitCode = 1;
}
