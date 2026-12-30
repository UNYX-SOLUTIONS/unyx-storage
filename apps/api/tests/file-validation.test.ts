import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  detectFileType,
  normalizeExternalReference,
  parseMetadataObject,
  sanitizeOriginalFilename,
  validateCategory,
  validateDeclaredMime,
  validateFilenameExtension,
  validateIdempotencyKey,
  validateProjectMimeType,
} from "../src/modules/files/file-validation.js";

const JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5phs/ar0Nn7VrQ2ftV6Gz9q43XIwuMMqGz9qvQ2ftWrDZ+1XobP2rN1z6PC4wyobP2q9DZ+1asNn7Vehs/aodc+jwuMMqGz9qvQ2ftWrDZ+1XobP2qHXPpMLjDgIbP2q9DZ+1asNn7Vehs/auF1z+acLjDKhs/ar0Nn7Vqw2ftV6Gz9qh1z6TC4wyobP2q9DZ9OK1YbP2q/DZ+1ZuufR4XGGTDZ+1XobPpxWtDZ+1XobP2qHXPpMLjDz+Gz9qvQ2ftWtDZ+1XYbP2rhdc/mnC4wyobP2q/DZ+1asNn7Vehs/aodc+kwuMMmGz9qvw2ftWrDZ+1XobP2rN1z6PC4wyobP2q9DZ+1asNn7Vehs/aodc+kwuMP/Z";
const WEBP_BASE64 =
  "UklGRu4AAABXRUJQVlA4IOIAAABQBwCdASpAADAAPm0uk0YyIqGhLUgCQA2JZGxnTLbFnxvhqa8Dh4+gzEp2GcdXPo2Mj17SYuAfaUAKVHpE3/6YKMEAAP7/xPja7iETWeAyUIGnkVOQD7/Xy7fyAGfEsZ8oOzeb3vZDMzCzeR7fnbE9vTAqQsYsLtk9I71QhpJgMZd1EjacwRJGQf05hLebJAqsVGh6mgtNngBJlveL06PS+OlBC7BSciwjcvSDPAlOdVyNBMsXk3OjXx/9f8hpxopmmutA+esjkzfaVRAeaY72lQV+eTp5MA3iSyHFzOVsAAAA";

function testPng(): Buffer {
  return Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000a49444154789c6360000000020001e221bc330000000049454e44ae426082",
    "hex",
  );
}

