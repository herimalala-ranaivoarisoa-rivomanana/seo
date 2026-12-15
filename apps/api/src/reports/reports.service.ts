import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { runWithTenant } from "@seo/prisma";
import type { CursorPagination } from "@seo/types";
import type {
  CreateReportScheduleInput,
  GenerateReportInput,
  UpdateReportScheduleInput,
} from "@seo/validators";
import { AnalyticsService, resolveRange } from "../analytics/analytics.service.js";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { reportToCsv, reportToPdf, reportToXlsx, type ReportData } from "./exporters.js";
import { ReportsQueueService, type ReportJobData } from "./reports-queue.service.js";
import { StorageService } from "./storage.service.js";

export const FREQUENCY_CRON: Record<string, string> = {
  DAILY: "0 6 * * *",
  WEEKLY: "0 6 * * 1",
  MONTHLY: "0 6 1 * *",
};

const FORMAT_CONTENT_TYPES: Record<string, string> = {
  PDF: "application/pdf",
  CSV: "text/csv; charset=utf-8",
  XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Reporting engine (Module 5): on-demand + scheduled (BullMQ repeatable)
 * SEO performance reports exported to PDF/CSV/XLSX in MinIO/S3 with
 * presigned downloads. Scheduling lives in the BullMQ `report` queue
 * (repeatable jobs); generation runs in the API-hosted processor worker.
 */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ReportsQueueService) private readonly queue: ReportsQueueService,
  ) {
    this.queue.setProcessor((data) => this.processJob(data));
  }

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  /** Aggregates the report payload (GSC series/tables, GA4 totals, audit score, anomalies). */
  async buildData(
    organizationId: string,
    actorId: string,
    websiteId: string,
    range: { from: string; to: string },
  ): Promise<ReportData> {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const [seriesResult, queries, pages, ga4, latestAudit, anomalyCount] = await Promise.all([
      this.analytics.dailySeries(organizationId, actorId, websiteId, range),
      this.analytics.topQueries(organizationId, actorId, websiteId, range),
      this.analytics.topPages(organizationId, actorId, websiteId, range),
      this.analytics.ga4Overview(organizationId, actorId, websiteId, range).catch(() => null),
      this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.seoAudit.findFirst({
          where: { websiteId },
          select: { score: true },
          orderBy: { completedAt: "desc" },
        }),
      ),
      this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.seoIssue.count({
          where: { websiteId, status: "OPEN", type: { startsWith: "ANOMALY_" } },
        }),
      ),
    ]);
    return {
      websiteUrl: website.url,
      from: range.from,
      to: range.to,
      generatedAt: new Date().toISOString(),
      totals: seriesResult.totals,
      series: seriesResult.series,
      topQueries: queries.queries,
      topPages: pages.pages.map((p) => ({ pageUrl: p.pageUrl, clicks: p.clicks, impressions: p.impressions, ctr: p.ctr, position: p.position })),
      ga4: ga4 && ga4.synced ? ga4.totals : null,
      latestAuditScore: latestAudit?.score ?? null,
      openAnomalyCount: anomalyCount,
    };
  }

  /** Creates one Report row per requested format and enqueues generation jobs. */
  async generateOnDemand(
    organizationId: string,
    actorId: string,
    websiteId: string,
    input: GenerateReportInput,
  ) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const range = resolveRange(input.from, input.to);
    const reports = [];
    for (const format of input.formats) {
      const report = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.report.create({
          data: {
            organizationId,
            name: input.name ?? `SEO Report ${range.from} → ${range.to} (${format})`,
            type: "CUSTOM",
            format: [format],
            config: { websiteId, projectId: website.projectId, from: range.from, to: range.to },
            status: "PENDING",
          },
        }),
      );
      await this.queue.enqueue({
        organizationId,
        actorId,
        reportId: report.id,
        websiteId,
        projectId: website.projectId,
        from: range.from,
        to: range.to,
        formats: [format],
        idempotencyKey: `report-${report.id}`,
      });
      reports.push(report);
    }
    return { reports };
  }

  /** BullMQ processor entry (on-demand single report or scheduled fan-out). */
  async processJob(data: ReportJobData): Promise<Record<string, unknown>> {
    return runWithTenant(
      { organizationId: data.organizationId, actorId: data.actorId ?? null },
      async () => {
        if (data.reportId) {
          await this.generateSingle(data.reportId, data);
          return { reportId: data.reportId, status: "processed" };
        }
        // Scheduled run: materialize one Report per format, then generate each.
        const createdIds: string[] = [];
        for (const format of data.formats) {
          const report = await this.prisma.tenant.report.create({
            data: {
              organizationId: data.organizationId,
              name: `${data.name ?? "Scheduled SEO Report"} (${format})`,
              type: (data.frequency ?? "CUSTOM") as never,
              format: [format as never],
              config: { websiteId: data.websiteId, projectId: data.projectId, from: data.from, to: data.to, scheduleId: data.scheduleId },
              status: "PENDING",
            },
          });
          createdIds.push(report.id);
          await this.generateSingle(report.id, data);
        }
        return { scheduleId: data.scheduleId, reports: createdIds };
      },
    );
  }

  private async generateSingle(reportId: string, job: ReportJobData): Promise<void> {
    const report = await this.prisma.tenant.report.findFirst({ where: { id: reportId } });
    if (!report) throw new Error(`Report ${reportId} not found`);
    const config = (report.config ?? {}) as { websiteId?: string; from?: string; to?: string };
    const websiteId = config.websiteId ?? job.websiteId;
    const range = resolveRange(config.from, config.to);
    const format = (report.format?.[0] ?? "PDF") as string;
    await this.prisma.tenant.report.update({ where: { id: reportId }, data: { status: "GENERATING" } });
    try {
      const data = await this.buildData(job.organizationId, job.actorId ?? report.organizationId, websiteId, range);
      const buffer =
        format === "CSV" ? Buffer.from(reportToCsv(data), "utf8") : format === "XLSX" ? await reportToXlsx(data) : await reportToPdf(data);
      const ext = format.toLowerCase();
      const key = `reports/${job.organizationId}/${reportId}/report.${ext}`;
      await this.storage.putObject(key, buffer, FORMAT_CONTENT_TYPES[format] ?? "application/octet-stream");
      await this.prisma.tenant.report.update({
        where: { id: reportId },
        data: { status: "COMPLETED", fileUrl: key, generatedAt: new Date() },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`report ${reportId} generation failed: ${message}`);
      await this.prisma.tenant.report
        .update({
          where: { id: reportId },
          data: { status: "FAILED", config: { ...(report.config as object), error: message } as never },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  async listReports(organizationId: string, actorId: string, websiteId: string, pagination: CursorPagination) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.report.findMany({
        where: { config: { path: ["websiteId"], equals: websiteId } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async downloadUrl(organizationId: string, actorId: string, reportId: string) {
    const report = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.report.findFirst({ where: { id: reportId } }),
    );
    if (!report) throw new NotFoundException("Report not found");
    if (report.status !== "COMPLETED" || !report.fileUrl) {
      throw new BadRequestException(`Report is not ready yet (status: ${report.status})`);
    }
    const ext = (report.format?.[0] ?? "pdf").toLowerCase();
    const url = await this.storage.presignDownload(report.fileUrl, `${report.name.replace(/[^\w.-]+/g, "-")}.${ext}`);
    return { url, expiresInSeconds: 3_600, format: report.format?.[0] ?? null, fileName: `${report.name}.${ext}` };
  }

  // ── schedules ─────────────────────────────────────────────────────────────

  private async registerSchedule(
    organizationId: string,
    actorId: string,
    schedule: { id: string; name: string; frequency: string; formats: string[]; websiteId: string; projectId: string; config: unknown },
  ): Promise<string> {
    const days = ((schedule.config as Record<string, unknown> | null)?.["days"] as number | undefined) ?? 28;
    const to = new Date();
    to.setUTCDate(to.getUTCDate() - 1);
    const from = new Date(to);
    from.setUTCDate(from.getUTCDate() - (days - 1));
    const pattern = FREQUENCY_CRON[schedule.frequency] ?? FREQUENCY_CRON["WEEKLY"] as string;
    return this.queue.enqueueRepeating(schedule.id, pattern, {
      organizationId,
      actorId,
      scheduleId: schedule.id,
      websiteId: schedule.websiteId,
      projectId: schedule.projectId,
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      formats: schedule.formats,
      name: schedule.name,
      frequency: schedule.frequency,
    });
  }

  async createSchedule(
    organizationId: string,
    actorId: string,
    projectId: string,
    input: CreateReportScheduleInput,
  ) {
    const website = await this.assertWebsite(organizationId, actorId, input.websiteId);
    if (website.projectId !== projectId) {
      throw new BadRequestException("websiteId does not belong to this project");
    }
    const schedule = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.create({
        data: {
          organizationId,
          projectId,
          websiteId: input.websiteId,
          name: input.name,
          frequency: input.frequency,
          formats: input.formats,
          isActive: true,
          config: { days: input.days },
        },
      }),
    );
    const repeatJobKey = await this.registerSchedule(organizationId, actorId, {
      ...schedule,
      formats: schedule.formats as unknown as string[],
    });
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.update({
        where: { id: schedule.id },
        data: { config: { days: input.days, repeatJobKey } as never },
      }),
    );
  }

  async listSchedules(organizationId: string, actorId: string, projectId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.findMany({
        where: { projectId },
        include: { website: { select: { id: true, url: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
  }

  async updateSchedule(organizationId: string, actorId: string, scheduleId: string, input: UpdateReportScheduleInput) {
    const existing = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.findFirst({ where: { id: scheduleId } }),
    );
    if (!existing) throw new NotFoundException("Report schedule not found");
    const oldKey = ((existing.config ?? {}) as Record<string, unknown>)["repeatJobKey"] as string | undefined;
    if (oldKey) await this.queue.removeRepeating(oldKey);

    const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.update({
        where: { id: scheduleId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
          ...(input.formats !== undefined ? { formats: input.formats } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      }),
    );
    if (updated.isActive) {
      const key = await this.registerSchedule(organizationId, actorId, {
        ...updated,
        formats: updated.formats as unknown as string[],
      });
      return this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.reportSchedule.update({
          where: { id: scheduleId },
          data: { config: { ...((updated.config ?? {}) as object), repeatJobKey: key } as never },
        }),
      );
    }
    return updated;
  }

  async removeSchedule(organizationId: string, actorId: string, scheduleId: string): Promise<void> {
    const existing = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.findFirst({ where: { id: scheduleId }, select: { id: true, config: true } }),
    );
    if (!existing) throw new NotFoundException("Report schedule not found");
    const key = ((existing.config ?? {}) as Record<string, unknown>)["repeatJobKey"] as string | undefined;
    if (key) await this.queue.removeRepeating(key);
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.reportSchedule.delete({ where: { id: scheduleId } }),
    );
  }
}
