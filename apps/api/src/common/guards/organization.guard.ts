import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import type { OrganizationContextInfo } from "../types/authenticated-request.js";

/**
 * Resolves the target organization for org-scoped routes from the
 * `X-Organization-ID` header (ARCHITECTURE §4.1 contract) and verifies the
 * caller is a member. Attaches `{ id, roleName, permissions }` to the
 * request for `RbacGuard` and the tenant-context interceptor (ADR-002/007).
 * Fails closed: missing header → 403, unknown org → 404 (no existence
 * leak), non-member → 403.
 */
@Injectable()
export class OrganizationGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      params: Record<string, string>;
      user?: { userId: string };
      organization?: OrganizationContextInfo;
    }>();
    const userId = request.user?.userId;
    if (!userId) {
      throw new ForbiddenException("Authentication required before organization resolution");
    }
    const headerOrg = request.headers["x-organization-id"];
    const organizationId = typeof headerOrg === "string" && headerOrg.length > 0 ? headerOrg : undefined;
    if (!organizationId) {
      throw new ForbiddenException("Organization context missing (X-Organization-ID header required)");
    }

    const organization = await this.prisma.base.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!organization) {
      throw new NotFoundException("Organization not found");
    }
    const membership = await this.prisma.base.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: { role: { include: { permissions: true } } },
    });
    if (!membership) {
      throw new ForbiddenException("Caller is not a member of this organization");
    }
    request.organization = {
      id: organizationId,
      roleName: membership.role.name,
      permissions: membership.role.permissions.map((p) => p.name),
    };
    return true;
  }
}
