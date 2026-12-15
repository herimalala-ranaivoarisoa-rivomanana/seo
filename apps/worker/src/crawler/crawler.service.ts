import { z } from "zod";
import type { Logger } from "pino";
import { sha256Hex } from "@seo/crypto";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";
import { SafeFetcher, type FetchResult } from "./fetcher.service.js";
import { parseHtml, type ParsedPage } from "./html-parser.service.js";
import { PlaywrightRenderer } from "./playwright.service.js";
import { getCrawlDelayMs, isPathAllowed, parseRobotsTxt, type RobotsTxt } from "./robots-txt.service.js";
import { SitemapService } from "./sitemap.service.js";
import { SsrfBlockedError, SsrfProtectionService } from "./ssrf-protection.service.js";

/**
 * Asynchronous BFS web crawler (Module 2).
 *
 * Orchestration contract:
 * - One BullMQ job per crawl session (`crawl:session`); the API creates the
 *   CrawlSession row first, this service executes it end to end.
 * - Seeds = website URL + sitemap URLs (same host), respecting robots.txt
 *   and a per-host rate limit (+ robots crawl-delay when stricter).
 * - URL deduplication by normalized key (scheme/host lowercased, fragment
 *   and default port stripped, trailing slash normalized, query sorted),
 *   merged with pages already stored from earlier sessions (resume-safe).
 * - Pause/resume/cancel are DB-driven: the loop polls the session status
 *   between pages (PAUSED waits, CANCELLED aborts), so API control
 *   endpoints take effect on the running job without queue surgery.
 * - Every fetch passes the SSRF gate (including redirect hops); blocked or
 *   failed URLs are counted in session stats, never silently dropped.
 * - Persists WebsitePage, CrawlResult, PageLink edges (resolved after the
 *   crawl) and StructuredDataAnalysis rows (raw extractions; authoritative
 *   Schema.org validation lives in the API StructuredDataModule).
 */

export interface CrawlConfig {
  maxDepth: number;
  maxPages: number;
  renderJs: boolean;
  rateLimitMs: number;
  respectRobotsTxt: boolean;
}

export const DEFAULT_CRAWL_CONFIG: CrawlConfig = {
  maxDepth: 3,
  maxPages: 1_000,
  renderJs: false,
  rateLimitMs: 250,
  respectRobotsTxt: true,
};

/** BullMQ job payload for a crawl session (base envelope + session scope). */
export const crawlSessionJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  crawlSessionId: z.string().min(1),
  websiteId: z.string().min(1),
  projectId: z.string().min(1),
  config: z
    .object({
      maxDepth: z.number().int().min(0).max(10).optional(),
      maxPages: z.number().int().min(1).max(10_000).optional(),
      renderJs: z.boolean().optional(),
      rateLimitMs: z.number().int().min(0).max(10_000).optional(),
      respectRobotsTxt: z.boolean().optional(),
    })
    .optional(),
});
export type CrawlSessionJobData = z.infer<typeof crawlSessionJobSchema>;

/** Normalizes a URL into a stable deduplication key. */
export function normalizeDedupeKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const port = url.port;
    const isDefaultPort =
      (url.protocol === "http:" && port === "80") || (url.protocol === "https:" && port === "443");
    const host = isDefaultPort ? url.hostname : `${url.hostname}${port ? `:${port}` : ""}`;
    let path = url.pathname;
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    const params = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : "";
    return `${url.protocol}//${host.toLowerCase()}${path}${query}`;
  } catch {
    return rawUrl.trim();
  }
}

class CrawlCancelledError extends Error {
  constructor(sessionId: string) {
    super(`Crawl session ${sessionId} was cancelled`);
    this.name = "CrawlCancelledError";
  }
}

export interface CrawlerDeps {
  fetcher?: SafeFetcher;
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
  sleep?: (ms: number) => Promise<void>;
}

const ELIGIBLE_RICH_RESULT_TYPES = new Set([
  "Product",
  "Article",
  "BlogPosting",
  "BreadcrumbList",
  "FAQPage",
  "SoftwareApplication",
  "WebSite",
  "LocalBusiness",
  "Review",
  "AggregateRating",
]);

const PAUSE_POLL_MS = 1_000;
const PAUSE_MAX_WAIT_MS = 30 * 60_000;

