import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  ANOMALY_ISSUE_TYPES,
  evaluateAnomalies,
  evaluateTechnicalErrorSpike,
  type DailyPoint,
} from "./anomaly-rules.js";

export interface DateRange {
  from: string;
  to: string;
}

function assertDateString(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new BadRequestException(`${field} must be a YYYY-MM-DD date`);
  }
  return value;
}

/** Resolves a date range with a 28-day default ending yesterday (GSC lag-safe). */
export function resolveRange(from?: string, to?: string): DateRange {
  const end = to ? assertDateString(to, "to") : formatYmd(addDays(new Date(), -1));
  const start = from ? assertDateString(from, "from") : formatYmd(addDays(new Date(end), -27));
  if (start > end) throw new BadRequestException("from must be on or before to");
  return { from: start, to: end };
}

function formatYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

interface MetricRow {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

function weightedPosition(rows: MetricRow[]): number {
  const impr = rows.reduce((s, r) => s + r.impressions, 0);
  if (impr === 0) return 0;
  return Number((rows.reduce((s, r) => s + r.position * r.impressions, 0) / impr).toFixed(2));
}

function totalsOf(rows: MetricRow[]): MetricRow {
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? Number((clicks / impressions).toFixed(4)) : 0,
    position: weightedPosition(rows),
  };
}

function deltaPct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

