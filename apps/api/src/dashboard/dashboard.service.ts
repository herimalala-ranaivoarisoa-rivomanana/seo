import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * Executive Global Dashboard aggregation (Module 7): organization-wide
 * metrics from live tenant rows only. Every source carries an explicit
 * `synced` flag — disconnected/unconfigured sources are labeled as such
 * (demo state) and never filled with fabricated numbers.
 */
@Injectable()
export class DashboardService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getExecutive(organizationId: string, actorId: string) {
    const windowEnd = new Date();
    windowEnd.setUTCHours(0, 0, 0, 0);
    const windowStart = new Date(windowEnd.getTime() - 27 * 86_400_000);

    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const tenant = this.prisma.tenant;
      const [
        organization,
        websitesCount,
        projectsCount,
        latestAudits,
        searchRows,
        ga4Rows,
        openIssueGroups,
        aiDaily,
        topRecommendations,
        recentAgentActivity,
      ] = await Promise.all([
        tenant.organization.findFirst({ where: { id: organizationId }, select: { plan: true, name: true } }),
        tenant.website.count({ where: { deletedAt: null } }),
        tenant.project.count(),
        tenant.seoAudit.findMany({
          orderBy: { completedAt: "desc" },
          select: { websiteId: true, score: true },
          take: 200,
        }),
        tenant.searchPerformance.findMany({
          where: { date: { gte: windowStart, lte: windowEnd } },
          select: { clicks: true, impressions: true, ctr: true, position: true },
          take: 5_000,
        }),
        tenant.ga4TrafficDaily.findMany({
          where: { date: { gte: windowStart, lte: windowEnd } },
          select: { sessions: true, users: true, conversions: true, totalRevenue: true },
          take: 5_000,
        }),
        tenant.seoIssue.groupBy({
          by: ["severity"],
          where: { status: "OPEN" },
          _count: { _all: true },
        }),
        tenant.aiVisibilityResult.findMany({
          orderBy: { date: "desc" },
          select: { date: true, visibilityScore: true },
          take: 90,
        }),
        tenant.recommendation.findMany({
          where: { status: "PENDING" },
          orderBy: [{ impactScore: "desc" }, { createdAt: "desc" }],
          take: 5,
          select: {
            id: true, title: true, type: true, priority: true,
            impactScore: true, effortScore: true, projectId: true, websiteId: true,
            project: { select: { id: true, name: true } },
          },
        }),
        tenant.agentExecution.findMany({
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true, status: true, costUsd: true, createdAt: true,
            agent: { select: { id: true, name: true, type: true } },
          },
        }),
      ]);

      // Latest audit score per website → organization average.
      const latestByWebsite = new Map<string, number>();
      for (const audit of latestAudits) {
        if (!latestByWebsite.has(audit.websiteId)) latestByWebsite.set(audit.websiteId, audit.score);
      }
      const scores = [...latestByWebsite.values()];
      const avgSeoHealth = scores.length > 0
        ? Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length)
        : null;

      const clicks = searchRows.reduce((s, r) => s + r.clicks, 0);
      const impressions = searchRows.reduce((s, r) => s + r.impressions, 0);
      const avgCtr = impressions > 0
        ? Number((searchRows.reduce((s, r) => s + r.ctr * r.impressions, 0) / impressions).toFixed(4))
        : 0;
      const avgPosition = impressions > 0
        ? Number((searchRows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions).toFixed(2))
        : 0;

      const ga4Totals = ga4Rows.reduce(
        (acc, r) => ({
          sessions: acc.sessions + r.sessions,
          users: acc.users + r.users,
          conversions: acc.conversions + r.conversions,
          totalRevenue: acc.totalRevenue + r.totalRevenue,
        }),
        { sessions: 0, users: 0, conversions: 0, totalRevenue: 0 },
      );

      const issuesBySeverity: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
      let openIssuesTotal = 0;
      for (const group of openIssueGroups) {
        issuesBySeverity[group.severity] = group._count._all;
        openIssuesTotal += group._count._all;
      }

      let aiVisibilityScore: number | null = null;
      if (aiDaily.length > 0) {
        const latestDate = aiDaily[0]?.date.toISOString() ?? "";
        const latestRows = aiDaily.filter((r) => r.date.toISOString() === latestDate);
        aiVisibilityScore = Number(
          (latestRows.reduce((s, r) => s + r.visibilityScore, 0) / Math.max(latestRows.length, 1)).toFixed(1),
        );
      }

      const sources = {
        technicalAudits: { synced: scores.length > 0, auditedWebsites: scores.length },
        searchConsole: { synced: searchRows.length > 0 },
        ga4: { synced: ga4Rows.length > 0 },
        aiVisibility: { synced: aiDaily.length > 0 },
      };
      const anySynced = Object.values(sources).some((s) => s.synced);

      return {
        organization: { name: organization?.name ?? null, plan: organization?.plan ?? "FREE" },
        totals: { websites: websitesCount, projects: projectsCount },
        seoHealth: { averageScore: avgSeoHealth, source: "latest technical audit per website" },
        organic28d: {
          windowDays: 28,
          clicks,
          impressions,
          ctr: avgCtr,
          position: avgPosition,
          ga4: ga4Totals,
        },
        openIssues: { total: openIssuesTotal, bySeverity: issuesBySeverity },
        aiVisibility: { score: aiVisibilityScore },
        topRecommendations,
        recentAgentActivity,
        sources,
        demo: !anySynced,
        ...(anySynced
          ? {}
          : {
              message:
                "No synced data sources yet (demo state): connect GSC/GA4, run a crawl + technical audit, or configure AI providers to populate real metrics. Nothing here is fabricated.",
            }),
        generatedAt: new Date().toISOString(),
      };
    });
  }
}
