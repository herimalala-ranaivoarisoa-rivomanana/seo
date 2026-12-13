import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  crawlGraphQuerySchema,
  paginationSchema,
  type CrawlGraphQueryInput,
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
import { CrawlVisualizerService } from "./crawl-visualizer.service.js";

/** Crawl Visualizer endpoints: link graph, sessions, results, issues. */
@ApiTags("crawl")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class CrawlVisualizerController {
  constructor(@Inject(CrawlVisualizerService) private readonly crawl: CrawlVisualizerService) {}

  @Get("websites/:id/crawl/graph")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Internal link graph (nodes/edges, depth cap, latest redirect chains)" })
  graph(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(crawlGraphQuerySchema)) query: CrawlGraphQueryInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawl.getGraph(ctx.organization.id, ctx.user.userId, id, {
      ...(query.maxDepth !== undefined ? { maxDepth: query.maxDepth } : {}),
      ...(query.sessionId !== undefined ? { sessionId: query.sessionId } : {}),
    });
  }

  @Get("websites/:id/crawl/sessions")
  @RequirePermissions("crawl:read")
  @ApiOperation({ summary: "Crawl sessions of a website" })
  sessions(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawl.listSessions(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("crawl-sessions/:sessionId")
  @RequirePermissions("crawl:read")
  @ApiOperation({ summary: "One crawl session with counters" })
  session(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawl.getSession(ctx.organization.id, ctx.user.userId, sessionId);
  }

  @Get("crawl-sessions/:sessionId/results")
  @RequirePermissions("crawl:read")
  @ApiOperation({ summary: "Paginated crawl results of a session (optional statusCode filter)" })
  results(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
    @Query("statusCode") statusCode?: string,
  ) {
    const ctx = requireContext(organization, user);
    const parsedStatus = statusCode !== undefined ? Number.parseInt(statusCode, 10) : Number.NaN;
    return this.crawl.listSessionResults(
      ctx.organization.id,
      ctx.user.userId,
      sessionId,
      query,
      Number.isFinite(parsedStatus) ? parsedStatus : undefined,
    );
  }

  @Get("crawl-sessions/:sessionId/issues")
  @RequirePermissions("crawl:read")
  @ApiOperation({ summary: "Paginated issues detected during a crawl session" })
  issues(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawl.listSessionIssues(ctx.organization.id, ctx.user.userId, sessionId, query);
  }
}
