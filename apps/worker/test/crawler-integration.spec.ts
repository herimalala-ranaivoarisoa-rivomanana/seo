import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { createBasePrismaClient, createTenantPrismaClient } from "@seo/prisma";
import { CrawlerService } from "../src/crawler/crawler.service.js";
import { SafeFetcher } from "../src/crawler/fetcher.service.js";
import { SsrfProtectionService } from "../src/crawler/ssrf-protection.service.js";

/**
 * Crawler integration test: runs a full BFS session against an in-memory
 * fake fetcher (no external network) and asserts real DB persistence —
 * deduplication, page/link/result rows and structured-data extraction.
 * Requires DATABASE_URL; skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

function htmlPage(title: string, links: string[], extraHead = ""): string {
  const anchors = links.map((href) => `<a href="${href}">${href}</a>`).join("\n");
  return `<!doctype html><html><head><title>${title}</title>${extraHead}</head><body><h1>${title}</h1><p>${"word ".repeat(30)}</p>${anchors}</body></html>`;
}

describeDb("CrawlerService integration (fake fetcher, real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const origin = `https://crawl-${suffix}.example.com`;
  let organizationId = "";
  let projectId = "";
  let websiteId = "";
  let sessionId = "";

  const pages: Record<string, string> = {
    [`${origin}/`]: htmlPage("Home", ["/a", "/a", "/b", "/redir", "/private"]),
    [`${origin}/a`]: htmlPage(
      "Page A",
      ["/b", "/c"],
      `<script type="application/ld+json">{"@type":"Product","name":"Widget","offers":{"@type":"Offer","price":"3.50","priceCurrency":"USD"}}</script>`,
    ),
    [`${origin}/b`]: htmlPage("Page B", ["/"]),
    [`${origin}/c`]: htmlPage("Page C", []),
    [`${origin}/private`]: htmlPage("Private", []),
  };

  beforeAll(async () => {
    const org = await base.organization.create({
      data: { name: `CrawlOrg ${suffix}`, slug: `crawl-org-${suffix}` },
    });
    organizationId = org.id;
    const project = await base.project.create({
      data: { organizationId, name: `CrawlProject ${suffix}`, type: "CONTENT" },
    });
    projectId = project.id;
    const website = await base.website.create({
      data: { organizationId, projectId, url: origin, name: "Crawl Site" },
    });
    websiteId = website.id;
    const session = await base.crawlSession.create({
      data: { organizationId, websiteId, projectId, status: "PENDING" },
    });
    sessionId = session.id;
  });

  afterAll(async () => {
    await base.$disconnect();
  });

  it("crawls, dedupes, respects robots.txt and persists pages/links/results", async () => {
    const fetcher = new SafeFetcher({
      ssrf: new SsrfProtectionService(async () => ["93.184.216.34"]),
      fetchFn: async (url) => {
        const text = async () => "";
        const headers = {
          get: (name: string) => (name.toLowerCase() === "content-type" ? "text/html" : null),
          entries: () => [["content-type", "text/html"]][Symbol.iterator](),
        };
        if (url === `${origin}/robots.txt`) {
          return {
            status: 200,
            headers,
            text: async () => "User-agent: *\nDisallow: /private\n",
          };
        }
        if (url === `${origin}/sitemap.xml`) {
          return {
            status: 200,
            headers,
            text: async () =>
              `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/a</loc></url></urlset>`,
          };
        }
        if (url === `${origin}/redir`) {
          return {
            status: 301,
            headers: {
              get: (name: string) => (name.toLowerCase() === "location" ? "/a" : null),
              entries: () => [["location", "/a"]][Symbol.iterator](),
            },
            text,
          };
        }
        const body = pages[url];
        if (!body) {
          return { status: 404, headers, text: async () => "<html><body>not found</body></html>" };
        }
        return { status: 200, headers, text: async () => body };
      },
    });

    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new CrawlerService(pino({ level: "silent" }), {
      fetcher,
      prismaFactory: () => ({ base, tenant }),
      sleep: async () => undefined,
    });

    const result = await service.runSession({
      organizationId,
      crawlSessionId: sessionId,
      websiteId,
      projectId,
      config: { maxDepth: 3, maxPages: 50, rateLimitMs: 0, respectRobotsTxt: true },
    });

    expect(result.status).toBe("COMPLETED");
    expect(result.pagesCrawled as number).toBeGreaterThanOrEqual(4);

    const storedPages = await base.websitePage.findMany({
      where: { websiteId },
      orderBy: { url: "asc" },
    });
    const urls = storedPages.map((p) => p.url);
    // Home glob: origin + "/" stored as finalUrl from fetch (normalized by URL).
    expect(urls.some((u) => u === `${origin}/` || u === origin)).toBe(true);
    expect(urls).toContain(`${origin}/a`);
    expect(urls).toContain(`${origin}/b`);
    expect(urls).toContain(`${origin}/c`);
    // robots.txt disallowed path never persisted as a page; the duplicate
    // /a links and the /redir → /a redirect did not create duplicate rows.
    expect(urls).not.toContain(`${origin}/private`);
    expect(new Set(urls).size).toBe(urls.length);

    const results = await base.crawlResult.findMany({ where: { crawlSessionId: sessionId } });
    expect(results.length).toBeGreaterThanOrEqual(4);
    const redirectResult = results.find((r) => r.url === `${origin}/redir`);
    expect(redirectResult?.finalUrl).toBe(`${origin}/a`);

    const links = await base.pageLink.findMany({ where: { organizationId } });
    expect(links.length).toBeGreaterThanOrEqual(3);

    const pageA = storedPages.find((p) => p.url === `${origin}/a`);
    expect(pageA).toBeDefined();
    expect(pageA?.inboundLinks).toBeGreaterThanOrEqual(1);
    const analysis = await base.structuredDataAnalysis.findFirst({ where: { pageId: pageA?.id } });
    expect(analysis).not.toBeNull();
    const schemas = analysis?.schemas as Array<{ "@type"?: string }>;
    expect(schemas?.some((s) => s["@type"] === "Product")).toBe(true);

    const session = await base.crawlSession.findUnique({ where: { id: sessionId } });
    expect(session?.status).toBe("COMPLETED");
    const stats = session?.stats as { robotsTxt?: { valid?: boolean }; sitemap?: { urlsFound?: number } };
    expect(stats.robotsTxt?.valid).toBe(true);
    expect(stats.sitemap?.urlsFound).toBeGreaterThanOrEqual(1);

    await tenant.$disconnect();
  });
});
