export const USER_ROLES = ["SUPER_ADMIN", "ADMIN", "VIEWER"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["ACTIVE", "DISABLED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const PROJECT_STATUSES = ["ACTIVE", "SUSPENDED", "ARCHIVED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_ROLES = ["OWNER", "MANAGER", "READER"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const API_KEY_STATUSES = ["ACTIVE", "REVOKED"] as const;
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number];

export const STORAGE_VISIBILITIES = ["PRIVATE", "PUBLIC"] as const;
export type StorageVisibility = (typeof STORAGE_VISIBILITIES)[number];

export const API_KEY_SCOPES = [
  "files:upload",
  "files:read",
  "files:list",
  "files:delete",
  "files:metadata",
  "files:signed-url",
  "storage:stats",
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const DEFAULT_API_KEY_SCOPES: readonly ApiKeyScope[] = [
  "files:read",
  "files:list",
  "files:metadata",
];
