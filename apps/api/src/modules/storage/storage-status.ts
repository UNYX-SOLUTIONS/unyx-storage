import type { ServiceInfoResponse } from "@unyx/shared";
import type { AppConfig } from "../../config/env.js";

export function getStorageInfo(
  config: AppConfig,
): ServiceInfoResponse["storage"] {
  return {
    provider: config.storage.provider,
    integration_status: "integrated",
    verified: true,
  };
}
