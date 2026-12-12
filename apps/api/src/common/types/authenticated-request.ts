/** Authenticated principal attached by JwtAuthGuard. */
export interface AuthenticatedUser {
  userId: string;
  sessionId?: string;
}

/** Organization context attached by OrganizationGuard (membership + RBAC). */
export interface OrganizationContextInfo {
  id: string;
  roleName: string;
  permissions: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      organization?: OrganizationContextInfo;
      requestId?: string;
    }
  }
}

export {};
