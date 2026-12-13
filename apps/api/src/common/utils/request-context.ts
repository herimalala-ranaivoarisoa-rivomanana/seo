import { UnauthorizedException } from "@nestjs/common";
import type { AuthenticatedUser, OrganizationContextInfo } from "../types/authenticated-request.js";

/**
 * Resolves the mandatory organization + user context attached by the
 * guards, failing closed when either is absent (org-scoped routes always
 * run behind OrganizationGuard, so absence means misconfiguration).
 */
export function requireContext(
  organization: OrganizationContextInfo | undefined,
  user: AuthenticatedUser | undefined,
): { organization: OrganizationContextInfo; user: AuthenticatedUser } {
  if (!organization || !user) {
    throw new UnauthorizedException("Organization context required");
  }
  return { organization, user };
}
