import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import type { RunAuditInput, UpdateSeoIssueInput } from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  AUDIT_ISSUE_TYPES,
  evaluateAuditPage,
  evaluateWebsiteLevel,
  scoreFromIssues,
  type AuditIssueDraft,
  type AuditPageInput,
} from "./audit-rules.js";
import { PageSpeedService } from "./pagespeed.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { evaluateLocalBusinessChecks } from "./local-business.rules.js";
import { isLocalBusinessSchemaType } from "../structured-data/schema-validator.js";

const MAX_PAGES = 5_000;

interface IssueFilters {
  severity?: string;
  status?: string;
}

/**
 * Technical & on-page audit engine service.
 * `runAudit` evaluates every discovered page with the pure rule engine,
 * persists findings as SeoIssue rows (replacing previous open audit issues
 * for the website), computes the internal audit score, stores a SeoAudit
 * snapshot, and — when a PageSpeed key is configured — attaches real CWV
 * data (lab vs field kept distinct). Requires an existing crawl session
 * (SeoAudit is anchored to one); the error message says so explicitly.
 */
@Injectable()
export class TechnicalSeoService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PageSpeedService) private readonly pagespeed: PageSpeedService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  /** Loads rule-engine inputs (pages + latest crawl evidence + link/hash/canonical shares). */
  private async loadInputs(
    organizationId: string,
    actorId: string,
    websiteId: string,
    crawlSessionId?: string,
  ): Promise<{ inputs: AuditPageInput[]; latestSession: { id: string; config: unknown; stats: unknown } | null }> {
    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const pages = await this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: {
          id: true,
          url: true,
          depth: true,
          statusCode: true,
          title: true,
          metaDescription: true,
          h1: true,
          headings: true,
          wordCount: true,
          imagesTotal: true,
          imagesMissingAlt: true,
          canonicalUrl: true,
          metaRobots: true,
          xRobotsTag: true,
          inboundLinks: true,
          hash: true,
        },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: MAX_PAGES,
      });
      const pageIds = pages.map((p) => p.id);
      const [latestSession, results, inboundCounts] = await Promise.all([
        this.prisma.tenant.crawlSession.findFirst({
          where: {
            websiteId,
            ...(crawlSessionId ? { id: crawlSessionId } : {}),
          },
          orderBy: { createdAt: "desc" },
          select: { id: true, config: true, stats: true },
        }),
        pageIds.length > 0
          ? this.prisma.tenant.crawlResult.findMany({
              where: {
                pageId: { in: pageIds },
                ...(crawlSessionId ? { crawlSessionId } : {}),
              },
              orderBy: { crawledAt: "desc" },
              take: MAX_PAGES,
            })
          : Promise.resolve([]),
        pageIds.length > 0
          ? this.prisma.tenant.pageLink.groupBy({
              by: ["toPageId"],
              where: { toPageId: { in: pageIds } },
              _count: { toPageId: true },
            })
          : Promise.resolve([]),
      ]);
      return { pages, latestSession, results, inboundCounts };
    });

    const latestByPage = new Map<string, (typeof data.results)[number]>();
    for (const result of data.results) {
      if (!latestByPage.has(result.pageId)) latestByPage.set(result.pageId, result);
    }
    const inboundByPage = new Map(data.inboundCounts.map((row) => [row.toPageId, row._count.toPageId]));
    const hashCounts = new Map<string, number>();
    for (const page of data.pages) {
      if (page.hash) hashCounts.set(page.hash, (hashCounts.get(page.hash) ?? 0) + 1);
    }

    const inputs: AuditPageInput[] = data.pages.map((page) => {
      const latest = latestByPage.get(page.id);
      const headings = Array.isArray(page.headings)
        ? (page.headings as Array<{ level: number; text: string }>).filter(
            (h) => typeof h?.level === "number" && typeof h?.text === "string",
          )
        : [];
      const linkCount = inboundByPage.get(page.id) ?? 0;
      return {
        pageId: page.id,
        url: page.url,
        depth: page.depth,
        statusCode: page.statusCode,
        title: page.title,
        metaDescription: page.metaDescription,
        h1: page.h1,
        headings,
        wordCount: page.wordCount,
        imagesTotal: page.imagesTotal,
        imagesMissingAlt: page.imagesMissingAlt,
        canonicalUrl: page.canonicalUrl,
        metaRobots: page.metaRobots,
        xRobotsTag:
          page.xRobotsTag ??
          (typeof (latest?.headers as Record<string, unknown> | null)?.["x-robots-tag"] === "string"
            ? ((latest?.headers as Record<string, unknown>)["x-robots-tag"] as string)
            : null),
        inboundLinks: linkCount > 0 ? linkCount : page.inboundLinks,
        hashShareCount: page.hash ? (hashCounts.get(page.hash) ?? 1) : 1,
        latestStatusCode: latest?.statusCode ?? null,
        redirectChain: latest?.redirectChain ?? undefined,
      };
    });
    return { inputs, latestSession: data.latestSession };
  }

  /** Runs the full audit and persists SeoAudit + SeoIssue rows. */
  async runAudit(organizationId: string, actorId: string, websiteId: string, input: RunAuditInput = {}) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const { inputs, latestSession } = await this.loadInputs(
      organizationId,
      actorId,
      websiteId,
      input.crawlSessionId,
    );
    if (!latestSession) {
      throw new BadRequestException(
        "No crawl session exists for this website yet — run a crawl first (Crawl Visualizer → Start crawl), then run the audit.",
      );
    }

    const sessionStats = (latestSession.stats ?? {}) as {
      robotsTxt?: { valid?: boolean; errors?: string[] };
      sitemap?: { valid?: boolean; errors?: string[] };
    };

    const perPageDrafts = inputs.map((pageInput) => ({
      pageId: pageInput.pageId,
      issues: evaluateAuditPage(pageInput),
    }));
    const websiteDrafts = evaluateWebsiteLevel({
      websiteUrl: website.url,
      robotsTxtValid: sessionStats.robotsTxt?.valid ?? null,
      robotsTxtErrors: sessionStats.robotsTxt?.errors ?? [],
      sitemapValid: sessionStats.sitemap?.valid ?? null,
      sitemapErrors: sessionStats.sitemap?.errors ?? [],
    });

    // LOCAL projects: prioritize LocalBusiness schema checks in the audit.
    const projectType = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: website.projectId }, select: { type: true } }),
    ).then((p) => p?.type ?? "");
    if (projectType === "LOCAL") {
      const analyses = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.structuredDataAnalysis.findMany({
          where: { websiteId },
          select: { schemas: true },
          take: 5_000,
        }),
      );
      const localBusinessSchemas: Array<Record<string, unknown>> = [];
      const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
          for (const item of value) visit(item);
          return;
        }
        if (value !== null && typeof value === "object") {
          const record = value as Record<string, unknown>;
          if (isLocalBusinessSchemaType(record["@type"])) localBusinessSchemas.push(record);
          for (const nested of Object.values(record)) visit(nested);
        }
      };
      for (const analysis of analyses) visit(analysis.schemas);
      websiteDrafts.push(
        ...evaluateLocalBusinessChecks({ projectType, localBusinessSchemas }),
      );
    }

    const performance =
      input.includePerformance === false
        ? null
        : await this.pagespeed.getPerformance(website.url);

    const onPageIssues = perPageDrafts.flatMap((d) => d.issues.filter((i) => i.category === "ONPAGE"));
    const technicalIssues = [
      ...perPageDrafts.flatMap((d) => d.issues.filter((i) => i.category === "TECHNICAL")),
      ...websiteDrafts,
    ];
    const onPageScore = scoreFromIssues(onPageIssues);
    const technicalScore = scoreFromIssues(technicalIssues);
    const performanceScore = performance?.lab?.performanceScore ?? null;
    const overall = Math.round(
      performanceScore !== null
        ? onPageScore * 0.4 + technicalScore * 0.4 + performanceScore * 0.2
        : (onPageScore + technicalScore) / 2,
    );

    const breakdown = {
      onPage: { score: onPageScore, issues: onPageIssues.length },
      technical: { score: technicalScore, issues: technicalIssues.length },
      performance,
    };
    const issueCounts: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
    for (const draft of [...onPageIssues, ...technicalIssues]) {
      issueCounts[draft.severity] = (issueCounts[draft.severity] ?? 0) + 1;
    }

    const allDrafts: Array<{ pageId: string | null; draft: AuditIssueDraft }> = [
      ...perPageDrafts.flatMap((d) => d.issues.map((draft) => ({ pageId: d.pageId as string | null, draft }))),
      ...websiteDrafts.map((draft) => ({ pageId: null as string | null, draft })),
    ];

    const result = await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.seoIssue.deleteMany({
        where: { websiteId, status: "OPEN", type: { in: [...AUDIT_ISSUE_TYPES] } },
      });
      let issuesCreated = 0;
      if (allDrafts.length > 0) {
        const created = await this.prisma.tenant.seoIssue.createMany({
          data: allDrafts.map(({ pageId, draft }) => ({
            organizationId,
            websiteId,
            ...(pageId ? { pageId } : {}),
            crawlSessionId: latestSession.id,
            type: draft.type,
            category: draft.category,
            severity: draft.severity,
            title: draft.title,
            description: draft.description,
            technicalProof: draft.technicalProof,
            solution: draft.solution,
            ...(draft.impact ? { impact: draft.impact } : {}),
            ...(draft.effort ? { effort: draft.effort } : {}),
          })),
          skipDuplicates: true,
        });
        issuesCreated = created.count;
      }
      // One audit snapshot per crawl session (unique crawlSessionId):
      // re-runs refresh the snapshot instead of failing on the constraint.
      const audit = await this.prisma.tenant.seoAudit.upsert({
        where: { crawlSessionId: latestSession.id },
        create: {
          organizationId,
          websiteId,
          crawlSessionId: latestSession.id,
          score: overall,
          breakdown,
          issueCounts,
        },
        update: {
          score: overall,
          breakdown,
          issueCounts,
          completedAt: new Date(),
        },
      });
      return { audit, issuesCreated };
    });

    await this.notifications.emitQuietly(organizationId, actorId, {
      userId: actorId,
      type: "AUDIT_COMPLETED",
      title: "Technical audit completed",
      message: `Technical audit finished with overall score ${overall} — ${result.issuesCreated} new issue(s) recorded.`,
      data: { websiteId, auditId: result.audit.id, overallScore: overall, issuesCreated: result.issuesCreated },
    });

    return {
      audit: result.audit,
      issuesCreated: result.issuesCreated,
      summary: {
        pagesEvaluated: inputs.length,
        onPageScore,
        technicalScore,
        performanceScore,
        overallScore: overall,
      },
    };
  }

  /** Latest audit snapshot for a website (null before the first run). */
  async getLatestAudit(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoAudit.findFirst({
        where: { websiteId },
        include: { crawlSession: { select: { id: true, status: true, startedAt: true, completedAt: true } } },
        orderBy: { completedAt: "desc" },
      }),
    );
  }

  /** Audit history (cursor-paginated, newest first via createdAt desc ordering in helper). */
  async listAudits(
    organizationId: string,
    actorId: string,
    websiteId: string,
    pagination: CursorPagination,
  ) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoAudit.findMany({
        where: { websiteId },
        include: { crawlSession: { select: { id: true, status: true } } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** Core Web Vitals for the website homepage (or a same-origin page URL). */
  getPerformance(organizationId: string, actorId: string, websiteId: string, pageUrl?: string) {
    return this.assertWebsite(organizationId, actorId, websiteId).then(async (website) => {
      const target = pageUrl ?? website.url;
      try {
        if (new URL(target).origin !== new URL(website.url).origin) {
          throw new BadRequestException("Performance checks are limited to pages on this website's origin");
        }
      } catch (error) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException("Invalid page URL");
      }
      return this.pagespeed.getPerformance(target);
    });
  }

  /** All persisted issues of a website (audit + indexability), filterable. */
  async listIssues(
    organizationId: string,
    actorId: string,
    websiteId: string,
    pagination: CursorPagination,
    filters: IssueFilters = {},
  ) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.findMany({
        where: {
          websiteId,
          ...(filters.severity ? { severity: filters.severity as never } : {}),
          ...(filters.status ? { status: filters.status as never } : {}),
        },
        include: {
          page: { select: { id: true, url: true, title: true } },
          crawlSession: { select: { id: true, status: true } },
        },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** One issue with page context (inspector detail). */
  async getIssueOr404(organizationId: string, actorId: string, issueId: string) {
    const issue = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.findFirst({
        where: { id: issueId },
        include: {
          page: { select: { id: true, url: true, title: true, depth: true } },
          website: { select: { id: true, url: true, name: true } },
          assignee: { select: { id: true, email: true, name: true } },
        },
      }),
    );
    if (!issue) throw new NotFoundException("SEO issue not found");
    return issue;
  }

  /** Status workflow: OPEN → IN_PROGRESS → FIXED (resolvedAt set) / IGNORED / FALSE_POSITIVE. */
  async updateIssue(organizationId: string, actorId: string, issueId: string, input: UpdateSeoIssueInput) {
    const existing = await this.getIssueOr404(organizationId, actorId, issueId);
    void existing;
    const data: Record<string, unknown> = {};
    if (input.status !== undefined) {
      data.status = input.status;
      data.resolvedAt = input.status === "FIXED" ? new Date() : input.status === "OPEN" || input.status === "IN_PROGRESS" ? null : new Date();
    }
    if (input.assigneeId !== undefined) data.assigneeId = input.assigneeId;
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.update({
        where: { id: issueId },
        data: data as never,
        include: {
          page: { select: { id: true, url: true, title: true, depth: true } },
          website: { select: { id: true, url: true, name: true } },
          assignee: { select: { id: true, email: true, name: true } },
        },
      }),
    );
  }
}
