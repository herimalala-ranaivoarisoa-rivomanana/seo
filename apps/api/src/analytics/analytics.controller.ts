import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
  runAnomalyDetectionSchema,
  type PaginationInput,
  type RunAnomalyDetectionInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { AnalyticsService, resolveRange } from "./analytics.service.js";

/** Analytics endpoints: GSC series/tables/comparison, GA4 overview, anomaly detection, notifications. */
@ApiTags("analytics")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get("websites/:id/analytics/search-performance")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Daily GSC time series (?from=&to=, defaults last 28d)" })
  searchPerformance(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.dailySeries(ctx.organization.id, ctx.user.userId, id, resolveRange(from, to));
  }

  @Get("websites/:id/analytics/queries")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Top queries aggregated over the range (?from=&to=&search=)" })
  queries(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("search") search?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.topQueries(ctx.organization.id, ctx.user.userId, id, resolveRange(from, to), search && search.length > 0 ? search : undefined);
  }

  @Get("websites/:id/analytics/pages")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Top pages aggregated over the range" })
  pages(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.topPages(ctx.organization.id, ctx.user.userId, id, resolveRange(from, to));
  }

  @Get("websites/:id/analytics/comparison")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Period-over-period comparison: winners/losers, emerging queries, striking distance, cannibalization" })
  comparison(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("previousFrom") previousFrom?: string,
    @Query("previousTo") previousTo?: string,
  ) {
    const ctx = requireContext(organization, user);
    const current = resolveRange(from, to);
    let previous: { from: string; to: string };
    if (previousFrom || previousTo) {
      if (!previousFrom || !previousTo) {
        throw new BadRequestException("previousFrom and previousTo must be provided together");
      }
      previous = resolveRange(previousFrom, previousTo);
    } else {
      // Equal-length window immediately before the current range.
      const start = new Date(`${current.from}T00:00:00.000Z`);
      const lengthDays = Math.round((new Date(`${current.to}T00:00:00.000Z`).getTime() - start.getTime()) / 86_400_000) + 1;
      const prevEnd = new Date(start);
      prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
      const prevStart = new Date(prevEnd);
      prevStart.setUTCDate(prevStart.getUTCDate() - (lengthDays - 1));
      previous = { from: prevStart.toISOString().slice(0, 10), to: prevEnd.toISOString().slice(0, 10) };
    }
    return this.analytics.comparison(ctx.organization.id, ctx.user.userId, id, current, previous);
  }

  @Get("websites/:id/analytics/ga4")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "GA4 organic overview: totals, daily series, top landing pages by conversions" })
  ga4(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.ga4Overview(ctx.organization.id, ctx.user.userId, id, resolveRange(from, to));
  }

  @Post("websites/:id/analytics/anomalies/detect")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run explainable anomaly detection (persists SeoIssue alerts + Notifications)" })
  detectAnomalies(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(runAnomalyDetectionSchema)) input: RunAnomalyDetectionInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.detectAnomalies(ctx.organization.id, ctx.user.userId, id, input.days ?? 28);
  }

  @Get("websites/:id/analytics/anomalies")
  @RequirePermissions("issue:read")
  @ApiOperation({ summary: "Open anomaly alerts feed for a website" })
  listAnomalies(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.listAnomalies(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("notifications")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Caller's notifications (personal + org broadcasts)" })
  listNotifications(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.listNotifications(ctx.organization.id, ctx.user.userId, query);
  }

  @Patch("notifications/:id/read")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Mark a notification as read" })
  markRead(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.analytics.markNotificationRead(ctx.organization.id, ctx.user.userId, id);
  }
}
