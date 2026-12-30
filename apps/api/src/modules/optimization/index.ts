export {
  createOptimizationService,
  type ExperimentalOptimizationResult,
  type OptimizationService,
  type OptimizationServiceOptions,
} from "./optimization.service.js";
export {
  getOptimizationProfile,
  resolveOptimizationProfile,
  type OptimizationProfileOverrides,
} from "./optimization.profiles.js";
export {
  expectedDimensions,
  inspectImage,
  validateOptimizedImage,
  type ExpectedDimensions,
  type InspectImageOptions,
  type ValidatedOptimizedImage,
  type ValidateOptimizedImageInput,
} from "./image-validation.js";
export {
  generateOptimizedImages,
  toOptimizedRepresentation,
  type GeneratedOptimizationImages,
  type ImageProcessorOptions,
  type ProcessedImageBytes,
} from "./image-processor.js";
export {
  calculateCompressionPercent,
  calculateSavingMetrics,
  roundPercent,
  type SavingMetrics,
} from "./optimization-metrics.js";
export {
  OptimizationError,
  type ImageMetadataInfo,
  type OptimizationInput,
  type OptimizationOutcome,
  type OptimizationProfileDefinition,
  type OptimizedRepresentation,
} from "./optimization.types.js";
