import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { AeoService } from "./aeo.service.js";

/** AEO analyzer endpoints: live evaluation + persisted audit runs. */
@ApiTags("aeo")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller("websites/:id/aeo")
export class AeoController {
  constructor(@Inject(AeoService) private readonly aeo: AeoService) {}

  @Get()
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Live AEO readiness evaluation per page (internal heuristic scores)" })
  overview(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.aeo.overview(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("audit")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run AEO audit (persists ContentAnalysis scores + AEO_* SeoIssue rows)" })
  runAudit(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.aeo.runAudit(ctx.organization.id, ctx.user.userId, id);
  }
}
