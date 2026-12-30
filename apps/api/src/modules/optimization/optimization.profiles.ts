import {
  OPTIMIZATION_PROFILES,
  type OptimizationProfileContract,
  type OptimizationProfileName,
} from "@unyx/shared";
import type { OptimizationProfileDefinition } from "./optimization.types.js";

export type OptimizationProfileOverrides = Partial<
  Record<OptimizationProfileName, Partial<OptimizationProfileContract>>
>;

function hasProfile(name: string): name is OptimizationProfileName {
  return Object.prototype.hasOwnProperty.call(OPTIMIZATION_PROFILES, name);
}

export function getOptimizationProfile(
  name: OptimizationProfileName,
  overrides?: OptimizationProfileOverrides,
): OptimizationProfileDefinition {
  const base = OPTIMIZATION_PROFILES[name] as OptimizationProfileContract;
  const override = overrides?.[name];
  return {
    name,
    ...base,
    ...(override ?? {}),
  };
}

/**
 * Resuelve el perfil según categoría y tipo real. Los PDF nunca se procesan
 * en S05: siempre ORIGINAL_ONLY. Categorías desconocidas usan ORIGINAL_ONLY.
 */
export function resolveOptimizationProfile(
  category: string,
  mimeType: string,
  overrides?: OptimizationProfileOverrides,
): OptimizationProfileDefinition {
  const profileName: OptimizationProfileName = hasProfile(category)
    ? category
    : "original";
  const profile = getOptimizationProfile(profileName, overrides);

  if (mimeType === "application/pdf") {
    return {
      ...profile,
      maxDimensionPx: null,
      outputFormat: "original",
      quality: null,
      lossless: true,
      policy: "ORIGINAL_ONLY",
      generateThumbnail: false,
      thumbnailMaxDimensionPx: null,
      thumbnailQuality: null,
    };
  }

  return profile;
}
