import { performance } from "node:perf_hooks";
import type { AppConfig } from "../../config/env.js";
import {
  generateOptimizedImages,
  toOptimizedRepresentation,
  type GeneratedOptimizationImages,
  type ImageProcessorOptions,
} from "./image-processor.js";
import { calculateSavingMetrics } from "./optimization-metrics.js";
import {
  resolveOptimizationProfile,
  type OptimizationProfileOverrides,
} from "./optimization.profiles.js";
import {
  OptimizationError,
  type ImageMetadataInfo,
  type OptimizationInput,
  type OptimizationOutcome,
  type OptimizationProfileDefinition,
  type OptimizedRepresentation,
} from "./optimization.types.js";
import {
  inspectImage,
  type InspectImageOptions,
} from "./image-validation.js";

export interface OptimizationServiceOptions {
  maxPixels?: number;
  minSavingPercent?: number;
  maxConcurrency?: number;
  maxQueue?: number;
  timeoutSeconds?: number;
  profileOverrides?: OptimizationProfileOverrides;
  inspect?: (
    filePath: string,
    options: InspectImageOptions,
  ) => Promise<ImageMetadataInfo>;
  generate?: (
    inputPath: string,
    original: ImageMetadataInfo,
    profile: OptimizationProfileDefinition,
    options: ImageProcessorOptions,
  ) => Promise<GeneratedOptimizationImages>;
}

export interface ExperimentalOptimizationResult {
  profile: OptimizationProfileDefinition;
  original: ImageMetadataInfo;
  optimized: OptimizedRepresentation;
  thumbnail: OptimizedRepresentation | null;
  compressionPercent: number;
  savingBytes: number;
  processingTimeMs: number;
}

export interface OptimizationService {
  optimize(input: OptimizationInput): Promise<OptimizationOutcome>;
  optimizeExperimental(
    input: OptimizationInput,
    profile: OptimizationProfileDefinition,
  ): Promise<ExperimentalOptimizationResult>;
}

const VALIDATION_CODES = new Set([
  "INVALID_IMAGE",
  "IMAGE_TOO_LARGE",
  "ANIMATED_IMAGE_UNSUPPORTED",
]);

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly maxConcurrency: number,
    private readonly maxQueue: number,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < this.maxConcurrency) {
      this.active += 1;
    } else {
      if (this.queue.length >= this.maxQueue) {
        throw new OptimizationError(
          "OPTIMIZATION_QUEUE_FULL",
          "Image optimization queue is full.",
        );
      }
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }

    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) {
        this.active += 1;
        next();
      }
    }
  }
}

