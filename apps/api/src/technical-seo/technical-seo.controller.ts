import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  paginationSchema,
  runAuditSchema,
  updateSeoIssueSchema,
  type PaginationInput,
  type RunAuditInput,
  type UpdateSeoIssueInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { TechnicalSeoService } from "./technical-seo.service.js";

/** Technical SEO endpoints: audit runs, score/history, issue inspector, CWV. */
@ApiTags("technical-seo")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class TechnicalSeoController {
  constructor(@Inject(TechnicalSeoService) private readonly technical: TechnicalSeoService) {}

  @Post("websites/:id/audit/run")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run the technical/on-page audit (persists SeoAudit + SeoIssue rows)" })
  runAudit(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(runAuditSchema)) input: RunAuditInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.runAudit(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("websites/:id/audit/latest")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Latest audit snapshot (score + breakdown + CWV)" })
  latestAudit(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.getLatestAudit(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("websites/:id/audits")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Audit history (cursor-paginated)" })
  listAudits(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.listAudits(ctx.organization.id, ctx.user.userId, id, query);
  }

  @Get("websites/:id/performance")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Core Web Vitals for the homepage (or ?url= same-origin page); graceful degraded state without API key" })
  performance(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("url") url?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.getPerformance(ctx.organization.id, ctx.user.userId, id, url && url.length > 0 ? url : undefined);
  }

  @Get("websites/:id/seo-issues")
  @RequirePermissions("issue:read")
  @ApiOperation({ summary: "All persisted SEO issues of a website (filters: severity, status)" })
  listIssues(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
    @Query("severity") severity?: string,
    @Query("status") status?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.listIssues(ctx.organization.id, ctx.user.userId, id, query, {
      ...(severity ? { severity } : {}),
      ...(status ? { status } : {}),
    });
  }

  @Get("seo-issues/:issueId")
  @RequirePermissions("issue:read")
  @ApiOperation({ summary: "Issue detail (proof, explanation, solution, page context)" })
  getIssue(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("issueId") issueId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.getIssueOr404(ctx.organization.id, ctx.user.userId, issueId);
  }

  @Patch("seo-issues/:issueId")
  @RequirePermissions("issue:update")
  @ApiOperation({ summary: "Update issue status workflow / assignee" })
  updateIssue(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("issueId") issueId: string,
    @Body(zodPipe(updateSeoIssueSchema)) input: UpdateSeoIssueInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.technical.updateIssue(ctx.organization.id, ctx.user.userId, issueId, input);
  }
}
