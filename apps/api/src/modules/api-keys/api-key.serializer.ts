import type { ApiKey } from "@prisma/client";

export interface ApiKeyResponse {
  id: string;
  project_id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  status: ApiKey["status"];
  expires_at: Date | null;
  last_used_at: Date | null;
  created_by: string;
  rotated_from_id: string | null;
  created_at: Date;
  revoked_at: Date | null;
}

export function toApiKeyResponse(key: ApiKey): ApiKeyResponse {
  return {
    id: key.id,
    project_id: key.projectId,
    name: key.name,
    key_prefix: key.keyPrefix,
    scopes: key.scopes,
    status: key.status,
    expires_at: key.expiresAt,
    last_used_at: key.lastUsedAt,
    created_by: key.createdBy,
    rotated_from_id: key.rotatedFromId,
    created_at: key.createdAt,
    revoked_at: key.revokedAt,
  };
}
