import {
  Body,
  Controller,
  Delete,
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
  createReportScheduleSchema,
  generateReportSchema,
  paginationSchema,
  updateReportScheduleSchema,
  type CreateReportScheduleInput,
  type GenerateReportInput,
  type PaginationInput,
  type UpdateReportScheduleInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { ReportsService } from "./reports.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Reports endpoints: on-demand generation, scheduled reports, secure downloads. */
@ApiTags("reports")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Post("websites/:id/reports/generate")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("report:create")
  @ApiOperation({ summary: "Generate on-demand report(s) in PDF/CSV/XLSX (202 + Report rows)" })
  generate(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(generateReportSchema)) input: GenerateReportInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.generateOnDemand(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("websites/:id/reports")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "List reports for a website (cursor-paginated)" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.listReports(ctx.organization.id, ctx.user.userId, id, query);
  }

  @Get("reports/:reportId/download")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "Presigned MinIO/S3 download URL for a completed report" })
  download(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("reportId") reportId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.downloadUrl(ctx.organization.id, ctx.user.userId, reportId);
  }

  @RequireQuota("scheduledReports")
  @Post("projects/:projectId/report-schedules")
  @RequirePermissions("report:create")
  @ApiOperation({ summary: "Create a scheduled report (daily/weekly/monthly via BullMQ repeatable job)" })
  createSchedule(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createReportScheduleSchema)) input: CreateReportScheduleInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.createSchedule(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("projects/:projectId/report-schedules")
  @RequirePermissions("report:read")
  @ApiOperation({ summary: "List report schedules of a project" })
  listSchedules(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.listSchedules(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Patch("report-schedules/:id")
  @RequirePermissions("report:create")
  @ApiOperation({ summary: "Update a schedule (pausing removes its repeatable job)" })
  updateSchedule(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateReportScheduleSchema)) input: UpdateReportScheduleInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.reports.updateSchedule(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("report-schedules/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("report:create")
  @ApiOperation({ summary: "Delete a report schedule and its repeatable job" })
  async removeSchedule(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.reports.removeSchedule(ctx.organization.id, ctx.user.userId, id);
  }
}
