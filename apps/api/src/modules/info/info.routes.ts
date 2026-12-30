import type { FastifyPluginAsync } from "fastify";
import {
  OPTIMIZATION_PROFILES,
  SERVICE_NAMES,
  UNYX_STORAGE_VERSION,
  type ServiceInfoResponse,
} from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";
import { getStorageInfo } from "../storage/storage-status.js";

export interface InfoRoutesOptions {
  config: AppConfig;
}

const profileNames = Object.keys(OPTIMIZATION_PROFILES);

const infoResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "service",
    "version",
    "environment",
    "storage",
    "limits",
    "supported_formats",
    "optimization_profiles",
  ],
  properties: {
    service: { type: "string" },
    version: { type: "string" },
    environment: {
      type: "string",
      enum: ["development", "test", "production"],
    },
    storage: {
      type: "object",
      additionalProperties: false,
      required: ["provider", "integration_status", "verified"],
      properties: {
        provider: { type: "string" },
        integration_status: {
          type: "string",
          enum: ["pending_integration", "integrated"],
        },
        verified: { type: "boolean" },
      },
    },
    limits: {
      type: "object",
      additionalProperties: false,
      required: [
        "max_upload_size_mb",
        "max_image_pixels",
        "max_processing_concurrency",
        "max_processing_queue",
        "optimization_min_saving_percent",
        "optimization_timeout_seconds",
        "signed_url_expiration_seconds",
      ],
      properties: {
        max_upload_size_mb: { type: "number" },
        max_image_pixels: { type: "number" },
        max_processing_concurrency: { type: "number" },
        max_processing_queue: { type: "number" },
        optimization_min_saving_percent: { type: "number" },
        optimization_timeout_seconds: { type: "number" },
        signed_url_expiration_seconds: { type: "number" },
      },
    },
    supported_formats: {
      type: "array",
      items: { type: "string" },
    },
    optimization_profiles: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "name",
          "max_dimension_px",
          "output_format",
          "quality",
          "lossless",
          "retention_policy",
          "generate_thumbnail",
        ],
        properties: {
          name: { type: "string" },
          max_dimension_px: { type: ["number", "null"] },
          output_format: { type: "string", enum: ["webp", "original"] },
          quality: { type: ["number", "null"] },
          lossless: { type: "boolean" },
          retention_policy: {
            type: "string",
            enum: ["OPTIMIZED_ONLY", "KEEP_ORIGINAL", "ORIGINAL_ONLY"],
          },
          generate_thumbnail: { type: "boolean" },
        },
      },
    },
  },
} as const;

export const infoRoutes: FastifyPluginAsync<InfoRoutesOptions> = async (
  app,
  options,
) => {
  app.get(
    "/api/v1/info",
    {
      schema: {
        tags: ["System"],
        summary: "Información general del servicio",
        description:
          "Devuelve información no sensible sobre el servicio, el proveedor de almacenamiento configurado, límites operativos y perfiles de optimización de solo lectura.",
        response: {
          200: infoResponseSchema,
        },
      },
    },
    async (): Promise<ServiceInfoResponse> => {
      const config = options.config;
      return {
        service: SERVICE_NAMES.api,
        version: UNYX_STORAGE_VERSION,
        environment: config.nodeEnv,
        storage: getStorageInfo(config),
        limits: {
          max_upload_size_mb: config.limits.maxUploadSizeMb,
          max_image_pixels: config.limits.maxImagePixels,
          max_processing_concurrency: config.limits.maxProcessingConcurrency,
          max_processing_queue: config.optimization.maxQueue,
          optimization_min_saving_percent:
            config.optimization.minSavingPercent,
          optimization_timeout_seconds: config.optimization.timeoutSeconds,
          signed_url_expiration_seconds:
            config.limits.signedUrlExpirationSeconds,
        },
        supported_formats: [
          "image/jpeg",
          "image/png",
          "image/webp",
          "application/pdf",
        ],
        optimization_profiles: profileNames.map((name) => {
          const profile =
            OPTIMIZATION_PROFILES[
              name as keyof typeof OPTIMIZATION_PROFILES
            ];
          return {
            name,
            max_dimension_px: profile.maxDimensionPx,
            output_format: profile.outputFormat,
            quality: profile.quality,
            lossless: profile.lossless,
            retention_policy: profile.policy,
            generate_thumbnail: profile.generateThumbnail,
          };
        }),
      };
    },
  );
};