/**
 * Analytics read models (Module 5): GSC time series, query/page tables,
 * period comparisons (winning/losing, emerging, striking distance,
 * cannibalization), GA4 organic overview, and the explainable anomaly
 * detection engine (rolling Z-score / % thresholds → SeoIssue + Notification).
 * All data comes from synced Search and Ga4 rows — when nothing is synced the
 * endpoints return explicit empty series, never fabricated numbers.
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  private dateWhere(range: DateRange) {
    return { gte: new Date(`${range.from}T00:00:00.000Z`), lte: new Date(`${range.to}T00:00:00.000Z`) };
  }

  /** Daily GSC series (website-level rows summed per day). */
  async dailySeries(organizationId: string, actorId: string, websiteId: string, range: DateRange) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.searchPerformance.findMany({
        where: { websiteId, pageId: null, date: this.dateWhere(range) },
        select: { date: true, clicks: true, impressions: true, ctr: true, position: true },
        orderBy: { date: "asc" },
        take: 400,
      }),
    );
    const byDate = new Map<string, MetricRow[]>();
    for (const row of rows) {
      const key = formatYmd(row.date);
      const list = byDate.get(key) ?? [];
      list.push({ clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position });
      byDate.set(key, list);
    }
    const series = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayRows]) => ({ date, ...totalsOf(dayRows) }));
    return { websiteId, from: range.from, to: range.to, series, totals: totalsOf(series) };
  }

  private async aggregateBy(
    organizationId: string,
    actorId: string,
    websiteId: string,
    range: DateRange,
    kind: "query" | "page",
    search?: string,
  ) {
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () => {
      if (kind === "query") {
        return this.prisma.tenant.searchQuery.findMany({
          where: {
            websiteId,
            date: this.dateWhere(range),
            ...(search ? { query: { contains: search, mode: "insensitive" as const } } : {}),
          },
          select: { query: true, clicks: true, impressions: true, ctr: true, position: true },
          take: 10_000,
        }).then((rs) => rs.map((r) => ({ key: r.query, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })));
      }
      return this.prisma.tenant.searchPage.findMany({
        where: { websiteId, date: this.dateWhere(range) },
        select: { pageUrl: true, clicks: true, impressions: true, ctr: true, position: true },
        take: 10_000,
      }).then((rs) => rs.map((r) => ({ key: r.pageUrl, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })));
    });
    const grouped = new Map<string, MetricRow[]>();
    for (const row of rows) {
      const list = grouped.get(row.key) ?? [];
      list.push(row);
      grouped.set(row.key, list);
    }
    return [...grouped.entries()]
      .map(([key, list]) => ({ key, ...totalsOf(list) }))
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 100);
  }

  async topQueries(organizationId: string, actorId: string, websiteId: string, range: DateRange, search?: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.aggregateBy(organizationId, actorId, websiteId, range, "query", search);
    return {
      websiteId,
      from: range.from,
      to: range.to,
      queries: rows.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })),
    };
  }

  async topPages(organizationId: string, actorId: string, websiteId: string, range: DateRange) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.aggregateBy(organizationId, actorId, websiteId, range, "page");
    return {
      websiteId,
      from: range.from,
      to: range.to,
      pages: rows.map((r) => ({ pageUrl: r.key, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })),
    };
  }

  /** Period-over-period comparison with winning/losing, emerging, striking-distance and cannibalization. */
  async comparison(
    organizationId: string,
    actorId: string,
    websiteId: string,
    current: DateRange,
    previous: DateRange,
  ) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const sumRange = async (range: DateRange) => {
      const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.searchPerformance.findMany({
          where: { websiteId, pageId: null, date: this.dateWhere(range) },
          select: { clicks: true, impressions: true, ctr: true, position: true },
          take: 5_000,
        }),
      );
      return totalsOf(rows);
    };
    const [currTotals, prevTotals] = await Promise.all([sumRange(current), sumRange(previous)]);

    const aggregate = async (range: DateRange, kind: "query" | "page") =>
      this.aggregateBy(organizationId, actorId, websiteId, range, kind);
    const [currPages, prevPages, currQueries, prevQueries] = await Promise.all([
      aggregate(current, "page"),
      aggregate(previous, "page"),
      aggregate(current, "query"),
      aggregate(previous, "query"),
    ]);

    const pageDelta = (list: typeof currPages, prev: typeof prevPages) => {
      const prevByKey = new Map(prev.map((r) => [r.key, r]));
      return list
        .map((row) => {
          const before = prevByKey.get(row.key);
          return {
            key: row.key,
            clicks: row.clicks,
            previousClicks: before?.clicks ?? 0,
            deltaClicks: row.clicks - (before?.clicks ?? 0),
          };
        })
        .filter((r) => r.deltaClicks !== 0);
    };
    const pageDeltas = pageDelta(currPages, prevPages);
    const winningPages = pageDeltas.filter((r) => r.deltaClicks > 0).sort((a, b) => b.deltaClicks - a.deltaClicks).slice(0, 10);
    const losingPages = pageDeltas.filter((r) => r.deltaClicks < 0).sort((a, b) => a.deltaClicks - b.deltaClicks).slice(0, 10);

    const prevQueryByKey = new Map(prevQueries.map((r) => [r.key, r]));
    const emergingQueries = currQueries
      .filter((row) => (prevQueryByKey.get(row.key)?.clicks ?? 0) === 0 && row.clicks >= 10)
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 10)
      .map((row) => ({ query: row.key, clicks: row.clicks, impressions: row.impressions, position: row.position }));

    const strikingDistance = [...currQueries]
      .filter((row) => row.position >= 8 && row.position <= 20 && row.impressions >= 50)
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 10)
      .map((row) => ({ query: row.key, position: row.position, impressions: row.impressions, clicks: row.clicks }));

    // Cannibalization: multiple keywords (same intent) PRIMARY-targeting one page.
    const targets = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordTarget.findMany({
        where: { role: "PRIMARY", keyword: { projectId: website.projectId } },
        include: {
          keyword: { select: { id: true, term: true, intent: true } },
          page: { select: { id: true, url: true } },
        },
        take: 5_000,
      }),
    );
    const byPageIntent = new Map<string, typeof targets>();
    for (const target of targets) {
      const key = `${target.pageId}|${target.keyword.intent}`;
      const list = byPageIntent.get(key) ?? [];
      list.push(target);
      byPageIntent.set(key, list);
    }
    const cannibalization = [...byPageIntent.values()]
      .filter((list) => list.length > 1)
      .map((list) => ({
        pageUrl: list[0]?.page.url ?? "",
        intent: list[0]?.keyword.intent ?? "",
        keywords: list.map((t) => t.keyword.term),
      }));

    return {
      websiteId,
      current: { from: current.from, to: current.to, totals: currTotals },
      previous: { from: previous.from, to: previous.to, totals: prevTotals },
      deltas: {
        clicksPct: deltaPct(currTotals.clicks, prevTotals.clicks),
        impressionsPct: deltaPct(currTotals.impressions, prevTotals.impressions),
        ctrPct: deltaPct(currTotals.ctr, prevTotals.ctr),
        positionChange: Number((currTotals.position - prevTotals.position).toFixed(2)),
      },
      winningPages,
      losingPages,
      emergingQueries,
      strikingDistance,
      cannibalization,
    };
  }

  /** GA4 organic overview: totals + top landing pages by conversions. */
  async ga4Overview(organizationId: string, actorId: string, websiteId: string, range: DateRange) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const [daily, landing] = await Promise.all([
        this.prisma.tenant.ga4TrafficDaily.findMany({
          where: { websiteId, date: this.dateWhere(range) },
          orderBy: { date: "asc" },
          take: 400,
        }),
        this.prisma.tenant.ga4LandingPage.findMany({
          where: { websiteId, date: this.dateWhere(range) },
          take: 10_000,
        }),
      ]);
      return { daily, landing };
    });

    const totals = {
      sessions: data.daily.reduce((s, r) => s + r.sessions, 0),
      users: data.daily.reduce((s, r) => s + r.users, 0),
      conversions: Number(data.daily.reduce((s, r) => s + r.conversions, 0).toFixed(1)),
      totalRevenue: Number(data.daily.reduce((s, r) => s + r.totalRevenue, 0).toFixed(2)),
    };
    const landingByPage = new Map<string, { sessions: number; conversions: number; totalRevenue: number }>();
    for (const row of data.landing) {
      const agg = landingByPage.get(row.landingPage) ?? { sessions: 0, conversions: 0, totalRevenue: 0 };
      agg.sessions += row.sessions;
      agg.conversions += row.conversions;
      agg.totalRevenue += row.totalRevenue;
      landingByPage.set(row.landingPage, agg);
    }
    const topLandingPages = [...landingByPage.entries()]
      .map(([landingPage, agg]) => ({
        landingPage,
        sessions: agg.sessions,
        conversions: Number(agg.conversions.toFixed(1)),
        totalRevenue: Number(agg.totalRevenue.toFixed(2)),
        conversionRate: agg.sessions > 0 ? Number(((agg.conversions / agg.sessions) * 100).toFixed(2)) : 0,
      }))
      .sort((a, b) => b.conversions - a.conversions)
      .slice(0, 20);

    return {
      websiteId,
      from: range.from,
      to: range.to,
      synced: data.daily.length > 0,
      totals,
      dailySeries: data.daily.map((r) => ({
        date: formatYmd(r.date),
        sessions: r.sessions,
        users: r.users,
        conversions: r.conversions,
        totalRevenue: r.totalRevenue,
      })),
      topLandingPages,
      note: data.daily.length === 0 ? "No GA4 organic data synced yet for this range — connect GA4 and run a sync. Nothing is fabricated." : undefined,
    };
  }

  /**
   * Statistical anomaly detection over the trailing GSC series (+ GA4
   * conversions when synced). Persists explainable SeoIssue alerts and
   * broadcast Notifications; re-runs replace open anomaly issues.
   */
  async detectAnomalies(organizationId: string, actorId: string, websiteId: string, days = 28) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const end = formatYmd(addDays(new Date(), -1));
    const start = formatYmd(addDays(new Date(end), -(days + 21)));
    const range: DateRange = { from: start, to: end };

    const { perf: seriesResult, ga4: ga4Daily } = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const perf = await this.prisma.tenant.searchPerformance.findMany({
        where: { websiteId, pageId: null, date: this.dateWhere(range) },
        select: { date: true, clicks: true, impressions: true, ctr: true, position: true },
        orderBy: { date: "asc" },
        take: 1_000,
      });
      const ga4 = await this.prisma.tenant.ga4TrafficDaily.findMany({
        where: { websiteId, date: this.dateWhere(range) },
        select: { date: true, conversions: true },
        orderBy: { date: "asc" },
        take: 1_000,
      });
      return { perf, ga4 };
    });

    const byDate = new Map<string, MetricRow[]>();
    for (const row of seriesResult) {
      const key = formatYmd(row.date);
      const list = byDate.get(key) ?? [];
      list.push({ clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position });
      byDate.set(key, list);
    }
    const conversionsByDate = new Map(ga4Daily.map((r) => [formatYmd(r.date), r.conversions]));
    const points: DailyPoint[] = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rows]) => ({ date, ...totalsOf(rows), conversions: conversionsByDate.get(date) ?? 0 }));

    if (points.length < 8) {
      return {
        websiteId,
        status: "insufficient-data" as const,
        checkedDays: points.length,
        anomalies: [],
        message: `Only ${points.length} day(s) of synced GSC data available — anomaly detection needs at least 8 days (baseline 14). Nothing was fabricated.`,
      };
    }

    const drafts = evaluateAnomalies(points, 14);

    // Technical error spike from recent crawl results (5xx pages today vs baseline).
    const errorDraft = await this.evaluateErrorSpike(organizationId, actorId, websiteId);
    if (errorDraft) drafts.push(errorDraft);

    const persisted = await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.seoIssue.deleteMany({
        where: { websiteId, status: "OPEN", type: { in: [...ANOMALY_ISSUE_TYPES] } },
      });
      let issuesCreated = 0;
      let notificationsCreated = 0;
      if (drafts.length > 0) {
        const created = await this.prisma.tenant.seoIssue.createMany({
          data: drafts.map((draft) => ({
            organizationId,
            websiteId,
            type: draft.type,
            category: "TECHNICAL" as const,
            severity: draft.severity,
            title: draft.title,
            description: draft.description,
            technicalProof: draft.technicalProof,
            solution: draft.solution,
          })),
          skipDuplicates: true,
        });
        issuesCreated = created.count;
        for (const draft of drafts) {
          await this.prisma.tenant.notification.create({
            data: {
              organizationId,
              type: draft.severity === "HIGH" ? "WARNING" : "INFO",
              title: draft.title,
              message: draft.description,
              data: { websiteId, anomalyType: draft.type, technicalProof: draft.technicalProof },
            },
          });
          notificationsCreated += 1;
        }
      }
      return { issuesCreated, notificationsCreated };
    });

    return {
      websiteId,
      status: "ok" as const,
      checkedDays: points.length,
      latestDate: points[points.length - 1]?.date ?? null,
      anomalies: drafts,
      issuesCreated: persisted.issuesCreated,
      notificationsCreated: persisted.notificationsCreated,
      methodology:
        "Rolling 14-day baseline (excluding latest day): Z-score ≤ -2.5 or percentage-drop thresholds per metric. See each alert's technicalProof for exact numbers.",
    };
  }

  private async evaluateErrorSpike(organizationId: string, actorId: string, websiteId: string) {
    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const results = await this.prisma.tenant.crawlResult.findMany({
        where: { crawlSession: { is: { websiteId } } },
        select: { crawledAt: true, statusCode: true },
        orderBy: { crawledAt: "desc" },
        take: 2_000,
      });
      return results;
    });
    if (data.length === 0) return null;
    const dayKey = (d: Date) => formatYmd(d);
    const today = formatYmd(new Date());
    const byDay = new Map<string, number>();
    for (const row of data) {
      if (row.statusCode >= 500) {
        const key = dayKey(row.crawledAt);
        byDay.set(key, (byDay.get(key) ?? 0) + 1);
      }
    }
    const todayErrors = byDay.get(today) ?? 0;
    const baselineDays = [...byDay.entries()].filter(([d]) => d < today).slice(-14);
    const baselineMean =
      baselineDays.length > 0 ? baselineDays.reduce((s, [, c]) => s + c, 0) / baselineDays.length : 0;
    return evaluateTechnicalErrorSpike({ todayErrors, baselineDailyMean: baselineMean, windowDays: 14 });
  }

  /** Open anomaly alerts feed for a website. */
  async listAnomalies(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.findMany({
        where: { websiteId, status: "OPEN", type: { in: [...ANOMALY_ISSUE_TYPES] } },
        orderBy: { detectedAt: "desc" },
        take: 50,
      }),
    );
  }

  /** Notifications for the caller (personal + org broadcasts), newest first. */
  async listNotifications(organizationId: string, actorId: string, pagination: CursorPagination) {
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.findMany({
        where: { OR: [{ userId: actorId }, { userId: null }] },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async markNotificationRead(organizationId: string, actorId: string, notificationId: string) {
    const found = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.findFirst({
        where: { id: notificationId, OR: [{ userId: actorId }, { userId: null }] },
        select: { id: true },
      }),
    );
    if (!found) throw new NotFoundException("Notification not found");
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.update({
        where: { id: notificationId },
        data: { readAt: new Date() },
      }),
    );
  }

}
