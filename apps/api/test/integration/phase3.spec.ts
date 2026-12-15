import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * Phase 3 (Module 2) HTTP integration tests: crawl orchestration controls,
 * technical audit persistence + issue workflow, PageSpeed degraded state,
 * structured-data validation, RBAC and tenant isolation.
 * Requires migrated/seeded DATABASE_URL + REDIS_URL; suites skip otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";
delete process.env.PAGESPEED_API_KEY;

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 3 Module 2 (crawler, technical audit, structured data)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://example-${suffix}.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let ownerUserId = "";
  let projectId = "";
  let websiteId = "";
  let seededSessionId = "";
  let missingTitleIssueId = "";

  const orgHeaders = (token: string, org: string) => ({
    authorization: `Bearer ${token}`,
    "x-organization-id": org,
  });

  beforeAll(async () => {
    const [{ AppModule }, prismaPkg] = await Promise.all([import("../../src/app.module.js"), import("@seo/prisma")]);
    const baseClient = prismaPkg.createBasePrismaClient();
    try {
      await prismaPkg.seedRbac(baseClient);
    } finally {
      await baseClient.$disconnect();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    await app.init();
    httpServer = app.getHttpServer();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it("registers accounts and creates project + website", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `owner3-${suffix}@example.com`, password: "supersecret1", organizationName: `Org3 ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });
    ownerUserId = owner.user.id;

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `outsider3-${suffix}@example.com`, password: "supersecret1", organizationName: `Org3B ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
    outsiderOrgId = outsider.organization?.id as string;

    const project = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `P3 ${suffix}`, type: "ECOMMERCE" })
      .expect(201);
    projectId = project.body.id as string;

    const website = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "P3 Website" })
      .expect(201);
    websiteId = website.body.id as string;
  });

  it("starts a crawl (202 + BullMQ job enqueued) and controls pause/resume/cancel", async () => {
    const started = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/crawl`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ maxPages: 25, maxDepth: 2 })
      .expect(202);
    expect(started.body.status).toBe("PENDING");
    const startedSessionId = started.body.id as string;

    // The BullMQ job must exist in Redis with our sanitized job id.
    const connection = new IORedis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
    const queue = new Queue("crawl", { connection });
    try {
      const job = await queue.getJob(`crawl-${startedSessionId}`);
      expect(job).toBeDefined();
      expect(job?.name).toBe("crawl:session");
    } finally {
      await queue.close();
      connection.disconnect();
    }

    // Cancel the pending session (worker is not running in API tests; the
    // persisted status flips and the worker aborts when it picks the job up).
    const cancelled = await request(httpServer)
      .post(`/api/v1/crawl-sessions/${startedSessionId}/cancel`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(cancelled.body.status).toBe("CANCELLED");
  });

  it("seeds crawl evidence pages for audit/structured-data", async () => {
    const longMeta = "y".repeat(180);
    const pageDefs: Array<Record<string, unknown>> = [
      {
        key: "home",
        path: "/",
        depth: 0,
        statusCode: 200,
        title: "Home Base Title Here",
        metaDescription: "A sufficiently long meta description for the homepage that passes the checks.",
        h1: "Home",
        headings: [
          { level: 1, text: "Home" },
          { level: 2, text: "Welcome" },
        ],
        wordCount: 600,
        inboundLinks: 0,
      },
      {
        key: "missing",
        path: "/missing-title",
        depth: 2,
        statusCode: 200,
        title: null,
        metaDescription: null,
        h1: null,
        headings: [{ level: 2, text: "Sub" }],
        wordCount: 40,
        imagesTotal: 3,
        imagesMissingAlt: 2,
        inboundLinks: 2,
      },
      {
        key: "long",
        path: "/long-everything",
        depth: 1,
        statusCode: 200,
        title: "x".repeat(80),
        metaDescription: longMeta,
        h1: "One",
        headings: [
          { level: 1, text: "One" },
          { level: 1, text: "Two" },
          { level: 3, text: "Three" },
        ],
        wordCount: 300,
        inboundLinks: 2,
      },
      {
        key: "notfound",
        path: "/gone",
        depth: 1,
        statusCode: 404,
        title: "Not found",
        metaDescription: "missing",
        h1: "404",
        headings: [{ level: 1, text: "404" }],
        wordCount: 12,
        inboundLinks: 1,
      },
      {
        key: "noindex",
        path: "/landing",
        depth: 1,
        statusCode: 200,
        title: "Landing Page Title",
        metaDescription: "Landing description that is long enough to pass the minimum checks now.",
        h1: "Landing",
        headings: [{ level: 1, text: "Landing" }],
        wordCount: 350,
        metaRobots: "noindex",
        inboundLinks: 3,
      },
      {
        key: "dup1",
        path: "/dup-one",
        depth: 1,
        statusCode: 200,
        title: "Duplicate One Title",
        metaDescription: "First duplicate description with enough length to be fine here.",
        h1: "Dup One",
        headings: [{ level: 1, text: "Dup One" }],
        wordCount: 320,
        inboundLinks: 1,
        hash: "duplicate-hash",
      },
      {
        key: "dup2",
        path: "/dup-two",
        depth: 1,
        statusCode: 200,
        title: "Duplicate Two Title",
        metaDescription: "Second duplicate description with enough length to be fine.",
        h1: "Dup Two",
        headings: [{ level: 1, text: "Dup Two" }],
        wordCount: 320,
        inboundLinks: 1,
        hash: "duplicate-hash",
      },
      {
        key: "paginated",
        path: "/blog?page=2",
        depth: 2,
        statusCode: 200,
        title: "Blog Page Two",
        metaDescription: "Second page of the blog listing with a long enough description.",
        h1: "Blog",
        headings: [{ level: 1, text: "Blog" }],
        wordCount: 280,
        inboundLinks: 2,
      },
    ];

    await prisma.withOrganization(orgId, ownerUserId, async () => {
      const session = await prisma.tenant.crawlSession.create({
        data: {
          organizationId: orgId,
          websiteId,
          projectId,
          status: "COMPLETED",
          startedAt: new Date(),
          completedAt: new Date(),
          stats: {
            pagesCrawled: pageDefs.length,
            robotsTxt: { valid: false, errors: ["bad robots line"] },
            sitemap: { valid: false, errors: ["sitemap 404"], urlsFound: 0 },
          },
        },
      });
      seededSessionId = session.id;

      const ids = new Map<string, string>();
      for (const def of pageDefs) {
        const { key, path, ...rest } = def as { key: string; path: string; [k: string]: unknown };
        const page = await prisma.tenant.websitePage.create({
          data: {
            organizationId: orgId,
            websiteId,
            url: `${base}${path}`,
            ...(rest as object),
          } as never,
        });
        ids.set(key, page.id);
      }

      await prisma.tenant.crawlResult.createMany({
        data: pageDefs.map((def) => ({
          organizationId: orgId,
          crawlSessionId: seededSessionId,
          pageId: ids.get(def.key as string) as string,
          url: `${base}${def.path as string}`,
          statusCode: (def.statusCode as number) ?? 200,
          redirectChain: [],
          responseTimeMs: 100,
          contentLength: 500,
          contentHash: `hash-${def.key as string}`,
          headers: {},
        })),
      });

      // Structured data extractions (as the crawler would store them).
      await prisma.tenant.structuredDataAnalysis.create({
        data: {
          organizationId: orgId,
          websiteId,
          pageId: ids.get("home") as string,
          schemas: [
            {
              "@type": "Product",
              name: "Widget Pro",
              offers: { "@type": "Offer", price: "9.99", priceCurrency: "USD" },
              aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "120" },
              __source: "json-ld",
            },
            { "@type": "Article", author: "Ada", __source: "microdata" },
          ],
          invalidSchemas: [{ source: "json-ld", error: "Unexpected token < in JSON at position 0" }],
          validSchemas: [],
          eligibleRichResults: [],
          warnings: [],
        },
      });
      await prisma.tenant.structuredDataAnalysis.create({
        data: {
          organizationId: orgId,
          websiteId,
          pageId: ids.get("missing") as string,
          schemas: [
            { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Q?" }], __source: "json-ld" },
            { "@type": "WebSite", name: "Ex", __source: "json-ld" },
          ],
          invalidSchemas: [],
          validSchemas: [],
          eligibleRichResults: [],
          warnings: [],
        },
      });
    });

    // Pause/resume/cancel state machine on a fresh RUNNING session.
    const running = await prisma.withOrganization(orgId, ownerUserId, async () =>
      prisma.tenant.crawlSession.create({
        data: { organizationId: orgId, websiteId, projectId, status: "RUNNING" },
      }),
    );
    const paused = await request(httpServer)
      .patch(`/api/v1/crawl-sessions/${running.id}/pause`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(paused.body.status).toBe("PAUSED");
    const resumed = await request(httpServer)
      .patch(`/api/v1/crawl-sessions/${running.id}/resume`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(resumed.body.status).toBe("RUNNING");
    // Completed session cannot pause.
    await request(httpServer)
      .patch(`/api/v1/crawl-sessions/${seededSessionId}/pause`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(409);
  });

  it("runs the technical audit and persists scored SeoAudit + issues", async () => {
    const run = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ crawlSessionId: seededSessionId })
      .expect(201);
    expect(run.body.issuesCreated).toBeGreaterThanOrEqual(10);
    expect(run.body.audit.score).toBeLessThan(100);
    expect(run.body.audit.breakdown.onPage.score).toBeGreaterThanOrEqual(0);
    expect(run.body.audit.breakdown.technical.score).toBeGreaterThanOrEqual(0);
    // No PageSpeed key in this environment → performance must degrade, not fabricate.
    expect(run.body.audit.breakdown.performance.status).toBe("unconfigured");

    const latest = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/audit/latest`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(latest.body.id).toBe(run.body.audit.id);

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const types = (issues.body.items as Array<{ type: string; id: string }>).map((i) => i.type);
    for (const expected of [
      "TITLE_MISSING",
      "META_DESCRIPTION_MISSING",
      "H1_MULTIPLE",
      "HEADING_HIERARCHY_SKIP",
      "THIN_CONTENT",
      "IMAGE_ALT_MISSING",
      "HTTP_4XX",
      "UNEXPECTED_NOINDEX",
      "DUPLICATE_CONTENT",
      "PAGINATION_NO_CANONICAL",
      "INVALID_ROBOTS_TXT",
      "INVALID_SITEMAP",
    ]) {
      expect(types, expected).toContain(expected);
    }
    missingTitleIssueId = (issues.body.items as Array<{ type: string; id: string }>).find(
      (i) => i.type === "TITLE_MISSING",
    )?.id as string;
  });

  it("issue inspector: detail + status workflow transitions", async () => {
    const detail = await request(httpServer)
      .get(`/api/v1/seo-issues/${missingTitleIssueId}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(detail.body.page.url).toContain("/missing-title");
    expect(detail.body.description.length).toBeGreaterThan(30);
    expect(detail.body.solution.length).toBeGreaterThan(20);

    const inProgress = await request(httpServer)
      .patch(`/api/v1/seo-issues/${missingTitleIssueId}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ status: "IN_PROGRESS" })
      .expect(200);
    expect(inProgress.body.status).toBe("IN_PROGRESS");
    expect(inProgress.body.resolvedAt).toBeNull();

    const fixed = await request(httpServer)
      .patch(`/api/v1/seo-issues/${missingTitleIssueId}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ status: "FIXED" })
      .expect(200);
    expect(fixed.body.resolvedAt).not.toBeNull();
  });

  it("performance endpoint degrades explicitly without a PageSpeed key", async () => {
    const res = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/performance`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(res.body.status).toBe("unconfigured");
    expect(res.body.lab).toBeNull();
    expect(res.body.field).toBeNull();
    expect(res.body.source).toBe("unavailable");
    expect(res.body.message).toContain("PAGESPEED_API_KEY");

    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/performance?url=https://other.example.com/x`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(400);
  });

  it("structured data validation over stored crawl extractions", async () => {
    const res = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/structured-data`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(res.body.summary.totalSchemas).toBeGreaterThanOrEqual(4);
    expect(res.body.summary.invalidSchemas).toBeGreaterThanOrEqual(2);

    const home = (res.body.pages as Array<{ url: string; validations: Array<{ type: string | null; valid: boolean; eligibleRichResult: boolean; missingRequired: string[] }> }>).find(
      (p) => p.url.endsWith("/"),
    );
    const product = home?.validations.find((v) => v.type === "Product");
    expect(product?.valid).toBe(true);
    expect(product?.eligibleRichResult).toBe(true);
    const article = home?.validations.find((v) => v.type === "Article");
    expect(article?.valid).toBe(false);
    expect(article?.missingRequired).toContain("headline");

    const analyzed = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/structured-data/analyze`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(analyzed.body.analyzedPages).toBeGreaterThanOrEqual(2);

    // Persisted verdicts are visible in the DB.
    const row = await prisma.base.structuredDataAnalysis.findFirst({
      where: { websiteId },
      orderBy: { analyzedAt: "desc" },
    });
    expect(row?.validSchemas).toBeDefined();
  });

  it("tenant isolation + RBAC deny cross-tenant access and viewer mutations", async () => {
    // Outsider cannot read audit/issues/structured data of owner's website (404 tenant isolation).
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/audit/latest`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/structured-data`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .send({})
      .expect(404);
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/crawl`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .send({})
      .expect(404);

    // Invite outsider as VIEWER into owner's org: reads allowed where permitted, mutations denied.
    await request(httpServer)
      .post(`/api/v1/organizations/${orgId}/members/invite`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ email: outsider.user.email, roleName: "VIEWER" })
      .expect(201);
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/crawl`)
      .set(orgHeaders(outsider.accessToken, orgId))
      .send({})
      .expect(403);
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(outsider.accessToken, orgId))
      .send({})
      .expect(403);
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues`)
      .set(orgHeaders(outsider.accessToken, orgId))
      .expect(403);
  });
});
