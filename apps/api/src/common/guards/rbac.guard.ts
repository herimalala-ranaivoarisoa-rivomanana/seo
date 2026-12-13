import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PermissionName } from "@seo/types";
import { REQUIRE_PERMISSIONS_KEY } from "../decorators/require-permissions.decorator.js";
import type { OrganizationContextInfo } from "../types/authenticated-request.js";

/**
 * Pure permission check (unit-tested): every required permission must be
 * present in the caller's granted set. OWNER short-circuits because the
 * seeded OWNER role already holds all permissions — the check is kept
 * explicit so a mis-seeded OWNER still behaves correctly.
 */
export function hasAllPermissions(
  granted: readonly string[],
  required: readonly string[],
  roleName?: string,
): boolean {
  if (roleName === "OWNER") return true;
  const grantedSet = new Set(granted);
  return required.every((permission) => grantedSet.has(permission));
}

/**
 * RBAC guard: enforces `@RequirePermissions(...)` metadata against the
 * organization context attached by `OrganizationGuard` (ADR-007).
 * Routes without metadata pass; missing org context fails closed (403).
 */
@Injectable()
export class RbacGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionName[]>(REQUIRE_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<{ organization?: OrganizationContextInfo }>();
    const organization = request.organization;
    if (!organization) {
      throw new ForbiddenException("Organization context required for this operation");
    }
    if (!hasAllPermissions(organization.permissions, required, organization.roleName)) {
      throw new ForbiddenException(
        `Missing required permission(s): ${required.join(", ")}`,
      );
    }
    return true;
  }
}
