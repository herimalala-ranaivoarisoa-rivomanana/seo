import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  INDEXABILITY_ISSUE_TYPES,
  evaluatePage,
  normalizeUrl,
  type PageIndexabilityEvaluation,
  type PageIndexabilityInput,
} from "./indexability.rules.js";

const MAX_PAGES = 5_000;

/** Extracts an `X-Robots-Tag` header value from a headers record (case-insensitive). */
function xRobotsFromHeaders(headers: unknown): string | null {
  if (headers === null || typeof headers !== "object") return null;
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === "x-robots-tag" && typeof value === "string") return value;
  }
  return null;
}

/**
 * Indexability analyzer service.
 * `evaluate` computes fresh per-page verdicts (with explanations) from the
 * latest crawl evidence + PageLink graph; `analyze` additionally persists
 * the findings as `SeoIssue` rows (replacing previous open analyzer issues
 * for the website, so re-runs stay idempotent).
 */
@Injectable()
export class IndexabilityService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async loadInputs(
    organizationId: string,
    actorId: string,
    websiteId: string,
    crawlSessionId?: string,
  ): Promise<PageIndexabilityInput[]> {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId }, select: { id: true } }),
    );
    if (!website) throw new NotFoundException("Website not found");

    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const pages = await this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: {
          id: true,
          url: true,
          canonicalUrl: true,
          depth: true,
          statusCode: true,
          metaRobots: true,
          xRobotsTag: true,
          inboundLinks: true,
          rawContentHash: true,
          renderedContentHash: true,
          rawTitle: true,
          renderedTitle: true,
        },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: MAX_PAGES,
      });
      const pageIds = pages.map((p) => p.id);
      if (pageIds.length === 0) return { pages, results: [], inboundCounts: [] as Array<{ toPageId: string; _count: { toPageId: number } }> };
      const [results, inboundCounts] = await Promise.all([
        this.prisma.tenant.crawlResult.findMany({
          where: {
            pageId: { in: pageIds },
            ...(crawlSessionId ? { crawlSessionId } : {}),
          },
          orderBy: { crawledAt: "desc" },
          take: MAX_PAGES,
        }),
        this.prisma.tenant.pageLink.groupBy({
          by: ["toPageId"],
          where: { toPageId: { in: pageIds } },
          _count: { toPageId: true },
        }),
      ]);
      return { pages, results, inboundCounts };
    });

    const latestByPage = new Map<string, (typeof data.results)[number]>();
    for (const result of data.results) {
      if (!latestByPage.has(result.pageId)) latestByPage.set(result.pageId, result);
    }
    const inboundByPage = new Map(data.inboundCounts.map((row) => [row.toPageId, row._count.toPageId]));

    const canonicalCounts = new Map<string, number>();
    for (const page of data.pages) {
      if (page.canonicalUrl) {
        const key = normalizeUrl(page.canonicalUrl);
        canonicalCounts.set(key, (canonicalCounts.get(key) ?? 0) + 1);
      }
    }

    return data.pages.map((page) => {
      const latest = latestByPage.get(page.id);
      const linkCount = inboundByPage.get(page.id) ?? 0;
      return {
        pageId: page.id,
        url: page.url,
        canonicalUrl: page.canonicalUrl,
        depth: page.depth,
        statusCode: page.statusCode,
        metaRobots: page.metaRobots,
        xRobotsTag: page.xRobotsTag ?? (latest ? xRobotsFromHeaders(latest.headers) : null),
        inboundLinks: linkCount > 0 ? linkCount : page.inboundLinks,
        canonicalShareCount: page.canonicalUrl ? (canonicalCounts.get(normalizeUrl(page.canonicalUrl)) ?? 1) : 1,
        rawContentHash: page.rawContentHash,
        renderedContentHash: page.renderedContentHash,
        rawTitle: page.rawTitle,
        renderedTitle: page.renderedTitle,
        latestResult: latest
          ? {
              statusCode: latest.statusCode,
              finalUrl: latest.finalUrl,
              redirectChain: latest.redirectChain,
            }
          : null,
      } satisfies PageIndexabilityInput;
    });
  }

  private summarize(evaluations: PageIndexabilityEvaluation[]) {
    return {
      totalPages: evaluations.length,
      indexablePages: evaluations.filter((e) => e.indexable).length,
      blockedPages: evaluations.filter((e) => !e.indexable).length,
      orphanPages: evaluations.filter((e) => e.isOrphan).length,
      pagesWithIssues: evaluations.filter((e) => e.issues.length > 0).length,
      totalIssues: evaluations.reduce((sum, e) => sum + e.issues.length, 0),
    };
  }

  /** Fresh evaluation (no persistence) with per-page explanations. */
  async evaluate(organizationId: string, actorId: string, websiteId: string, crawlSessionId?: string) {
    const inputs = await this.loadInputs(organizationId, actorId, websiteId, crawlSessionId);
    const pages = inputs.map((input) => evaluatePage(input));
    return {
      websiteId,
      generatedAt: new Date().toISOString(),
      summary: this.summarize(pages),
      pages,
    };
  }

  /**
   * Runs the analysis and persists findings as `SeoIssue` rows, replacing
   * any previous open analyzer issues for this website (idempotent re-runs).
   */
  async analyze(
    organizationId: string,
    actorId: string,
    websiteId: string,
    crawlSessionId?: string,
  ) {
    const inputs = await this.loadInputs(organizationId, actorId, websiteId, crawlSessionId);
    const evaluations = inputs.map((input) => evaluatePage(input));
    const drafts = evaluations.flatMap((evaluation) =>
      evaluation.issues.map((issue) => ({ pageId: evaluation.pageId, issue })),
    );

    const issuesCreated = await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.seoIssue.deleteMany({
        where: {
          websiteId,
          status: "OPEN",
          type: { in: [...INDEXABILITY_ISSUE_TYPES] },
        },
      });
      if (drafts.length === 0) return 0;
      const created = await this.prisma.tenant.seoIssue.createMany({
        data: drafts.map(({ pageId, issue }) => ({
          organizationId,
          websiteId,
          pageId,
          ...(crawlSessionId ? { crawlSessionId } : {}),
          type: issue.type,
          category: issue.category,
          severity: issue.severity,
          title: issue.title,
          description: issue.description,
          technicalProof: issue.technicalProof,
          solution: issue.solution,
          ...(issue.impact ? { impact: issue.impact } : {}),
          ...(issue.effort ? { effort: issue.effort } : {}),
        })),
        skipDuplicates: true,
      });
      return created.count;
    });

    return {
      websiteId,
      generatedAt: new Date().toISOString(),
      issuesCreated,
      summary: this.summarize(evaluations),
    };
  }

  /** Persisted analyzer issues for a website (cursor-paginated, newest first). */
  async listIssues(
    organizationId: string,
    actorId: string,
    websiteId: string,
    pagination: CursorPagination,
  ) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId }, select: { id: true } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.findMany({
        where: { websiteId, type: { in: [...INDEXABILITY_ISSUE_TYPES] } },
        include: { page: { select: { id: true, url: true } } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }
}
