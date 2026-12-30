import sharp from "sharp";
import { sha256Buffer } from "../../utils/sha256.js";
import {
  expectedDimensions,
  validateOptimizedImage,
} from "./image-validation.js";
import {
  OptimizationError,
  type ImageMetadataInfo,
  type OptimizationProfileDefinition,
  type OptimizedRepresentation,
} from "./optimization.types.js";

export interface ImageProcessorOptions {
  maxPixels: number;
  timeoutSeconds?: number;
}

export interface ProcessedImageBytes {
  buffer: Buffer;
  width: number;
  height: number;
  hasAlpha: boolean;
}

export interface GeneratedOptimizationImages {
  optimized: ProcessedImageBytes;
  thumbnail: ProcessedImageBytes | null;
}

function mapProcessingError(error: unknown): OptimizationError {
  if (error instanceof OptimizationError) {
    return error;
  }
  if (error instanceof Error && /pixel limit/i.test(error.message)) {
    return new OptimizationError(
      "IMAGE_TOO_LARGE",
      "Image exceeds the maximum allowed pixel count.",
    );
  }
  if (
    error instanceof Error &&
    (/timed?\s*out|timeout/i.test(error.message) ||
      error.name === "TimeoutError")
  ) {
    return new OptimizationError(
      "OPTIMIZATION_TIMEOUT",
      "Image processing timed out.",
    );
  }
  return new OptimizationError(
    "IMAGE_PROCESSING_FAILED",
    "Image processing failed.",
  );
}

async function encodeWebp(
  source: string | Buffer,
  options: {
    maxDimensionPx: number | null;
    quality: number | null;
    lossless: boolean;
    maxPixels: number;
    timeoutSeconds?: number;
  },
): Promise<Buffer> {
  let pipeline = sharp(source, {
    limitInputPixels: options.maxPixels,
    sequentialRead: true,
    failOn: "error",
  })
    .rotate()
    .toColourspace("srgb");

  if (options.maxDimensionPx !== null) {
    pipeline = pipeline.resize({
      width: options.maxDimensionPx,
      height: options.maxDimensionPx,
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  pipeline = pipeline.webp({
    quality: options.lossless ? 100 : (options.quality ?? 85),
    lossless: options.lossless,
    effort: 4,
  });

  if (options.timeoutSeconds !== undefined && options.timeoutSeconds > 0) {
    pipeline = pipeline.timeout({ seconds: options.timeoutSeconds });
  }

  return pipeline.toBuffer();
}

export async function generateOptimizedImages(
  inputPath: string,
  original: ImageMetadataInfo,
  profile: OptimizationProfileDefinition,
  options: ImageProcessorOptions,
): Promise<GeneratedOptimizationImages> {
  try {
    const optimizedBuffer = await encodeWebp(inputPath, {
      maxDimensionPx: profile.maxDimensionPx,
      quality: profile.quality,
      lossless: profile.lossless,
      maxPixels: options.maxPixels,
      ...(options.timeoutSeconds !== undefined
        ? { timeoutSeconds: options.timeoutSeconds }
        : {}),
    });
    const validated = await validateOptimizedImage({
      original,
      profile,
      optimizedBuffer,
      maxPixels: options.maxPixels,
      ...(options.timeoutSeconds !== undefined
        ? { timeoutSeconds: options.timeoutSeconds }
        : {}),
    });

    let thumbnail: ProcessedImageBytes | null = null;
    const thumbnailMax = profile.thumbnailMaxDimensionPx;
    if (
      profile.generateThumbnail &&
      thumbnailMax !== null &&
      Math.max(original.width, original.height) > thumbnailMax
    ) {
      const thumbnailProfile: OptimizationProfileDefinition = {
        ...profile,
        maxDimensionPx: thumbnailMax,
        quality: profile.thumbnailQuality ?? 80,
        lossless: false,
        generateThumbnail: false,
      };
      const thumbnailBuffer = await encodeWebp(inputPath, {
        maxDimensionPx: thumbnailMax,
        quality: thumbnailProfile.quality,
        lossless: false,
        maxPixels: options.maxPixels,
        ...(options.timeoutSeconds !== undefined
          ? { timeoutSeconds: options.timeoutSeconds }
          : {}),
      });
      const thumbnailValidated = await validateOptimizedImage({
        original,
        profile: thumbnailProfile,
        optimizedBuffer: thumbnailBuffer,
        maxPixels: options.maxPixels,
        ...(options.timeoutSeconds !== undefined
          ? { timeoutSeconds: options.timeoutSeconds }
          : {}),
      });
      // Evitar objetos redundantes si la miniatura no aporta reducción.
      if (thumbnailBuffer.length > 0 && thumbnailBuffer.length < optimizedBuffer.length) {
        thumbnail = {
          buffer: thumbnailBuffer,
          width: thumbnailValidated.width,
          height: thumbnailValidated.height,
          hasAlpha: thumbnailValidated.hasAlpha,
        };
      }
    }

    return {
      optimized: {
        buffer: optimizedBuffer,
        width: validated.width,
        height: validated.height,
        hasAlpha: validated.hasAlpha,
      },
      thumbnail,
    };
  } catch (error) {
    throw mapProcessingError(error);
  }
}

export function toOptimizedRepresentation(
  image: ProcessedImageBytes,
  profile: OptimizationProfileDefinition,
  kind: "OPTIMIZED" | "THUMBNAIL",
): OptimizedRepresentation {
  const quality =
    kind === "THUMBNAIL"
      ? (profile.thumbnailQuality ?? 80)
      : profile.lossless
        ? null
        : (profile.quality ?? 85);
  return {
    buffer: image.buffer,
    mimeType: "image/webp",
    extension: "webp",
    width: image.width,
    height: image.height,
    hasAlpha: image.hasAlpha,
    sizeBytes: image.buffer.length,
    sha256: sha256Buffer(image.buffer),
    quality,
    lossless: kind === "OPTIMIZED" ? profile.lossless : false,
  };
}

export { expectedDimensions };
