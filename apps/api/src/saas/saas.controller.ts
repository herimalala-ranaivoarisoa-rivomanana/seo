import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { SaasService } from "./saas.service.js";

/** SaaS SEO endpoints: overview/gaps, audit, intent-to-conversion matrix. */
@ApiTags("saas-seo")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class SaasController {
  constructor(@Inject(SaasService) private readonly saas: SaasService) {}

  @Get("websites/:id/saas/overview")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "SaaS page-type distribution + structural gaps (pricing/comparison/…)" })
  overview(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.saas.overview(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("websites/:id/saas/audit")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run SaaS audit (persists page types + SAAS_* issues: gaps, mismatches, cannibalization)" })
  runAudit(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.saas.runAudit(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("projects/:projectId/intent-map")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Keyword → Intent → Target Page → Conversion Goal matrix with mismatches & cannibalization" })
  intentMap(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.saas.intentMap(ctx.organization.id, ctx.user.userId, projectId);
  }
}
