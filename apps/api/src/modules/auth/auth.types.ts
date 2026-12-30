import type {
  Project,
  ProjectMemberRole,
  UserRole,
} from "@prisma/client";

export interface AuthContext {
  actorType: "USER";
  actorId: string;
  userId: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface ApiKeyContext {
  actorType: "API_KEY";
  actorId: string;
  apiKeyId: string;
  projectId: string;
  keyPrefix: string;
  scopes: string[];
}

export interface SecurityContext {
  actorType: "USER" | "API_KEY";
  actorId: string;
  projectId?: string;
  userRole?: UserRole;
  projectRole?: ProjectMemberRole;
  scopes: string[];
}

export interface ProjectAccess {
  project: Project;
  projectRole: ProjectMemberRole;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
    apiKeyAuth?: ApiKeyContext;
    securityContext?: SecurityContext;
    projectAccess?: ProjectAccess;
  }
}

export interface AccessTokenPayload {
  sub: string;
  typ: "access";
  ver: number;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string | string[];
}
