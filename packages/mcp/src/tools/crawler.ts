/** SEO Crawler MCP tools: crawl triggering + read-only inspection of crawled data. */

import { z } from "zod";
import type { ToolDefinition } from "../types.js";
import { zodToJsonSchema } from "../types.js";
import { enqueueCrawlSession, tenantPrisma, withToolDb } from "./_db.js";

const WebsiteIdSchema = z.string().cuid();
const PageIdSchema = z.string().cuid();
const LimitSchema = z.coerce.number().int().min(1).max(500).default(100);

const crawlWebsiteInput = z.object({
  websiteId: WebsiteIdSchema.describe("Website to crawl"),
  maxDepth: z.coerce.number().int().min(1).max(10).default(3),
  maxPages: z.coerce.number().int().min(1).max(1000).default(100),
  renderJs: z.boolean().default(false),
  respectRobotsTxt: z.boolean().default(true),
});
const crawlWebsiteOutput = z.object({
  sessionId: z.string(),
  jobId: z.string(),
  status: z.string(),
  websiteUrl: z.string(),
  message: z.string(),
});

const getPageDataInput = z.object({ pageId: PageIdSchema.describe("WebsitePage id") });
const getPageDataOutput = z.object({
  page: z.object({
    id: z.string(), url: z.string(), title: z.string().nullable(), metaDescription: z.string().nullable(),
    h1: z.string().nullable(), statusCode: z.number().nullable(), depth: z.number(),
    pageType: z.string(), isIndexable: z.boolean(), wordCount: z.number(),
    internalLinks: z.number(), externalLinks: z.number(),
    imagesTotal: z.number(), imagesMissingAlt: z.number(), crawledAt: z.string().nullable(),
  }).nullable(),
  message: z.string(),
});

const websiteLimitInput = z.object({
  websiteId: WebsiteIdSchema.describe("Website to inspect"),
  limit: LimitSchema,
});
const brokenLinksOutput = z.object({
  broken: z.array(z.object({
    pageId: z.string(), url: z.string(), statusCode: z.number(), title: z.string().nullable(),
    depth: z.number(), crawledAt: z.string().nullable(),
  })),
  total: z.number(),
  message: z.string(),
});
const redirectChainsOutput = z.object({
  chains: z.array(z.object({
    fromUrl: z.string(), toUrl: z.string(), statusCode: z.number(), chainLength: z.number(),
  })),
  total: z.number(),
  message: z.string(),
});

const pageMetadataInput = z.object({
  websiteId: WebsiteIdSchema.describe("Website to inspect"),
  onlyIssues: z.boolean().default(true).describe("Only return pages with metadata issues"),
  limit: LimitSchema,
});
const pageMetadataOutput = z.object({
  pages: z.array(z.object({
    pageId: z.string(), url: z.string(), title: z.string().nullable(), metaDescription: z.string().nullable(),
    h1: z.string().nullable(), issue: z.string(),
  })),
  total: z.number(),
  message: z.string(),
});

type CrawlWebsiteInput = z.infer<typeof crawlWebsiteInput>;

