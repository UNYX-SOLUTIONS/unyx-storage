import type { Project, ProjectMember, User } from "@prisma/client";
import { serializeBigInt } from "../../utils/bigint.js";
import { toSafeUser, type SafeUser } from "../users/user.serializer.js";

export interface ProjectResponse {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  status: Project["status"];
  storage_prefix: string;
  storage_quota_bytes: string | null;
  max_file_size_bytes: string;
  allowed_mime_types: string[];
  default_visibility: Project["defaultVisibility"];
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}

export interface ProjectMemberResponse {
  id: string;
  project_id: string;
  user_id: string;
  role: ProjectMember["role"];
  created_at: Date;
  user: SafeUser;
}

export function toProjectResponse(project: Project): ProjectResponse {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    status: project.status,
    storage_prefix: project.storagePrefix,
    storage_quota_bytes: serializeBigInt(project.storageQuotaBytes),
    max_file_size_bytes: project.maxFileSizeBytes.toString(),
    allowed_mime_types: project.allowedMimeTypes,
    default_visibility: project.defaultVisibility,
    created_at: project.createdAt,
    updated_at: project.updatedAt,
    archived_at: project.archivedAt,
  };
}

export function toProjectMemberResponse(
  member: ProjectMember & { user: User },
): ProjectMemberResponse {
  return {
    id: member.id,
    project_id: member.projectId,
    user_id: member.userId,
    role: member.role,
    created_at: member.createdAt,
    user: toSafeUser(member.user),
  };
}
