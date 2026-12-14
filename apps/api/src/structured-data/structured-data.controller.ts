import { Body, Controller, Get, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { analyzeStructuredDataSchema, type AnalyzeStructuredDataInput } from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { StructuredDataService } from "./structured-data.service.js";

/** Structured Data endpoints: per-page Schema.org validation + persisted re-analysis. */
@ApiTags("structured-data")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller("websites/:id/structured-data")
export class StructuredDataController {
  constructor(@Inject(StructuredDataService) private readonly structuredData: StructuredDataService) {}

  @Get()
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Per-page Schema.org validation (JSON-LD/Microdata/RDFa extractions from crawls)" })
  getAnalysis(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.structuredData.analyzeWebsite(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("analyze")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Re-validate stored extractions and persist verdicts" })
  analyze(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(analyzeStructuredDataSchema)) _input: AnalyzeStructuredDataInput,
  ) {
    const ctx = requireContext(organization, user);
    void _input;
    return this.structuredData.persistAnalysis(ctx.organization.id, ctx.user.userId, id);
  }
}