export const crawlerTools: ToolDefinition[] = [
  {
    name: "crawl_website",
    description: "Starts a real crawl session for a website (persisted CrawlSession + BullMQ job handled by the crawler worker).",
    scope: "write",
    requiredPermissions: ["crawl:execute"],
    inputSchema: crawlWebsiteInput,
    outputSchema: crawlWebsiteOutput,
    inputJsonSchema: zodToJsonSchema(crawlWebsiteInput),
    async handler(input, context) {
      const { websiteId, maxDepth, maxPages, renderJs, respectRobotsTxt } = input as CrawlWebsiteInput;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const website = await prisma.website.findFirst({
          where: { id: websiteId },
          select: { id: true, url: true, projectId: true },
        });
        if (!website) return { ok: false, error: "Website not found" };
        const config = { maxDepth, maxPages, renderJs, respectRobotsTxt };
        const session = await prisma.crawlSession.create({
          data: {
            organizationId: context.organizationId,
            websiteId,
            projectId: website.projectId,
            status: "PENDING",
            config,
          },
        });
        const jobId = await enqueueCrawlSession({
          organizationId: context.organizationId,
          actorId: context.actorId,
          crawlSessionId: session.id,
          websiteId,
          projectId: website.projectId,
          config,
          idempotencyKey: `crawl-${session.id}`,
        });
        return {
          ok: true,
          data: {
            sessionId: session.id,
            jobId,
            status: "QUEUED",
            websiteUrl: website.url,
            message: `Crawl queued for ${website.url} (maxDepth=${maxDepth}, maxPages=${maxPages}); the crawler worker executes it with robots.txt/SSRF protections.`,
          },
        };
      });
    },
  },
  {
    name: "get_page_data",
    description: "Returns crawled data for a specific page (title, meta, H1, links, status code).",
    scope: "read",
    requiredPermissions: ["crawl:read"],
    inputSchema: getPageDataInput,
    outputSchema: getPageDataOutput,
    inputJsonSchema: zodToJsonSchema(getPageDataInput),
    async handler(input, context) {
      const { pageId } = input as z.infer<typeof getPageDataInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const page = await prisma.websitePage.findFirst({
          where: { id: pageId },
          select: {
            id: true, url: true, title: true, metaDescription: true, h1: true,
            statusCode: true, depth: true, pageType: true, isIndexable: true,
            wordCount: true, internalLinks: true, externalLinks: true,
            imagesTotal: true, imagesMissingAlt: true, crawledAt: true,
          },
        });
        if (!page) return { ok: true, data: { page: null, message: "Page not found" } };
        return {
          ok: true,
          data: {
            page: { ...page, crawledAt: page.crawledAt?.toISOString() ?? null },
            message: "Page data retrieved from the latest crawl",
          },
        };
      });
    },
  },
  {
    name: "get_broken_links",
    description: "Lists pages with 4xx/5xx status codes (broken links) for a website.",
    scope: "read",
    requiredPermissions: ["crawl:read"],
    inputSchema: websiteLimitInput,
    outputSchema: brokenLinksOutput,
    inputJsonSchema: zodToJsonSchema(websiteLimitInput),
    async handler(input, context) {
      const { websiteId, limit } = input as z.infer<typeof websiteLimitInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const pages = await prisma.websitePage.findMany({
          where: { websiteId, statusCode: { gte: 400 } },
          orderBy: { crawledAt: "desc" },
          take: limit,
          select: { id: true, url: true, title: true, statusCode: true, depth: true, crawledAt: true },
        });
        const broken = pages.map((p) => ({
          pageId: p.id, url: p.url, statusCode: p.statusCode ?? 0, title: p.title ?? null,
          depth: p.depth, crawledAt: p.crawledAt?.toISOString() ?? null,
        }));
        return { ok: true, data: { broken, total: broken.length, message: `${broken.length} broken page(s) found` } };
      });
    },
  },
  {
    name: "get_redirect_chains",
    description: "Lists redirecting pages (3xx) detected by the crawler for a website.",
    scope: "read",
    requiredPermissions: ["crawl:read"],
    inputSchema: websiteLimitInput,
    outputSchema: redirectChainsOutput,
    inputJsonSchema: zodToJsonSchema(websiteLimitInput),
    async handler(input, context) {
      const { websiteId, limit } = input as z.infer<typeof websiteLimitInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const pages = await prisma.websitePage.findMany({
          where: { websiteId, statusCode: { gte: 300, lt: 400 } },
          orderBy: { crawledAt: "desc" },
          take: limit,
          select: { url: true, canonicalUrl: true, statusCode: true },
        });
        const chains = pages.map((p) => ({
          fromUrl: p.url, toUrl: p.canonicalUrl ?? "", statusCode: p.statusCode ?? 0, chainLength: 1,
        }));
        return { ok: true, data: { chains, total: chains.length, message: `${chains.length} redirecting page(s) found` } };
      });
    },
  },
  {
    name: "get_page_metadata",
    description: "Returns on-page metadata (title, meta description, H1); with onlyIssues=true only pages missing values.",
    scope: "read",
    requiredPermissions: ["crawl:read"],
    inputSchema: pageMetadataInput,
    outputSchema: pageMetadataOutput,
    inputJsonSchema: zodToJsonSchema(pageMetadataInput),
    async handler(input, context) {
      const { websiteId, onlyIssues, limit } = input as z.infer<typeof pageMetadataInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const pages = await prisma.websitePage.findMany({
          where: {
            websiteId,
            ...(onlyIssues
              ? { OR: [{ title: null }, { title: "" }, { metaDescription: null }, { metaDescription: "" }, { h1: null }, { h1: "" }] }
              : {}),
          },
          orderBy: { crawledAt: "desc" },
          take: limit,
          select: { id: true, url: true, title: true, metaDescription: true, h1: true },
        });
        const out = pages.map((p) => {
          const issues: string[] = [];
          if (!p.title) issues.push("missing title");
          if (!p.metaDescription) issues.push("missing meta description");
          if (!p.h1) issues.push("missing H1");
          return {
            pageId: p.id, url: p.url, title: p.title ?? null,
            metaDescription: p.metaDescription ?? null, h1: p.h1 ?? null,
            issue: issues.join(", ") || "none",
          };
        });
        return {
          ok: true,
          data: { pages: out, total: out.length, message: `${out.length} page(s) with metadata${onlyIssues ? " issues" : ""}` },
        };
      });
    },
  },
];
