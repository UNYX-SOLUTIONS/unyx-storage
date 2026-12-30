import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { sha256Buffer, sha256Stream } from "../src/utils/sha256.js";

const ABC_SHA256 =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

describe("sha256 utilities", () => {
  it("hashes buffers and strings with SHA-256", () => {
    expect(sha256Buffer("abc")).toBe(ABC_SHA256);
    expect(sha256Buffer(Buffer.from("abc"))).toBe(ABC_SHA256);
  });

  it("hashes streams identically to buffers", async () => {
    const stream = Readable.from([Buffer.from("a"), Buffer.from("b"), Buffer.from("c")]);
    await expect(sha256Stream(stream)).resolves.toBe(ABC_SHA256);
  });
});