function originalPrimaryOutcome(
  input: OptimizationInput,
  profile: OptimizationOutcome["profile"],
  status: OptimizationOutcome["status"],
  original: ImageMetadataInfo | null,
  fields: {
    compressionPercent: number | null;
    processingTimeMs: number | null;
    errorCode: string | null;
    errorMessage: string | null;
  },
): OptimizationOutcome {
  return {
    profile,
    policy: profile.policy,
    status,
    original,
    originalMimeType: input.mimeType,
    originalExtension: input.extension,
    originalSizeBytes: input.sizeBytes,
    originalSha256: input.sha256,
    primary: "ORIGINAL",
    originalRetained: true,
    primaryMimeType: input.mimeType,
    primaryExtension: input.extension,
    primarySizeBytes: input.sizeBytes,
    primarySha256: input.sha256,
    primaryWidth: original?.width ?? null,
    primaryHeight: original?.height ?? null,
    optimized: null,
    thumbnail: null,
    physicalStoredBytes: input.sizeBytes,
    ...fields,
  };
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

export function createOptimizationService(
  config: AppConfig,
  options: OptimizationServiceOptions = {},
): OptimizationService {
  const maxPixels = options.maxPixels ?? config.limits.maxImagePixels;
  const minSavingPercent =
    options.minSavingPercent ?? config.optimization.minSavingPercent;
  const maxConcurrency = Math.max(
    1,
    options.maxConcurrency ?? config.limits.maxProcessingConcurrency,
  );
  const maxQueue = Math.max(0, options.maxQueue ?? config.optimization.maxQueue);
  const timeoutSeconds =
    options.timeoutSeconds ?? config.optimization.timeoutSeconds;
  const inspect = options.inspect ?? inspectImage;
  const generate = options.generate ?? generateOptimizedImages;
  const semaphore = new Semaphore(maxConcurrency, maxQueue);

  const inspectOptions = { maxPixels, timeoutSeconds };
  const processorOptions = { maxPixels, timeoutSeconds };

  return {
    async optimize(input) {
      const profile = resolveOptimizationProfile(
        input.category,
        input.mimeType,
        options.profileOverrides,
      );

      if (
        input.mimeType === "application/pdf" ||
        profile.outputFormat === "original" ||
        profile.policy === "ORIGINAL_ONLY"
      ) {
        let original: ImageMetadataInfo | null = null;
        if (input.mimeType !== "application/pdf") {
          original = await inspect(input.inputPath, inspectOptions);
        }
        return originalPrimaryOutcome(input, profile, "NOT_REQUIRED", original, {
          compressionPercent: null,
          processingTimeMs: null,
          errorCode: null,
          errorMessage: null,
        });
      }

      const startedAt = performance.now();
      let original: ImageMetadataInfo;
      try {
        original = await inspect(input.inputPath, inspectOptions);
      } catch (error) {
        if (
          error instanceof OptimizationError &&
          VALIDATION_CODES.has(error.code)
        ) {
          throw error;
        }
        const optimizationError =
          error instanceof OptimizationError
            ? error
            : new OptimizationError(
                "IMAGE_PROCESSING_FAILED",
                "Image processing failed.",
              );
        return originalPrimaryOutcome(
          input,
          profile,
          "FALLBACK_ORIGINAL",
          null,
          {
            compressionPercent: null,
            processingTimeMs: elapsedMs(startedAt),
            errorCode: optimizationError.code,
            errorMessage: optimizationError.message.slice(0, 300),
          },
        );
      }

      try {
        const generated = await semaphore.run(() =>
          generate(input.inputPath, original, profile, processorOptions),
        );
        const processingTimeMs = elapsedMs(startedAt);
        const saving = calculateSavingMetrics(
          input.sizeBytes,
          generated.optimized.buffer.length,
          minSavingPercent,
        );

        if (!saving.beneficial) {
          return originalPrimaryOutcome(
            input,
            profile,
            "SKIPPED_NO_BENEFIT",
            original,
            {
              compressionPercent: saving.compressionPercent,
              processingTimeMs,
              errorCode: null,
              errorMessage: null,
            },
          );
        }

        const optimized = toOptimizedRepresentation(
          generated.optimized,
          profile,
          "OPTIMIZED",
        );
        const thumbnail = generated.thumbnail
          ? toOptimizedRepresentation(generated.thumbnail, profile, "THUMBNAIL")
          : null;
        const originalRetained = profile.policy === "KEEP_ORIGINAL";
        const physicalStoredBytes =
          optimized.sizeBytes +
          (originalRetained ? input.sizeBytes : 0) +
          (thumbnail?.sizeBytes ?? 0);

        return {
          profile,
          policy: profile.policy,
          status: "OPTIMIZED",
          original,
          originalMimeType: input.mimeType,
          originalExtension: input.extension,
          originalSizeBytes: input.sizeBytes,
          originalSha256: input.sha256,
          primary: "OPTIMIZED",
          originalRetained,
          primaryMimeType: optimized.mimeType,
          primaryExtension: optimized.extension,
          primarySizeBytes: optimized.sizeBytes,
          primarySha256: optimized.sha256,
          primaryWidth: optimized.width,
          primaryHeight: optimized.height,
          optimized,
          thumbnail,
          physicalStoredBytes,
          compressionPercent: saving.compressionPercent,
          processingTimeMs,
          errorCode: null,
          errorMessage: null,
        };
      } catch (error) {
        if (
          error instanceof OptimizationError &&
          error.code === "OPTIMIZATION_QUEUE_FULL"
        ) {
          throw error;
        }
        const optimizationError =
          error instanceof OptimizationError
            ? error
            : new OptimizationError(
                "IMAGE_PROCESSING_FAILED",
                "Image processing failed.",
              );

        return originalPrimaryOutcome(
          input,
          profile,
          "FALLBACK_ORIGINAL",
          original,
          {
            compressionPercent: null,
            processingTimeMs: elapsedMs(startedAt),
            errorCode: optimizationError.code,
            errorMessage: optimizationError.message.slice(0, 300),
          },
        );
      }
    },

    async optimizeExperimental(input, profile) {
      if (input.mimeType === "application/pdf") {
        throw new OptimizationError(
          "UNSUPPORTED_MEDIA_TYPE",
          "Only images are supported by the optimization lab.",
        );
      }

      const startedAt = performance.now();
      const original = await inspect(input.inputPath, inspectOptions);
      const generated = await semaphore.run(() =>
        generate(input.inputPath, original, profile, processorOptions),
      );
      const processingTimeMs = elapsedMs(startedAt);
      const optimized = toOptimizedRepresentation(
        generated.optimized,
        profile,
        "OPTIMIZED",
      );
      const thumbnail = generated.thumbnail
        ? toOptimizedRepresentation(generated.thumbnail, profile, "THUMBNAIL")
        : null;
      const saving = calculateSavingMetrics(
        input.sizeBytes,
        optimized.sizeBytes,
        0,
      );

      return {
        profile,
        original,
        optimized,
        thumbnail,
        compressionPercent: saving.compressionPercent,
        savingBytes: input.sizeBytes - optimized.sizeBytes,
        processingTimeMs,
      };
    },
  };
}
