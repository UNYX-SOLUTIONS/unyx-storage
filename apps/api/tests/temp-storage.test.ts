import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cleanupStaleTempFiles,
  listTempFiles,
  writeStreamToTempFile,
} from "../src/modules/files/temp-storage.js";

describe("temporary upload storage", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "unyx-temp-storage-test-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("writes a stream to a controlled temp file and cleans it up", async () => {
    const temp = await writeStreamToTempFile(
      Readable.from([Buffer.from("hello "), Buffer.from("world")]),
      { directory, maxBytes: 100 },
    );

    expect(temp.sizeBytes).toBe(11);
    expect(await readdir(directory)).toHaveLength(1);
    expect((await listTempFiles(directory)).length).toBe(1);

    await temp.cleanup();
    expect(await listTempFiles(directory)).toEqual([]);
  });

  it("rejects files over the limit and removes the partial temp file", async () => {
    await expect(
      writeStreamToTempFile(
        Readable.from([Buffer.alloc(60), Buffer.alloc(60)]),
        { directory, maxBytes: 100 },
      ),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE", statusCode: 413 });

    expect(await listTempFiles(directory)).toEqual([]);
  });

  it("cleans stale temp files without touching recent files", async () => {
    const stale = join(directory, "stale.part");
    const recent = join(directory, "recent.part");
    await writeFile(stale, "stale");
    await writeFile(recent, "recent");
    const oldDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(stale, oldDate, oldDate);

    const removed = await cleanupStaleTempFiles(directory, 60 * 60 * 1000);
    expect(removed).toBe(1);
    expect(await listTempFiles(directory)).toEqual(["recent.part"]);
  });

  it("returns an empty list for a non-existent directory", async () => {
    expect(await listTempFiles(join(directory, "missing"))).toEqual([]);
    expect(await cleanupStaleTempFiles(join(directory, "missing"))).toBe(0);
  });
});
