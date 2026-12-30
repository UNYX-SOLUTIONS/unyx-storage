import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "../../utils/app-error.js";

export interface TempUploadFile {
  path: string;
  sizeBytes: number;
  cleanup: () => Promise<void>;
}

export async function ensureTempDirectory(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return directory;
}

export async function writeStreamToTempFile(
  source: Readable,
  options: { directory: string; maxBytes: number },
): Promise<TempUploadFile> {
  const directory = await ensureTempDirectory(options.directory);
  const filePath = join(directory, `${randomUUID()}.part`);
  let sizeBytes = 0;

  const limiter = new Transform({
    transform(chunk: Buffer | string, _encoding, callback) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      sizeBytes += buffer.length;
      if (sizeBytes > options.maxBytes) {
        callback(
          new AppError(
            413,
            "FILE_TOO_LARGE",
            "File exceeds the maximum allowed size.",
          ),
        );
        return;
      }
      callback(null, buffer);
    },
  });

  try {
    await pipeline(source, limiter, createWriteStream(filePath, { mode: 0o600 }));
  } catch (error) {
    await rm(filePath, { force: true, maxRetries: 5, retryDelay: 50 }).catch(
      () => undefined,
    );
    throw error;
  }

  return {
    path: filePath,
    sizeBytes,
    cleanup: async () => {
      // En Windows un ReadStream puede tardar unos ms en liberar el handle
      // después de terminar la lectura; los reintentos evitan EBUSY/EPERM.
      await rm(filePath, { force: true, maxRetries: 10, retryDelay: 50 }).catch(
        () => undefined,
      );
    },
  };
}

export async function cleanupStaleTempFiles(
  directory: string,
  maxAgeMs = 24 * 60 * 60 * 1000,
): Promise<number> {
  let entries: string[];
  try {
    entries = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return 0;
    }
    throw error;
  }

  const now = Date.now();
  let removed = 0;
  for (const entry of entries) {
    const fullPath = join(directory, entry);
    try {
      const info = await stat(fullPath);
      if (info.isFile() && now - info.mtimeMs > maxAgeMs) {
        await rm(fullPath, { force: true, maxRetries: 5, retryDelay: 50 });
        removed += 1;
      }
    } catch {
      // Ignore files removed concurrently.
    }
  }
  return removed;
}

export async function listTempFiles(directory: string): Promise<string[]> {
  try {
    return await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}