export class CrawlerService {
  private readonly fetcher: SafeFetcher;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly logger: Logger,
    private readonly deps: CrawlerDeps = {},
  ) {
    this.fetcher =
      deps.fetcher ??
      new SafeFetcher({
        ssrf: new SsrfProtectionService(),
        renderer: new PlaywrightRenderer(),
      });
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Executes one crawl session job end to end. */
  async runSession(rawData: unknown): Promise<Record<string, unknown>> {
    const job = crawlSessionJobSchema.parse(rawData);
    const c = job.config ?? {};
    const config: CrawlConfig = {
      maxDepth: c.maxDepth ?? DEFAULT_CRAWL_CONFIG.maxDepth,
      maxPages: c.maxPages ?? DEFAULT_CRAWL_CONFIG.maxPages,
      renderJs: c.renderJs ?? DEFAULT_CRAWL_CONFIG.renderJs,
      rateLimitMs: c.rateLimitMs ?? DEFAULT_CRAWL_CONFIG.rateLimitMs,
      respectRobotsTxt: c.respectRobotsTxt ?? DEFAULT_CRAWL_CONFIG.respectRobotsTxt,
    };
    const log = this.logger.child({
      crawlSessionId: job.crawlSessionId,
      websiteId: job.websiteId,
      organizationId: job.organizationId,
    });

    const clients =
      this.deps.prismaFactory?.() ??
      (() => {
        const base = createBasePrismaClient();
        return { base, tenant: createTenantPrismaClient(createBasePrismaClient()) };
      })();

    try {
      return await runWithTenant(
        { organizationId: job.organizationId, actorId: job.actorId ?? null },
        async () => this.execute(clients.tenant, job, config, log),
      );
    } finally {
      await clients.tenant.$disconnect().catch(() => undefined);
      await clients.base.$disconnect().catch(() => undefined);
    }
  }

  private async execute(
    tenant: TenantPrismaClient,
    job: CrawlSessionJobData,
    config: CrawlConfig,
    log: Logger,
  ): Promise<Record<string, unknown>> {
    const startedAt = Date.now();
    const session = await tenant.crawlSession.findFirst({ where: { id: job.crawlSessionId } });
    if (!session) throw new Error(`Crawl session ${job.crawlSessionId} not found`);
    const website = await tenant.website.findFirst({ where: { id: job.websiteId } });
    if (!website) throw new Error(`Website ${job.websiteId} not found`);

    // Cancel-before-start: the API may cancel while this job waits in Redis.
    if (session.status === "CANCELLED") {
      await tenant.crawlSession.update({
        where: { id: job.crawlSessionId },
        data: { status: "CANCELLED", completedAt: new Date(), stats: { pagesCrawled: 0, pagesFailed: 0 } },
      });
      log.info("crawl session was cancelled before execution started");
      return { sessionId: job.crawlSessionId, status: "CANCELLED", pagesCrawled: 0 };
    }
    await tenant.crawlSession.update({
      where: { id: job.crawlSessionId },
      // Preserve PAUSED (pause pressed before the job started) — the loop polls.
      data: { status: session.status === "PAUSED" ? "PAUSED" : "RUNNING", startedAt: session.startedAt ?? new Date(), config },
    });

    const origin = new URL(website.url).origin;
    const stats = {
      pagesCrawled: 0,
      pagesFailed: 0,
      skippedRobots: 0,
      ssrfBlocked: 0,
      durationMs: 0,
      robotsTxt: undefined as unknown,
      sitemap: undefined as unknown,
    };

    try {
      // --- robots.txt -------------------------------------------------------
      let robots: RobotsTxt = { groups: [], sitemaps: [], valid: true, errors: [] };
      let robotsError: string | undefined;
      if (config.respectRobotsTxt) {
        try {
          const robotsResult = await this.fetcher.fetchText(`${origin}/robots.txt`);
          robots =
            robotsResult.statusCode >= 400
              ? { groups: [], sitemaps: [], valid: true, errors: [] }
              : parseRobotsTxt(robotsResult.body);
          if (robotsResult.statusCode >= 400) robotsError = `robots.txt returned HTTP ${robotsResult.statusCode}`;
        } catch (error) {
          robotsError = error instanceof Error ? error.message : String(error);
          robots = { groups: [], sitemaps: [], valid: false, errors: [robotsError] };
        }
      }
      stats.robotsTxt = {
        respected: config.respectRobotsTxt,
        valid: robots.valid,
        errors: [...(robotsError ? [robotsError] : []), ...robots.errors],
        sitemaps: robots.sitemaps,
      };

      // --- sitemap discovery -------------------------------------------------
      const sitemap = await new SitemapService(this.fetcher).discover(website.url, robots.sitemaps);
      stats.sitemap = {
        valid: sitemap.valid,
        urlsFound: sitemap.urls.length,
        fetchedFrom: sitemap.fetchedFrom,
        errors: sitemap.errors,
      };

      const crawlDelay = getCrawlDelayMs(robots);
      const effectiveRateLimitMs = Math.max(config.rateLimitMs, config.respectRobotsTxt ? (crawlDelay ?? 0) : 0);

      // --- BFS over same-host URLs ------------------------------------------
      const existingPages = await tenant.websitePage.findMany({
        where: { websiteId: job.websiteId },
        select: { id: true, url: true },
        take: 10_000,
      });
      const pageIdByKey = new Map<string, string>();
      for (const page of existingPages) pageIdByKey.set(normalizeDedupeKey(page.url), page.id);

      const seen = new Set<string>(pageIdByKey.keys());
      const queue: Array<{ url: string; depth: number }> = [];
      const enqueue = (url: string, depth: number) => {
        const key = normalizeDedupeKey(url);
        if (seen.has(key)) return;
        seen.add(key);
        queue.push({ url, depth });
      };
      enqueue(website.url, 0);
      for (const url of sitemap.urls) {
        try {
          if (new URL(url).origin === origin) enqueue(url, 1);
        } catch {
          // Ignore malformed sitemap entries.
        }
      }

      const edgeHints: Array<{ fromKey: string; toKey: string; anchorText: string }> = [];
      let lastFetchAt = 0;
      let processedThisRun = 0;

      for (let index = 0; index < queue.length && processedThisRun < config.maxPages; index += 1) {
        await this.waitWhilePaused(tenant, job.crawlSessionId, log);
        const item = queue[index] as { url: string; depth: number };

        if (config.respectRobotsTxt) {
          let path = item.url;
          try {
            const parsed = new URL(item.url);
            path = `${parsed.pathname}${parsed.search}`;
          } catch {
            // fall through with raw value
          }
          if (!isPathAllowed(path, robots)) {
            stats.skippedRobots += 1;
            continue;
          }
        }

        const elapsed = Date.now() - lastFetchAt;
        if (effectiveRateLimitMs > 0 && lastFetchAt > 0 && elapsed < effectiveRateLimitMs) {
          await this.sleep(effectiveRateLimitMs - elapsed);
        }
        lastFetchAt = Date.now();

        let fetchResult: FetchResult;
        let rawResult: FetchResult | null = null;
        try {
          if (config.renderJs) {
            rawResult = await this.fetchWithRetry(item.url);
            fetchResult = await this.fetchWithRetry(item.url, { renderJs: true });
          } else {
            fetchResult = await this.fetchWithRetry(item.url);
          }
        } catch (error) {
          if (error instanceof SsrfBlockedError) {
            stats.ssrfBlocked += 1;
            log.warn({ url: item.url }, `ssrf blocked: ${error.message}`);
            processedThisRun += 1;
            continue;
          }
          stats.pagesFailed += 1;
          log.warn({ url: item.url }, `fetch failed: ${error instanceof Error ? error.message : String(error)}`);
          processedThisRun += 1;
          await this.persistStats(tenant, job.crawlSessionId, stats);
          continue;
        }
        processedThisRun += 1;

        const isHtml =
          fetchResult.contentType === null ||
          fetchResult.contentType.toLowerCase().includes("text/html") ||
          fetchResult.body.slice(0, 512).toLowerCase().includes("<html");
        const parsedFull = isHtml ? parseHtml(fetchResult.body, fetchResult.finalUrl) : null;
        const parsed: ParsedPage | null = parsedFull?.page ?? null;
        const structured = parsedFull?.structured ?? null;
        const rawTitle = rawResult && isHtml ? parseHtml(rawResult.body, rawResult.finalUrl).page.title : null;

        const pageKey = normalizeDedupeKey(fetchResult.finalUrl);
        const title = parsed?.title ?? null;
        const noindex =
          (parsed?.metaRobots?.toLowerCase().includes("noindex") ?? false) ||
          (fetchResult.headers["x-robots-tag"]?.toLowerCase().includes("noindex") ?? false);
        const pageData = {
          organizationId: job.organizationId,
          websiteId: job.websiteId,
          url: fetchResult.finalUrl,
          canonicalUrl: parsed?.canonicalUrl ?? null,
          depth: item.depth,
          statusCode: fetchResult.statusCode,
          contentType: fetchResult.contentType,
          title,
          metaDescription: parsed?.metaDescription ?? null,
          h1: parsed?.h1 ?? null,
          headings: parsed?.headings ?? [],
          wordCount: parsed?.wordCount ?? 0,
          internalLinks: parsed?.internalLinks.length ?? 0,
          externalLinks: parsed?.externalLinks.length ?? 0,
          imagesTotal: parsed?.imagesTotal ?? 0,
          imagesMissingAlt: parsed?.imagesMissingAlt ?? 0,
          loadTimeMs: fetchResult.responseTimeMs,
          renderType: fetchResult.rendered ? ("JAVASCRIPT" as const) : ("STATIC" as const),
          crawledAt: new Date(),
          hash: sha256Hex(fetchResult.body),
          metaRobots: parsed?.metaRobots ?? null,
          xRobotsTag: fetchResult.headers["x-robots-tag"] ?? null,
          isIndexable: fetchResult.statusCode < 400 && !noindex,
          rawContentHash: rawResult ? sha256Hex(rawResult.body) : sha256Hex(fetchResult.body),
          renderedContentHash: fetchResult.rendered ? sha256Hex(fetchResult.body) : null,
          rawTitle: fetchResult.rendered ? rawTitle : title,
          renderedTitle: fetchResult.rendered ? title : null,
          contentSignals: parsed?.contentSignals ?? {},
        };

        const existingPageId = pageIdByKey.get(pageKey) ?? pageIdByKey.get(normalizeDedupeKey(item.url));
        let pageId: string;
        if (existingPageId) {
          await tenant.websitePage.update({ where: { id: existingPageId }, data: pageData });
          pageId = existingPageId;
        } else {
          const created = await tenant.websitePage.create({ data: pageData });
          pageId = created.id;
          pageIdByKey.set(pageKey, pageId);
        }
        pageIdByKey.set(pageKey, pageId);

        await tenant.crawlResult.create({
          data: {
            organizationId: job.organizationId,
            crawlSessionId: job.crawlSessionId,
            pageId,
            url: fetchResult.requestedUrl,
            statusCode: fetchResult.statusCode,
            redirectChain: fetchResult.redirectChain,
            finalUrl: fetchResult.finalUrl,
            responseTimeMs: fetchResult.responseTimeMs,
            contentLength: Buffer.byteLength(fetchResult.body),
            contentHash: sha256Hex(fetchResult.body),
            headers: fetchResult.headers,
          },
        });

        if (structured && (structured.schemas.length > 0 || structured.invalidSchemas.length > 0)) {
          const types = [...new Set(structured.schemas.map((s) => String(s["@type"] ?? "")).filter(Boolean))];
          const analysisData = {
            organizationId: job.organizationId,
            websiteId: job.websiteId,
            pageId,
            schemas: structured.schemas,
            validSchemas: types,
            invalidSchemas: structured.invalidSchemas,
            eligibleRichResults: types.filter((t) => ELIGIBLE_RICH_RESULT_TYPES.has(t)),
            warnings: [] as unknown[],
            analyzedAt: new Date(),
          };
          const existingAnalysis = await tenant.structuredDataAnalysis.findFirst({ where: { pageId } });
          if (existingAnalysis) {
            await tenant.structuredDataAnalysis.update({ where: { id: existingAnalysis.id }, data: analysisData });
          } else {
            await tenant.structuredDataAnalysis.create({ data: analysisData });
          }
        }

        if (parsed) {
          for (const link of parsed.internalLinks) {
            edgeHints.push({ fromKey: pageKey, toKey: normalizeDedupeKey(link.href), anchorText: link.anchorText });
            if (item.depth < config.maxDepth) enqueue(link.href, item.depth + 1);
          }
        }

        stats.pagesCrawled += 1;
        if (processedThisRun % 10 === 0) await this.persistStats(tenant, job.crawlSessionId, stats);
      }

      // --- resolve link edges + inbound counts -------------------------------
      const edges = edgeHints
        .map((hint) => ({ fromPageId: pageIdByKey.get(hint.fromKey), toPageId: pageIdByKey.get(hint.toKey), anchorText: hint.anchorText }))
        .filter((e): e is { fromPageId: string; toPageId: string; anchorText: string } => Boolean(e.fromPageId && e.toPageId && e.fromPageId !== e.toPageId));
      if (edges.length > 0) {
        await tenant.pageLink.createMany({
          data: edges.map((edge) => ({
            organizationId: job.organizationId,
            fromPageId: edge.fromPageId,
            toPageId: edge.toPageId,
            crawlSessionId: job.crawlSessionId,
            anchorText: edge.anchorText,
          })),
          skipDuplicates: true,
        });
      }
      const pageIds = [...pageIdByKey.values()];
      if (pageIds.length > 0) {
        const inbound = await tenant.pageLink.groupBy({
          by: ["toPageId"],
          where: { toPageId: { in: pageIds } },
          _count: { toPageId: true },
        });
        const counts = new Map(inbound.map((row) => [row.toPageId, row._count.toPageId]));
        await Promise.all(
          pageIds.map((pageId) =>
            tenant.websitePage.update({
              where: { id: pageId },
              data: { inboundLinks: counts.get(pageId) ?? 0 },
            }),
          ),
        );
      }

      stats.durationMs = Date.now() - startedAt;
      await tenant.crawlSession.update({
        where: { id: job.crawlSessionId },
        data: { status: "COMPLETED", completedAt: new Date(), stats },
      });
      await tenant.website.update({
        where: { id: job.websiteId },
        data: { lastCrawledAt: new Date() },
      });
      log.info({ stats }, "crawl session completed");
      // Module 7 trigger: organization broadcast that the crawl finished.
      await tenant.notification
        .create({
          data: {
            organizationId: job.organizationId,
            type: "CRAWL_COMPLETED",
            title: "Crawl completed",
            message: `Crawl finished: ${stats.pagesCrawled} page(s) crawled, ${stats.pagesFailed} failed.`,
            data: {
              websiteId: job.websiteId,
              crawlSessionId: job.crawlSessionId,
              pagesCrawled: stats.pagesCrawled,
              pagesFailed: stats.pagesFailed,
            },
          },
        })
        .catch((error: unknown) =>
          log.warn({ err: error instanceof Error ? error.message : String(error) }, "crawl completion notification failed"),
        );
      return { sessionId: job.crawlSessionId, status: "COMPLETED", ...stats, edgesResolved: edges.length };
    } catch (error) {
      stats.durationMs = Date.now() - startedAt;
      if (error instanceof CrawlCancelledError) {
        await tenant.crawlSession.update({
          where: { id: job.crawlSessionId },
          data: { status: "CANCELLED", completedAt: new Date(), stats },
        }).catch(() => undefined);
        log.info({ stats }, "crawl session cancelled");
        return { sessionId: job.crawlSessionId, status: "CANCELLED", ...stats };
      }
      const message = error instanceof Error ? error.message : String(error);
      await tenant.crawlSession.update({
        where: { id: job.crawlSessionId },
        data: { status: "FAILED", completedAt: new Date(), error: message, stats },
      }).catch(() => undefined);
      log.error({ err: message }, "crawl session failed");
      throw error;
    }
  }

  private async fetchWithRetry(url: string, options: { renderJs?: boolean } = {}): Promise<FetchResult> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        return await this.fetcher.fetchPage(url, options);
      } catch (error) {
        if (error instanceof SsrfBlockedError) throw error;
        lastError = error;
        if (attempt < 2) await this.sleep(500 * 2 ** attempt);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /** Polls session state while PAUSED; throws CrawlCancelledError when cancelled. */
  private async waitWhilePaused(tenant: TenantPrismaClient, sessionId: string, log: Logger): Promise<void> {
    const waitedStart = Date.now();
    for (;;) {
      const session = await tenant.crawlSession.findFirst({
        where: { id: sessionId },
        select: { status: true },
      });
      if (!session || session.status === "CANCELLED") throw new CrawlCancelledError(sessionId);
      if (session.status !== "PAUSED") return;
      if (Date.now() - waitedStart > PAUSE_MAX_WAIT_MS) {
        throw new Error(`Crawl session ${sessionId} remained paused for too long — aborting job for later resume`);
      }
      log.debug("crawl paused — waiting for resume/cancel");
      await this.sleep(PAUSE_POLL_MS);
    }
  }

  private async persistStats(
    tenant: TenantPrismaClient,
    sessionId: string,
    stats: Record<string, unknown>,
  ): Promise<void> {
    await tenant.crawlSession.update({ where: { id: sessionId }, data: { stats } }).catch(() => undefined);
  }
}
