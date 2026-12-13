import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface CrawlTreeNode {
  id: string;
  url: string;
  path: string;
  depth: number;
  statusCode: number | null;
  title: string | null;
  children: CrawlTreeNode[];
}

export interface CrawlGraphNode {
  id: string;
  url: string;
  title: string | null;
  depth: number;
  statusCode: number | null;
  canonicalUrl: string | null;
  finalUrl: string | null;
  redirectChain: unknown[];
  inboundLinks: number;
  outboundLinks: number;
}

export interface CrawlGraphEdge {
  fromPageId: string;
  toPageId: string;
  anchorText: string | null;
}

const MAX_PAGES = 5_000;

/** Extracts the pathname from a stored URL (falls back to the raw value). */
function pathnameOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Read model for the Crawl Visualizer (Module 1): URL tree, internal link
 * graph (nodes/edges), sessions and per-session results. Data is populated
 * by the crawler workers (Phase 3); until a crawl runs, endpoints return
 * empty collections with explicit zero counts — never fabricated rows.
 */
@Injectable()
export class CrawlVisualizerService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsiteExists(organizationId: string, actorId: string, websiteId: string): Promise<void> {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId }, select: { id: true } }),
    );
    if (!website) throw new NotFoundException("Website not found");
  }

  private async assertSessionExists(
    organizationId: string,
    actorId: string,
    sessionId: string,
  ): Promise<{ id: string }> {
    const session = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.findFirst({
        where: { id: sessionId },
        include: { _count: { select: { results: true, issues: true } } },
      }),
    );
    if (!session) throw new NotFoundException("Crawl session not found");
    return session;
  }

  /**
   * URL tree built from path segments: `/blog/post-1` nests under `/blog`,
   * which nests under `/`. Missing intermediate segments attach to the
   * nearest existing ancestor (or become roots).
   */
  async getTree(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsiteExists(organizationId, actorId, websiteId);
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: { id: true, url: true, depth: true, statusCode: true, title: true },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: MAX_PAGES,
      }),
    );

    const byPath = new Map<string, CrawlTreeNode>();
    const roots: CrawlTreeNode[] = [];
    const sorted = [...pages].sort((a, b) => {
      const depthA = pathnameOf(a.url).split("/").filter(Boolean).length;
      const depthB = pathnameOf(b.url).split("/").filter(Boolean).length;
      return depthA - depthB || a.url.localeCompare(b.url);
    });
    for (const page of sorted) {
      const path = pathnameOf(page.url);
      const node: CrawlTreeNode = {
        id: page.id,
        url: page.url,
        path,
        depth: page.depth,
        statusCode: page.statusCode,
        title: page.title,
        children: [],
      };
      byPath.set(path, node);
      const segments = path.split("/").filter(Boolean);
      let parent: CrawlTreeNode | undefined;
      for (let i = segments.length - 1; i >= 1; i -= 1) {
        parent = byPath.get(`/${segments.slice(0, i).join("/")}`);
        if (parent) break;
      }
      parent ??= byPath.get("/");
      if (parent && parent !== node) parent.children.push(node);
      else roots.push(node);
    }
    return {
      websiteId,
      totalPages: pages.length,
      maxDepth: pages.reduce((max, p) => Math.max(max, p.depth), 0),
      roots,
    };
  }

  /**
   * Internal link graph: one node per discovered page (optionally capped by
   * crawl depth), one edge per PageLink inside the node set. Node payloads
   * carry the latest crawl status and full redirect chain for inspection.
   */
  async getGraph(
    organizationId: string,
    actorId: string,
    websiteId: string,
    options: { maxDepth?: number; sessionId?: string } = {},
  ) {
    await this.assertWebsiteExists(organizationId, actorId, websiteId);
    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const pages = await this.prisma.tenant.websitePage.findMany({
        where: {
          websiteId,
          ...(options.maxDepth !== undefined ? { depth: { lte: options.maxDepth } } : {}),
        },
        select: {
          id: true,
          url: true,
          title: true,
          depth: true,
          statusCode: true,
          canonicalUrl: true,
          internalLinks: true,
          inboundLinks: true,
        },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: MAX_PAGES,
      });
      const pageIds = pages.map((p) => p.id);
      const [results, links] = await Promise.all([
        pageIds.length > 0
          ? this.prisma.tenant.crawlResult.findMany({
              where: {
                pageId: { in: pageIds },
                ...(options.sessionId ? { crawlSessionId: options.sessionId } : {}),
              },
              orderBy: { crawledAt: "desc" },
              take: MAX_PAGES,
            })
          : Promise.resolve([]),
        pageIds.length > 0
          ? this.prisma.tenant.pageLink.findMany({
              where: {
                fromPageId: { in: pageIds },
                toPageId: { in: pageIds },
                ...(options.sessionId ? { crawlSessionId: options.sessionId } : {}),
              },
              select: { fromPageId: true, toPageId: true, anchorText: true },
              take: MAX_PAGES,
            })
          : Promise.resolve([]),
      ]);
      return { pages, results, links };
    });

    const latestByPage = new Map<string, (typeof data.results)[number]>();
    for (const result of data.results) {
      if (!latestByPage.has(result.pageId)) latestByPage.set(result.pageId, result);
    }
    const nodes: CrawlGraphNode[] = data.pages.map((page) => {
      const latest = latestByPage.get(page.id);
      return {
        id: page.id,
        url: page.url,
        title: page.title,
        depth: page.depth,
        statusCode: latest?.statusCode ?? page.statusCode,
        canonicalUrl: page.canonicalUrl,
        finalUrl: latest?.finalUrl ?? null,
        redirectChain: Array.isArray(latest?.redirectChain) ? (latest.redirectChain as unknown[]) : [],
        inboundLinks: page.inboundLinks,
        outboundLinks: page.internalLinks,
      };
    });
    const edges: CrawlGraphEdge[] = data.links;
    return {
      websiteId,
      nodes,
      edges,
      summary: {
        pages: nodes.length,
        internalLinks: edges.length,
        brokenPages: nodes.filter((n) => (n.statusCode ?? 0) >= 400).length,
        redirectedPages: nodes.filter((n) => n.redirectChain.length > 0).length,
        orphanPages: nodes.filter((n) => n.depth > 0 && n.inboundLinks === 0).length,
      },
    };
  }

  /** Crawl sessions of a website, newest first. */
  async listSessions(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsiteExists(organizationId, actorId, websiteId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.findMany({
        where: { websiteId },
        include: { _count: { select: { results: true, issues: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
  }

  /** One crawl session with counters. */
  async getSession(organizationId: string, actorId: string, sessionId: string) {
    return this.assertSessionExists(organizationId, actorId, sessionId);
  }

  /** Paginated per-request crawl results (status + redirect chain evidence). */
  async listSessionResults(
    organizationId: string,
    actorId: string,
    sessionId: string,
    pagination: CursorPagination,
    statusCode?: number,
  ) {
    await this.assertSessionExists(organizationId, actorId, sessionId);
    // CrawlResult has no `createdAt` column — order by `crawledAt` instead.
    const direction: "asc" | "desc" = pagination.direction === "forward" ? "asc" : "desc";
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlResult.findMany({
        where: {
          crawlSessionId: sessionId,
          ...(statusCode !== undefined ? { statusCode } : {}),
        },
        take: pagination.limit + 1,
        skip: pagination.cursor ? 1 : 0,
        ...(pagination.cursor ? { cursor: { id: pagination.cursor } } : {}),
        orderBy: [{ crawledAt: direction }, { id: direction }],
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** Paginated issues detected during a crawl session. */
  async listSessionIssues(
    organizationId: string,
    actorId: string,
    sessionId: string,
    pagination: CursorPagination,
  ) {
    await this.assertSessionExists(organizationId, actorId, sessionId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoIssue.findMany({
        where: { crawlSessionId: sessionId },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }
}
