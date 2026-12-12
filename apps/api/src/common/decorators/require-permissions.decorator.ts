import { SetMetadata } from "@nestjs/common";
import type { PermissionName } from "@seo/types";

/** Metadata key read by RbacGuard. */
export const REQUIRE_PERMISSIONS_KEY = "requirePermissions";

/**
 * Declares the permissions a route requires, e.g.
 * `@RequirePermissions("member:invite")`. Checked by `RbacGuard` against
 * the caller's organization role (ADR-007).
 */
export const RequirePermissions = (...permissions: PermissionName[]) =>
  SetMetadata(REQUIRE_PERMISSIONS_KEY, permissions);
