import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { OrganizationContextInfo } from "../types/authenticated-request.js";

/** Injects the organization context set by OrganizationGuard (id, role, permissions). */
export const CurrentOrganization = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): OrganizationContextInfo | undefined => {
    const request = ctx.switchToHttp().getRequest<{ organization?: OrganizationContextInfo }>();
    return request.organization;
  },
);
