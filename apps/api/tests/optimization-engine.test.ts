import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  calculateSavingMetrics,
  createOptimizationService,
  expectedDimensions,
  generateOptimizedImages,
  inspectImage,
  OptimizationError,
  resolveOptimizationProfile,
  validateOptimizedImage,
  type ImageMetadataInfo,
} from "../src/modules/optimization/index.js";
import { testConfig } from "./helpers.js";

function rawPixels(width: number, height: number, withAlpha: boolean): Buffer {
  const channels = withAlpha ? 4 : 3;
  const buffer = Buffer.allocUnsafe(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      buffer[offset] = Math.floor((x * 255) / width);
      buffer[offset + 1] = Math.floor((y * 255) / height);
      buffer[offset + 2] = (x * 3 + y * 5) % 256;
      if (withAlpha) {
        buffer[offset + 3] = x < width / 3 ? 0 : 255;
      }
    }
  }
  return buffer;
}

describe("optimization engine (S05)", () => {
  let directory: string;
  let jpegPath: string;
  let transparentPngPath: string;
  let exifJpegPath: string;
  let pdfPath: string;
  let invalidImagePath: string;
  let jpegBytes: Buffer;
  let transparentPngBytes: Buffer;
  let exifJpegBytes: Buffer;

  const engine = createOptimizationService(testConfig);

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "unyx-optimization-test-"));
    jpegPath = join(directory, "photo.jpg");
    transparentPngPath = join(directory, "signature.png");
    exifJpegPath = join(directory, "exif-rotated.jpg");
    pdfPath = join(directory, "document.pdf");
    invalidImagePath = join(directory, "not-an-image.txt");

    jpegBytes = await sharp(rawPixels(2000, 1200, false), {
      raw: { width: 2000, height: 1200, channels: 3 },
    })
      .jpeg({ quality: 92 })
      .toBuffer();
    await writeFile(jpegPath, jpegBytes);

    transparentPngBytes = await sharp(rawPixels(600, 400, true), {
      raw: { width: 600, height: 400, channels: 4 },
    })
      .png()
      .toBuffer();
    await writeFile(transparentPngPath, transparentPngBytes);

    exifJpegBytes = await sharp(rawPixels(1200, 900, false), {
      raw: { width: 1200, height: 900, channels: 3 },
    })
      .jpeg({ quality: 95 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    await writeFile(exifJpegPath, exifJpegBytes);

    await writeFile(pdfPath, "%PDF-1.4\n%%EOF\n", "ascii");
    await writeFile(invalidImagePath, "not an image");
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("maps ALTOSA categories to profiles and safe PDF/unknown overrides", () => {
    expect(resolveOptimizationProfile("product_image", "image/jpeg")).toMatchObject({
      name: "product_image",
      maxDimensionPx: 1920,
      quality: 85,
      policy: "OPTIMIZED_ONLY",
    });
    expect(resolveOptimizationProfile("warehouse_evidence", "image/png")).toMatchObject({
      maxDimensionPx: 1600,
      quality: 85,
      policy: "OPTIMIZED_ONLY",
    });
    expect(resolveOptimizationProfile("damage_evidence", "image/jpeg")).toMatchObject({
      maxDimensionPx: 2400,
      quality: 90,
      policy: "KEEP_ORIGINAL",
    });
    expect(resolveOptimizationProfile("delivery_photo", "image/jpeg")).toMatchObject({
      maxDimensionPx: 1920,
      quality: 90,
      policy: "KEEP_ORIGINAL",
    });
    expect(resolveOptimizationProfile("payment_receipt", "image/png")).toMatchObject({
      maxDimensionPx: 2400,
      quality: 95,
      policy: "KEEP_ORIGINAL",
    });
    expect(resolveOptimizationProfile("delivery_signature", "image/png")).toMatchObject({
      maxDimensionPx: null,
      lossless: true,
      policy: "KEEP_ORIGINAL",
    });
    expect(resolveOptimizationProfile("thumbnail", "image/jpeg")).toMatchObject({
      maxDimensionPx: 400,
      quality: 80,
    });
    for (const category of [
      "general_document",
      "invoice",
      "credit_document",
      "unknown_category",
    ]) {
      expect(resolveOptimizationProfile(category, "image/jpeg").policy).toBe(
        "ORIGINAL_ONLY",
      );
    }
    expect(resolveOptimizationProfile("unknown_category", "image/jpeg").name).toBe(
      "original",
    );
    expect(resolveOptimizationProfile("technical_sheet", "application/pdf")).toMatchObject({
      name: "technical_sheet",
      policy: "ORIGINAL_ONLY",
      outputFormat: "original",
    });
    expect(resolveOptimizationProfile("catalog", "application/pdf").policy).toBe(
      "ORIGINAL_ONLY",
    );
    expect(resolveOptimizationProfile("catalog", "image/jpeg").policy).toBe(
      "KEEP_ORIGINAL",
    );
    expect(resolveOptimizationProfile("delivery_photo", "application/pdf").policy).toBe(
      "ORIGINAL_ONLY",
    );
  });

  it("optimizes product_image to WebP, resizes without enlargement, generates thumbnail and strips metadata", async () => {
    const outcome = await engine.optimize({
      inputPath: jpegPath,
      category: "product_image",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: jpegBytes.length,
      sha256: "a".repeat(64),
    });

    expect(outcome.status).toBe("OPTIMIZED");
    expect(outcome.primary).toBe("OPTIMIZED");
    expect(outcome.originalRetained).toBe(false);
    expect(outcome.profile.name).toBe("product_image");
    expect(outcome.policy).toBe("OPTIMIZED_ONLY");
    expect(outcome.original).toMatchObject({ width: 2000, height: 1200 });
    expect(outcome.optimized).not.toBeNull();
    expect(outcome.optimized?.width).toBe(1920);
    expect(outcome.optimized?.height).toBe(1152);
    expect(outcome.thumbnail).not.toBeNull();
    expect(outcome.thumbnail?.width).toBe(400);
    expect(outcome.thumbnail?.height).toBe(240);
    expect(outcome.primaryMimeType).toBe("image/webp");
    expect(outcome.primaryExtension).toBe("webp");
    expect(outcome.primarySizeBytes).toBe(outcome.optimized!.sizeBytes);
    expect(outcome.physicalStoredBytes).toBe(
      outcome.optimized!.sizeBytes + (outcome.thumbnail?.sizeBytes ?? 0),
    );
    expect(outcome.compressionPercent).toBeGreaterThan(5);
    expect(outcome.processingTimeMs).toBeGreaterThanOrEqual(0);
    expect(outcome.errorCode).toBeNull();

    const optimizedMeta = await sharp(outcome.optimized!.buffer).metadata();
    expect(optimizedMeta.format).toBe("webp");
    expect(optimizedMeta.exif).toBeUndefined();
    expect(await readFile(jpegPath)).toEqual(jpegBytes);
  });

  it("does not enlarge a small image and keeps KEEP_ORIGINAL with originalRetained=true", async () => {
    const smallPath = join(directory, "small.jpg");
    const smallBytes = await sharp(rawPixels(640, 480, false), {
      raw: { width: 640, height: 480, channels: 3 },
    })
      .jpeg({ quality: 92 })
      .toBuffer();
    await writeFile(smallPath, smallBytes);

    const outcome = await engine.optimize({
      inputPath: smallPath,
      category: "delivery_photo",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: smallBytes.length,
      sha256: "b".repeat(64),
    });

    expect(outcome.status).toBe("OPTIMIZED");
    expect(outcome.primary).toBe("OPTIMIZED");
    expect(outcome.originalRetained).toBe(true);
    expect(outcome.policy).toBe("KEEP_ORIGINAL");
    expect(outcome.optimized?.width).toBe(640);
    expect(outcome.optimized?.height).toBe(480);
    expect(outcome.physicalStoredBytes).toBe(
      smallBytes.length + outcome.optimized!.sizeBytes,
    );
    expect(outcome.thumbnail).toBeNull();
  });

  it("preserves transparency and uses lossless WebP for delivery_signature", async () => {
    const outcome = await engine.optimize({
      inputPath: transparentPngPath,
      category: "delivery_signature",
      mimeType: "image/png",
      extension: "png",
      sizeBytes: transparentPngBytes.length,
      sha256: "c".repeat(64),
    });

    expect(outcome.status).toBe("OPTIMIZED");
    expect(outcome.primary).toBe("OPTIMIZED");
    expect(outcome.originalRetained).toBe(true);
    expect(outcome.optimized?.lossless).toBe(true);
    expect(outcome.optimized?.width).toBe(600);
    expect(outcome.optimized?.height).toBe(400);

    const meta = await sharp(outcome.optimized!.buffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.width).toBe(600);
    expect(meta.height).toBe(400);
  });

  it("auto-rotates EXIF orientation, reports corrected dimensions and strips EXIF", async () => {
    const metadata = await inspectImage(exifJpegPath, { maxPixels: 40_000_000 });
    expect(metadata).toMatchObject({
      width: 900,
      height: 1200,
      orientation: 6,
    });

    const outcome = await engine.optimize({
      inputPath: exifJpegPath,
      category: "delivery_photo",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: exifJpegBytes.length,
      sha256: "d".repeat(64),
    });

    expect(outcome.status).toBe("OPTIMIZED");
    expect(outcome.original).toMatchObject({ width: 900, height: 1200 });
    expect(outcome.optimized?.width).toBe(900);
    expect(outcome.optimized?.height).toBe(1200);
    const meta = await sharp(outcome.optimized!.buffer).metadata();
    expect(meta.width).toBe(900);
    expect(meta.height).toBe(1200);
    expect(meta.exif).toBeUndefined();
  });

  it("keeps PDFs and ORIGINAL_ONLY categories untouched", async () => {
    const pdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "ascii");
    const pdfOutcome = await engine.optimize({
      inputPath: pdfPath,
      category: "payment_receipt",
      mimeType: "application/pdf",
      extension: "pdf",
      sizeBytes: pdfBytes.length,
      sha256: "e".repeat(64),
    });
    expect(pdfOutcome.status).toBe("NOT_REQUIRED");
    expect(pdfOutcome.primary).toBe("ORIGINAL");
    expect(pdfOutcome.originalRetained).toBe(true);
    expect(pdfOutcome.original).toBeNull();
    expect(pdfOutcome.optimized).toBeNull();
    expect(pdfOutcome.policy).toBe("ORIGINAL_ONLY");
    expect(pdfOutcome.physicalStoredBytes).toBe(pdfBytes.length);

    const invoiceOutcome = await engine.optimize({
      inputPath: jpegPath,
      category: "invoice",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: jpegBytes.length,
      sha256: "f".repeat(64),
    });
    expect(invoiceOutcome.status).toBe("NOT_REQUIRED");
    expect(invoiceOutcome.primary).toBe("ORIGINAL");
    expect(invoiceOutcome.original).toMatchObject({ width: 2000, height: 1200 });
    expect(invoiceOutcome.profile.name).toBe("invoice");
    expect(invoiceOutcome.policy).toBe("ORIGINAL_ONLY");
    expect(invoiceOutcome.physicalStoredBytes).toBe(jpegBytes.length);
  });

  it("skips optimization when savings are below the threshold", async () => {
    const strictEngine = createOptimizationService(testConfig, {
      minSavingPercent: 99,
    });
    const outcome = await strictEngine.optimize({
      inputPath: jpegPath,
      category: "product_image",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: jpegBytes.length,
      sha256: "1".repeat(64),
    });

    expect(outcome.status).toBe("SKIPPED_NO_BENEFIT");
    expect(outcome.primary).toBe("ORIGINAL");
    expect(outcome.originalRetained).toBe(true);
    expect(outcome.optimized).toBeNull();
    expect(outcome.thumbnail).toBeNull();
    expect(outcome.physicalStoredBytes).toBe(jpegBytes.length);
    expect(outcome.compressionPercent).toBeGreaterThan(0);
    expect(outcome.errorCode).toBeNull();
  });

  it("falls back to the original on processing errors and reports the error", async () => {
    const failingEngine = createOptimizationService(testConfig, {
      generate: async () => {
        throw new OptimizationError(
          "IMAGE_PROCESSING_FAILED",
          "Simulated processing failure.",
        );
      },
    });
    const outcome = await failingEngine.optimize({
      inputPath: jpegPath,
      category: "product_image",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: jpegBytes.length,
      sha256: "2".repeat(64),
    });

    expect(outcome.status).toBe("FALLBACK_ORIGINAL");
    expect(outcome.primary).toBe("ORIGINAL");
    expect(outcome.originalRetained).toBe(true);
    expect(outcome.optimized).toBeNull();
    expect(outcome.errorCode).toBe("IMAGE_PROCESSING_FAILED");
    expect(outcome.errorMessage).toContain("Simulated");
    expect(outcome.physicalStoredBytes).toBe(jpegBytes.length);
    expect(outcome.processingTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("rejects undecodable images and images over the pixel limit", async () => {
    await expect(
      inspectImage(invalidImagePath, { maxPixels: 40_000_000 }),
    ).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(
      inspectImage(jpegPath, { maxPixels: 100 }),
    ).rejects.toMatchObject({ code: "IMAGE_TOO_LARGE" });
  });

  it("validates optimized quality: dimensions, aspect, alpha and corruption", async () => {
    const original = await inspectImage(jpegPath, { maxPixels: 40_000_000 });
    const profile = resolveOptimizationProfile("product_image", "image/jpeg");
    const generated = await generateOptimizedImages(
      jpegPath,
      original,
      profile,
      { maxPixels: 40_000_000 },
    );
    await expect(
      validateOptimizedImage({
        original,
        profile,
        optimizedBuffer: generated.optimized.buffer,
        maxPixels: 40_000_000,
      }),
    ).resolves.toMatchObject({ width: 1920, height: 1152, format: "webp" });

    await expect(
      validateOptimizedImage({
        original,
        profile,
        optimizedBuffer: Buffer.from("not-an-image"),
        maxPixels: 40_000_000,
      }),
    ).rejects.toMatchObject({ code: "OPTIMIZATION_VALIDATION_FAILED" });

    const wrongDimensions = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffffff" },
    })
      .webp()
      .toBuffer();
    await expect(
      validateOptimizedImage({
        original,
        profile,
        optimizedBuffer: wrongDimensions,
        maxPixels: 40_000_000,
      }),
    ).rejects.toMatchObject({ code: "OPTIMIZATION_VALIDATION_FAILED" });

    const alphaOriginal: ImageMetadataInfo = {
      width: 100,
      height: 100,
      format: "png",
      hasAlpha: true,
      orientation: 1,
    };
    const opaqueWebp = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffffff" },
    })
      .webp()
      .toBuffer();
    await expect(
      validateOptimizedImage({
        original: alphaOriginal,
        profile: resolveOptimizationProfile("delivery_signature", "image/png"),
        optimizedBuffer: opaqueWebp,
        maxPixels: 40_000_000,
      }),
    ).rejects.toMatchObject({ code: "TRANSPARENCY_LOST" });

    expect(expectedDimensions(2000, 1200, 1920)).toEqual({ width: 1920, height: 1152 });
    expect(expectedDimensions(640, 480, 1920)).toEqual({ width: 640, height: 480 });
  });

  it("calculates saving metrics with the configured threshold", () => {
    expect(calculateSavingMetrics(1000, 900, 5)).toEqual({
      compressionPercent: 10,
      beneficial: true,
    });
    expect(calculateSavingMetrics(1000, 980, 5)).toEqual({
      compressionPercent: 2,
      beneficial: false,
    });
    expect(calculateSavingMetrics(1000, 1100, 5)).toEqual({
      compressionPercent: -10,
      beneficial: false,
    });
  });

  it("limits concurrent image processing according to config", async () => {
    let active = 0;
    let maxActive = 0;
    const limitedEngine = createOptimizationService(testConfig, {
      maxConcurrency: 2,
      inspect: async () => ({
        width: 100,
        height: 100,
        format: "jpeg",
        hasAlpha: false,
        orientation: 1,
      }),
      generate: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 30));
        active -= 1;
        return {
          optimized: {
            buffer: Buffer.alloc(100, 1),
            width: 100,
            height: 100,
            hasAlpha: false,
          },
          thumbnail: null,
        };
      },
    });

    const outcomes = await Promise.all(
      Array.from({ length: 4 }, () =>
        limitedEngine.optimize({
          inputPath: jpegPath,
          category: "product_image",
          mimeType: "image/jpeg",
          extension: "jpg",
          sizeBytes: 1000,
          sha256: "3".repeat(64),
        }),
      ),
    );

    expect(outcomes.every((outcome) => outcome.status === "OPTIMIZED")).toBe(true);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(maxActive).toBeGreaterThanOrEqual(1);
  });

  it("rejects animated WebP images instead of processing the first frame", async () => {
    const animatedPath = join(directory, "animated.webp");
    await writeFile(
      animatedPath,
      Buffer.from(
        "UklGRkYBAABXRUJQVlA4WAoAAAACAAAAHwAAHwAAQU5JTQYAAAAAAAAAAABBTk1GXAAAAAAAAAAAAB8AAB8AAGQAAAJWUDggRAAAALADAJ0BKiAAIAA+bTSWR6QjIiEoCACADYllAMkCgH4AAtaQY7UAAP7wm0P/yC5YXXI1//ID/kB/yA//kB/+m9mp84AAQU5NRlQAAAAAAAAAAAAfAAAfAABkAAAAVlA4IDwAAADUAgCdASogACAAPm00lkeCgIAAANiWUAdgAExQ4dowAP75Hdv//kB//kB//kB//ID//iF3shz/9P4AAABBTk1GWgAAAAAAAAAAAB8AAB8AAGQAAABWUDggQgAAAHQDAJ0BKiAAIAA+bTSWR4KAgAAA2JZQC7LoB+AH4AAuiJgusAD+5Yc//a0Bwar/M//+++FEduv9CX9kpi2p8YAAAA==",
        "base64",
      ),
    );
    await expect(
      inspectImage(animatedPath, { maxPixels: 40_000_000 }),
    ).rejects.toMatchObject({ code: "ANIMATED_IMAGE_UNSUPPORTED" });
  });

  it("maps optimization timeouts to OPTIMIZATION_TIMEOUT in the lab and original fallback on upload", async () => {
    const timeoutEngine = createOptimizationService(testConfig, {
      inspect: async () => ({
        width: 100,
        height: 100,
        format: "jpeg",
        hasAlpha: false,
        orientation: 1,
      }),
      generate: async () => {
        throw new OptimizationError(
          "OPTIMIZATION_TIMEOUT",
          "Image processing timed out.",
        );
      },
    });
    const input = {
      inputPath: jpegPath,
      category: "product_image",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 1000,
      sha256: "4".repeat(64),
    };

    await expect(
      timeoutEngine.optimizeExperimental(
        input,
        resolveOptimizationProfile("product_image", "image/jpeg"),
      ),
    ).rejects.toMatchObject({ code: "OPTIMIZATION_TIMEOUT" });

    const outcome = await timeoutEngine.optimize(input);
    expect(outcome.status).toBe("FALLBACK_ORIGINAL");
    expect(outcome.primary).toBe("ORIGINAL");
    expect(outcome.errorCode).toBe("OPTIMIZATION_TIMEOUT");
  });

  it("rejects work when the bounded processing queue is full", async () => {
    let releaseGenerate: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseGenerate = resolve;
    });
    const saturatedEngine = createOptimizationService(testConfig, {
      maxConcurrency: 1,
      maxQueue: 0,
      inspect: async () => ({
        width: 100,
        height: 100,
        format: "jpeg",
        hasAlpha: false,
        orientation: 1,
      }),
      generate: async () => {
        await gate;
        return {
          optimized: {
            buffer: Buffer.alloc(100, 1),
            width: 100,
            height: 100,
            hasAlpha: false,
          },
          thumbnail: null,
        };
      },
    });
    const input = {
      inputPath: jpegPath,
      category: "product_image",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 1000,
      sha256: "5".repeat(64),
    };

    const first = saturatedEngine.optimize(input);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await expect(saturatedEngine.optimize(input)).rejects.toMatchObject({
      code: "OPTIMIZATION_QUEUE_FULL",
    });
    releaseGenerate?.();
    const firstOutcome = await first;
    expect(firstOutcome.status).toBe("OPTIMIZED");
  });
});
