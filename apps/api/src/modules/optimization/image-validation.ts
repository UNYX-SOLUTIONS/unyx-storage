import sharp, { type Metadata } from "sharp";
import {
  OptimizationError,
  type ImageMetadataInfo,
  type OptimizationProfileDefinition,
} from "./optimization.types.js";

// Sharp/libvips mantiene handles de archivos en caché; en Windows eso impide
// eliminar los temporales de carga hasta que se libere. Se desactiva la caché
// de archivos/operaciones y se acota la memoria interna. La concurrencia se
// controla con el semáforo de optimization.service (un hilo libvips por tarea).
sharp.cache({ files: 0, items: 0, memory: 64 });
sharp.concurrency(1);

export interface InspectImageOptions {
  maxPixels: number;
  timeoutSeconds?: number;
}

export interface ExpectedDimensions {
  width: number;
  height: number;
}

export interface ValidatedOptimizedImage {
  width: number;
  height: number;
  hasAlpha: boolean;
  format: string;
}

function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /pixel limit/i.test(error.message);
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (/timed?\s*out|timeout/i.test(error.message) ||
      error.name === "TimeoutError")
  );
}

export async function inspectImage(
  filePath: string,
  options: InspectImageOptions,
): Promise<ImageMetadataInfo> {
  let meta: Metadata;
  try {
    let instance = sharp(filePath, {
      limitInputPixels: options.maxPixels,
      sequentialRead: true,
    });
    if (options.timeoutSeconds !== undefined && options.timeoutSeconds > 0) {
      instance = instance.timeout({ seconds: options.timeoutSeconds });
    }
    meta = await instance.metadata();
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new OptimizationError(
        "OPTIMIZATION_TIMEOUT",
        "Image processing timed out.",
      );
    }
    if (isPixelLimitError(error)) {
      throw new OptimizationError(
        "IMAGE_TOO_LARGE",
        "Image exceeds the maximum allowed pixel count.",
      );
    }
    throw new OptimizationError(
      "INVALID_IMAGE",
      "Image could not be decoded or is not supported.",
    );
  }

  if (meta.pages !== undefined && meta.pages > 1) {
    throw new OptimizationError(
      "ANIMATED_IMAGE_UNSUPPORTED",
      "Animated images are not supported.",
    );
  }

  const format = meta.format?.toLowerCase();
  if (
    !format ||
    !["jpeg", "png", "webp"].includes(format) ||
    !meta.width ||
    !meta.height ||
    meta.width <= 0 ||
    meta.height <= 0
  ) {
    throw new OptimizationError(
      "INVALID_IMAGE",
      "Image could not be decoded or is not supported.",
    );
  }

  if (meta.width * meta.height > options.maxPixels) {
    throw new OptimizationError(
      "IMAGE_TOO_LARGE",
      "Image exceeds the maximum allowed pixel count.",
    );
  }

  const orientation = meta.orientation ?? 1;
  const swapsAxes = orientation >= 5;
  const width = swapsAxes ? meta.height : meta.width;
  const height = swapsAxes ? meta.width : meta.height;

  return {
    width,
    height,
    format,
    hasAlpha: Boolean(meta.hasAlpha),
    orientation,
  };
}

export function expectedDimensions(
  originalWidth: number,
  originalHeight: number,
  maxDimensionPx: number | null,
): ExpectedDimensions {
  if (maxDimensionPx === null) {
    return { width: originalWidth, height: originalHeight };
  }
  const longestSide = Math.max(originalWidth, originalHeight);
  if (longestSide <= maxDimensionPx) {
    return { width: originalWidth, height: originalHeight };
  }
  const scale = maxDimensionPx / longestSide;
  return {
    width: Math.max(1, Math.round(originalWidth * scale)),
    height: Math.max(1, Math.round(originalHeight * scale)),
  };
}

export interface ValidateOptimizedImageInput {
  original: ImageMetadataInfo;
  profile: OptimizationProfileDefinition;
  optimizedBuffer: Buffer;
  maxPixels: number;
  timeoutSeconds?: number;
}

export async function validateOptimizedImage(
  input: ValidateOptimizedImageInput,
): Promise<ValidatedOptimizedImage> {
  if (input.optimizedBuffer.length === 0) {
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized image is empty.",
    );
  }

  let meta: Metadata;
  try {
    let instance = sharp(input.optimizedBuffer, {
      limitInputPixels: input.maxPixels,
    });
    if (input.timeoutSeconds !== undefined && input.timeoutSeconds > 0) {
      instance = instance.timeout({ seconds: input.timeoutSeconds });
    }
    meta = await instance.metadata();
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new OptimizationError(
        "OPTIMIZATION_TIMEOUT",
        "Image processing timed out.",
      );
    }
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized image could not be decoded.",
    );
  }

  if (
    meta.format !== "webp" ||
    !meta.width ||
    !meta.height ||
    meta.width <= 0 ||
    meta.height <= 0
  ) {
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized image has an invalid format or dimensions.",
    );
  }

  const expected = expectedDimensions(
    input.original.width,
    input.original.height,
    input.profile.maxDimensionPx,
  );

  if (
    Math.abs(meta.width - expected.width) > 1 ||
    Math.abs(meta.height - expected.height) > 1
  ) {
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized dimensions do not match the expected dimensions.",
    );
  }

  if (
    meta.width > input.original.width ||
    meta.height > input.original.height
  ) {
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized image was enlarged.",
    );
  }

  if (input.profile.maxDimensionPx !== null) {
    if (
      meta.width > input.profile.maxDimensionPx ||
      meta.height > input.profile.maxDimensionPx
    ) {
      throw new OptimizationError(
        "OPTIMIZATION_VALIDATION_FAILED",
        "Optimized image exceeds the profile maximum dimension.",
      );
    }
  }

  const originalRatio = input.original.width / input.original.height;
  const optimizedRatio = meta.width / meta.height;
  const ratioDifference = Math.abs(optimizedRatio - originalRatio) / originalRatio;
  if (ratioDifference > 0.02) {
    throw new OptimizationError(
      "OPTIMIZATION_VALIDATION_FAILED",
      "Optimized image aspect ratio was not preserved.",
    );
  }

  if (input.original.hasAlpha && !meta.hasAlpha) {
    throw new OptimizationError(
      "TRANSPARENCY_LOST",
      "Optimized image lost the alpha channel.",
    );
  }

  return {
    width: meta.width,
    height: meta.height,
    hasAlpha: Boolean(meta.hasAlpha),
    format: meta.format,
  };
}