describe("file validation", () => {
  let tempDir: string;
  let pngPath: string;
  let jpegPath: string;
  let webpPath: string;
  let pdfPath: string;
  let htmlPath: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "unyx-file-validation-"));
    pngPath = join(tempDir, "a.png");
    jpegPath = join(tempDir, "a.jpg");
    webpPath = join(tempDir, "a.webp");
    pdfPath = join(tempDir, "a.pdf");
    htmlPath = join(tempDir, "a.svg");
    await writeFile(pngPath, testPng());
    await writeFile(jpegPath, Buffer.from(JPEG_BASE64, "base64"));
    await writeFile(webpPath, Buffer.from(WEBP_BASE64, "base64"));
    await writeFile(pdfPath, Buffer.from("%PDF-1.4\n%%EOF\n", "ascii"));
    await writeFile(htmlPath, "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>");
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("detects supported formats from content and rejects unsupported content", async () => {
    expect(await detectFileType(pngPath)).toMatchObject({
      mimeType: "image/png",
      canonicalExtension: "png",
    });
    expect(await detectFileType(jpegPath)).toMatchObject({
      mimeType: "image/jpeg",
      canonicalExtension: "jpg",
    });
    expect(await detectFileType(webpPath)).toMatchObject({
      mimeType: "image/webp",
      canonicalExtension: "webp",
    });
    expect(await detectFileType(pdfPath)).toMatchObject({
      mimeType: "application/pdf",
      canonicalExtension: "pdf",
    });
    await expect(detectFileType(htmlPath)).rejects.toMatchObject({
      statusCode: 415,
      code: "UNSUPPORTED_MEDIA_TYPE",
    });
  });

  it("validates declared MIME, extension and project allow-list", async () => {
    const detected = await detectFileType(pngPath);
    expect(() => validateDeclaredMime("image/png", "image/png")).not.toThrow();
    expect(() => validateDeclaredMime("IMAGE/PNG; charset=binary", "image/png")).not.toThrow();
    expect(() => validateDeclaredMime("image/jpeg", "image/png")).toThrow(
      expect.objectContaining({ code: "MIME_MISMATCH", statusCode: 415 }),
    );
    expect(() => validateDeclaredMime(undefined, "image/png")).toThrow(
      expect.objectContaining({ code: "MIME_TYPE_REQUIRED" }),
    );

    expect(() => validateFilenameExtension("photo.png", detected)).not.toThrow();
    expect(() => validateFilenameExtension("photo.jpg", detected)).toThrow(
      expect.objectContaining({ code: "INVALID_FILE_EXTENSION" }),
    );
    expect(() => validateProjectMimeType(["image/png"], "image/png")).not.toThrow();
    expect(() => validateProjectMimeType(["application/pdf"], "image/png")).toThrow(
      expect.objectContaining({ code: "MIME_TYPE_NOT_ALLOWED", statusCode: 415 }),
    );
  });

  it("sanitizes original filenames and prevents path traversal", () => {
    expect(sanitizeOriginalFilename("../../etc/passwd.jpg")).toBe("passwd.jpg");
    expect(sanitizeOriginalFilename("C:\\Users\\x\\photo.png")).toBe("photo.png");
    expect(sanitizeOriginalFilename("bad\u0000name\n.jpg")).toBe("badname.jpg");
    expect(() => sanitizeOriginalFilename("")).toThrow(
      expect.objectContaining({ code: "INVALID_FILENAME" }),
    );
    expect(() => sanitizeOriginalFilename("..")).toThrow(
      expect.objectContaining({ code: "INVALID_FILENAME" }),
    );
  });

  it("validates extensible categories and external references", () => {
    expect(validateCategory("delivery_photo")).toBe("delivery_photo");
    expect(validateCategory("custom_category_2026")).toBe("custom_category_2026");
    expect(validateCategory(undefined)).toBe("general_document");
    expect(() => validateCategory("../bad")).toThrow();
    expect(validateCategory("UPPER")).toBe("upper");
    expect(() => validateCategory("bad category")).toThrow();

    expect(normalizeExternalReference("ENT-000123", "external_entity_id")).toBe(
      "ENT-000123",
    );
    expect(normalizeExternalReference("logistics/v2", "external_module")).toBe(
      "logistics/v2",
    );
    expect(normalizeExternalReference("   ", "external_module")).toBeUndefined();
    expect(() =>
      normalizeExternalReference("bad value with spaces", "external_module"),
    ).toThrow(expect.objectContaining({ code: "INVALID_EXTERNAL_REFERENCE" }));
  });

  it("parses metadata JSON objects with size limits and rejects invalid values", () => {
    expect(parseMetadataObject('{"warehouse":"GYE","order_id":"PED-000456"}')).toEqual({
      warehouse: "GYE",
      order_id: "PED-000456",
    });
    expect(parseMetadataObject(undefined)).toBeUndefined();
    expect(() => parseMetadataObject("[1,2]")).toThrow(
      expect.objectContaining({ code: "INVALID_METADATA" }),
    );
    expect(() => parseMetadataObject("{bad json")).toThrow(
      expect.objectContaining({ code: "INVALID_METADATA" }),
    );
    expect(() => parseMetadataObject({ text: "x".repeat(17 * 1024) })).toThrow(
      expect.objectContaining({ code: "METADATA_TOO_LARGE" }),
    );
  });

  it("validates idempotency keys", () => {
    expect(validateIdempotencyKey("order-123-upload-0001")).toBe(
      "order-123-upload-0001",
    );
    expect(validateIdempotencyKey(undefined)).toBeUndefined();
    expect(() => validateIdempotencyKey("short")).toThrow(
      expect.objectContaining({ code: "INVALID_IDEMPOTENCY_KEY" }),
    );
    expect(() => validateIdempotencyKey("bad key with spaces")).toThrow();
  });
});
