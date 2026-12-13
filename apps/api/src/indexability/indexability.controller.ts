import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  analyzeIndexabilitySchema,
  paginationSchema,
  type AnalyzeIndexabilityInput,
  type PaginationInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { IndexabilityService } from "./indexability.service.js";

/** Indexability Analyzer endpoints: live evaluation, persisted analysis, issue history. */
@ApiTags("indexability")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller("websites/:id/indexability")
export class IndexabilityController {
  constructor(@Inject(IndexabilityService) private readonly indexability: IndexabilityService) {}

  @Get()
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Live indexability evaluation per page (noindex, canonical, orphan, redirects, raw vs rendered)" })
  evaluate(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("crawlSessionId") crawlSessionId?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.indexability.evaluate(
      ctx.organization.id,
      ctx.user.userId,
      id,
      crawlSessionId && crawlSessionId.length > 0 ? crawlSessionId : undefined,
    );
  }

  @Post("analyze")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run the analyzer and persist findings as SeoIssue rows (idempotent)" })
  analyze(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(analyzeIndexabilitySchema)) input: AnalyzeIndexabilityInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.indexability.analyze(
      ctx.organization.id,
      ctx.user.userId,
      id,
      input.crawlSessionId,
    );
  }

  @Get("issues")
  @RequirePermissions("issue:read")
  @ApiOperation({ summary: "Persisted indexability issues (cursor-paginated)" })
  issues(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.indexability.listIssues(ctx.organization.id, ctx.user.userId, id, query);
  }
}
