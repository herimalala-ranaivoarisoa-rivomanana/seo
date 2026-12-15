import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptText } from "@seo/crypto";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * Phase 4 (Module 3) HTTP integration tests: e-commerce/SaaS audits and
 * intent mapping, competitors compare, backlinks import/lost detection,
 * content clusters/briefs/calendar, CMS integrations against a fake
 * WordPress server (connect, encrypted credentials, human-approval gate),
 * product optimizer persistence, RBAC + tenant isolation.
 * Requires migrated/seeded DATABASE_URL + REDIS_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";
delete process.env["SHOPIFY_CLIENT_ID"];
delete process.env["SHOPIFY_CLIENT_SECRET"];

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 4 Module 3 (ecommerce, saas, cms, content, competitors, backlinks)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://p4-${suffix}.example.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let ownerUserId = "";
  let projectId = "";
  let websiteId = "";
  let pricingPageId = "";
  let blogPageId = "";
  let productPageId = "";
  let pricingKeywordId = "";

  // Fake WordPress server
  let wpServer: Server;
  let wpBase = "";
  let wpPatches: Array<{ url: string; body: string }> = [];
  let wpFailPatch = false;

  const orgHeaders = (token: string, org: string) => ({
    authorization: `Bearer ${token}`,
    "x-organization-id": org,
  });

  beforeAll(async () => {
    wpServer = createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      if (url.startsWith("/wp-json/wp/v2/users/me")) return send(200, { name: "Admin User" });
      if (url.startsWith("/wp-json/wp/v2/posts") && req.method === "GET") {
        return send(
          200,
          [
            { id: 11, title: { rendered: "Hello Post" }, excerpt: { rendered: "<p>Excerpt</p>" }, link: `${wpBase}/hello`, slug: "hello", status: "publish", yoast_head_json: { title: "Yoast Hello", description: "Yoast desc" } },
            { id: 12, title: { rendered: "Second Post" }, link: `${wpBase}/second`, slug: "second", status: "publish" },
          ],
          { "x-wp-totalpages": "1" },
        );
      }
      if (url.startsWith("/wp-json/wp/v2/pages")) return send(200, [], { "x-wp-totalpages": "1" });
      if (req.method === "PATCH" && url.startsWith("/wp-json/wp/v2/posts/")) {
        let body = "";
        req.on("data", (chunk: Buffer) => (body += chunk.toString()));
        req.on("end", () => {
          wpPatches.push({ url, body });
          if (wpFailPatch) return send(500, { code: "rest_server_error" });
          return send(200, { id: 11 });
        });
        return;
      }
      return send(404, { code: "rest_no_route" });
    });
    await new Promise<void>((resolve) => wpServer.listen(0, "127.0.0.1", resolve));
    wpBase = `http://127.0.0.1:${(wpServer.address() as AddressInfo).port}`;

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
    await new Promise<void>((resolve) => wpServer.close(() => resolve()));
  });

  it("registers accounts, project, website and seeds classified pages", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `owner4-${suffix}@example.com`, password: "supersecret1", organizationName: `Org4 ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });
    ownerUserId = owner.user.id;

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `outsider4-${suffix}@example.com`, password: "supersecret1", organizationName: `Org4B ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
    outsiderOrgId = outsider.organization?.id as string;

    const project = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `P4 ${suffix}`, type: "SAAS" })
      .expect(201);
    projectId = project.body.id as string;
    const website = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "P4 Site" })
      .expect(201);
    websiteId = website.body.id as string;

    const pageDefs = [
      { key: "home", path: "/", depth: 0, title: "Home Title Here", wordCount: 600, inboundLinks: 0 },
      { key: "product", path: "/products/widget", depth: 2, title: "Widget Pro", wordCount: 420, inboundLinks: 3 },
      { key: "category", path: "/categories/shoes", depth: 1, title: "Shoes Category", wordCount: 40, inboundLinks: 2 },
      { key: "filtered", path: "/clothing?color=red", depth: 1, title: "Clothing Red", wordCount: 260, inboundLinks: 1 },
      { key: "pricing", path: "/pricing", depth: 1, title: "Pricing Plans", wordCount: 500, inboundLinks: 5 },
      { key: "blog", path: "/blog/seo-tips", depth: 2, title: "SEO Tips Article", wordCount: 900, inboundLinks: 2 },
      { key: "compare", path: "/compare/acme-vs-rival", depth: 1, title: "Acme vs Rival", wordCount: 700, inboundLinks: 2 },
    ];
    await prisma.withOrganization(orgId, ownerUserId, async () => {
      for (const def of pageDefs) {
        const page = await prisma.tenant.websitePage.create({
          data: {
            organizationId: orgId,
            websiteId,
            url: `${base}${def.path}`,
            depth: def.depth,
            title: def.title,
            statusCode: 200,
            wordCount: def.wordCount,
            inboundLinks: def.inboundLinks,
          },
        });
        if (def.key === "pricing") pricingPageId = page.id;
        if (def.key === "blog") blogPageId = page.id;
        if (def.key === "product") productPageId = page.id;
      }
    });
  });

  it("e-commerce audit classifies pages and persists EC_* issues", async () => {
    const run = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/ecommerce/audit`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(run.body.issuesCreated).toBeGreaterThanOrEqual(3);
    expect(run.body.pagesByType["PRODUCT"]).toBe(1);
    expect(run.body.pagesByType["CATEGORY"]).toBe(1);
    expect(run.body.pagesByType["FILTERED"]).toBe(1);
    expect(run.body.pagesByType["PRICING"]).toBe(1);

    const product = await prisma.base.websitePage.findUnique({ where: { id: productPageId } });
    expect(product?.pageType).toBe("PRODUCT");

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const types = (issues.body.items as Array<{ type: string }>).map((i) => i.type);
    expect(types).toContain("EC_PRODUCT_NO_SCHEMA");
    expect(types).toContain("EC_CATEGORY_THIN");
    expect(types).toContain("EC_FILTERED_INDEXABLE");

    const overview = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/ecommerce/overview`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(overview.body.classified).toBe(true);
  });

  it("SaaS intent map detects mismatches + cannibalization; audit persists SAAS issues", async () => {
    const kw1 = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ term: "seo pricing", intent: "TRANSACTIONAL" })
      .expect(201);
    pricingKeywordId = kw1.body.id as string;
    await request(httpServer)
      .post(`/api/v1/keywords/${pricingKeywordId}/targets`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ pageId: pricingPageId, role: "PRIMARY" })
      .expect(201);

    const kw2 = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ term: "buy seo tool now", intent: "TRANSACTIONAL" })
      .expect(201);
    await request(httpServer)
      .post(`/api/v1/keywords/${kw2.body.id}/targets`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ pageId: blogPageId, role: "PRIMARY" })
      .expect(201);

    const kw3 = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ term: "seo tool pricing", intent: "TRANSACTIONAL" })
      .expect(201);
    await request(httpServer)
      .post(`/api/v1/keywords/${kw3.body.id}/targets`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ pageId: pricingPageId, role: "PRIMARY" })
      .expect(201);

    const map = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/intent-map`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(map.body.summary.mismatches).toBeGreaterThanOrEqual(1);
    expect(map.body.summary.cannibalizationGroups).toBeGreaterThanOrEqual(1);
    const transactional = (map.body.entries as Array<{ term: string; conversionGoal: string }>).find(
      (e) => e.term === "seo pricing",
    );
    expect(transactional?.conversionGoal).toBe("Signup / Purchase");

    const audit = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/saas/audit`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(audit.body.issuesCreated).toBeGreaterThanOrEqual(2);
    expect(audit.body.pagesByType["PRICING"]).toBe(1);
    expect(audit.body.pagesByType["COMPARISON"]).toBe(1);

    const overview = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/saas/overview`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    // Pricing + comparison exist → those gaps must not be reported.
    expect((overview.body.gaps as Array<{ type: string }>).map((g) => g.type)).not.toContain("SAAS_MISSING_PRICING_PAGE");
  });

  it("competitors CRUD + measured compare (external estimates explicitly null)", async () => {
    const competitor = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/competitors`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "Rival", domain: "rival.example.com", type: "DIRECT" })
      .expect(201);

    // Seed shadow website + pages + a keyword gap (measured data).
    await prisma.withOrganization(orgId, ownerUserId, async () => {
      const shadow = await prisma.tenant.website.create({
        data: {
          organizationId: orgId,
          projectId,
          url: "https://rival.example.com",
          name: "Competitor: Rival",
          type: "STAGING",
        },
      });
      await prisma.tenant.websitePage.createMany({
        data: [
          { organizationId: orgId, websiteId: shadow.id, url: "https://rival.example.com/products/x", depth: 1, title: "X", statusCode: 200 },
          { organizationId: orgId, websiteId: shadow.id, url: "https://rival.example.com/pricing", depth: 1, title: "Pricing", statusCode: 200 },
        ],
      });
      await prisma.tenant.keywordGap.create({
        data: {
          organizationId: orgId,
          competitorId: competitor.body.id,
          keywordId: pricingKeywordId,
          gapType: "THEY_RANK_WE_DONT",
          competitorPosition: 3,
          ourPosition: null,
        },
      });
    });

    const compare = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/competitors/compare`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const entry = (compare.body.comparisons as Array<{ measured: { structure: { competitor: { totalPages: number } }; keywordGaps: unknown[] }; externalEstimates: null }>)[0];
    expect(entry?.measured.structure.competitor.totalPages).toBe(2);
    expect(entry?.measured.keywordGaps).toHaveLength(1);
    expect(entry?.externalEstimates).toBeNull();
  });

  it("backlinks import dedupes, overview aggregates, lost detection marks missing", async () => {
    const imported = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/backlinks/import`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({
        source: "csv",
        rows: [
          { sourceUrl: "https://a.example.com/post1", targetUrl: `${base}/`, anchorText: "our product", linkType: "DOFOLLOW", domainAuthority: 40 },
          { sourceUrl: "https://b.example.com/post2", targetUrl: `${base}/`, anchorText: "click here", linkType: "NOFOLLOW", domainAuthority: 30 },
          { sourceUrl: "https://a.example.com/post1", targetUrl: `${base}/`, anchorText: "our product v2", linkType: "DOFOLLOW" },
        ],
      })
      .expect(201);
    expect(imported.body.imported).toBe(2);
    expect(imported.body.updated).toBe(1);

    const overview = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/backlinks/overview`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(overview.body.totalBacklinks).toBe(2);
    expect(overview.body.referringDomains).toBe(2);
    expect(overview.body.byLinkType["DOFOLLOW"]).toBe(1);
    expect(overview.body.byLinkType["NOFOLLOW"]).toBe(1);

    const lost = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/backlinks/detect-lost`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ liveSourceUrls: ["https://a.example.com/post1"] })
      .expect(201);
    expect(lost.body.markedLost).toBe(1);

    const lostList = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/backlinks?status=LOST`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(lostList.body.items).toHaveLength(1);
  });

  it("content clusters, authority from rankings, brief generation and calendar", async () => {
    // Seed a measured ranking for the pricing keyword.
    await prisma.withOrganization(orgId, ownerUserId, async () => {
      await prisma.tenant.keywordRanking.create({
        data: {
          organizationId: orgId,
          keywordId: pricingKeywordId,
          websiteId,
          position: 4,
          checkedAt: new Date(),
        },
      });
    });

    const cluster = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/content-clusters`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "Pricing Guides", targetKeywordId: pricingKeywordId })
      .expect(201);

    const authority = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/content-clusters/authority`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const entry = (authority.body.clusters as Array<{ clusterId: string; authorityScore: number | null }>).find(
      (c) => c.clusterId === cluster.body.id,
    );
    expect(entry?.authorityScore).toBe(91); // 100 - (4-1)*3

    const brief = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/content-briefs/generate`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ keywordId: pricingKeywordId, clusterId: cluster.body.id, dueDate: "2026-12-20" })
      .expect(201);
    expect(brief.body.status).toBe("BRIEF_READY");
    expect(brief.body.searchIntent).toBe("TRANSACTIONAL");
    expect(brief.body.targetWordCount).toBe(900);
    expect((brief.body.outline as string[]).length).toBeGreaterThanOrEqual(4);

    const calendar = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/editorial-calendar?month=2026-12`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(calendar.body.total).toBeGreaterThanOrEqual(1);
    expect(calendar.body.byDate["2026-12-20"]).toBeDefined();

    const published = await request(httpServer)
      .patch(`/api/v1/content-briefs/${brief.body.id}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ status: "PUBLISHED", publishedUrl: `${base}/pricing-guide` })
      .expect(200);
    expect(published.body.status).toBe("PUBLISHED");
  });

  it("WordPress connect encrypts credentials; metadata change applies only after approval", async () => {
    const connected = await request(httpServer)
      .post("/api/v1/integrations/wordpress/connect")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({
        siteUrl: wpBase,
        username: "admin",
        applicationPassword: "app-pass-1234-secret",
        projectId,
        websiteId,
      })
      .expect(201);
    expect(connected.body.connectionState).toBe("connected");
    const integrationId = connected.body.id as string;

    // Encrypted at rest: DB must not contain the plaintext password.
    const credential = await prisma.base.apiCredential.findFirst({ where: { integrationId_smallType: undefined } }).catch(() => null);
    void credential;
    const creds = await prisma.base.apiCredential.findMany({ where: { integrationId } });
    expect(creds).toHaveLength(1);
    expect(creds[0]?.encryptedData).not.toContain("app-pass-1234-secret");
    const decrypted = decryptText(
      { cipherText: creds[0]?.encryptedData as string, iv: creds[0]?.iv as string, authTag: creds[0]?.authTag as string },
      process.env["ENCRYPTION_MASTER_KEY"] as string,
    );
    expect(JSON.parse(decrypted)).toMatchObject({ username: "admin", applicationPassword: "app-pass-1234-secret" });

    // Seed a catalog item to propose a change against.
    const item = await prisma.withOrganization(orgId, ownerUserId, async () =>
      prisma.tenant.catalogItem.create({
        data: {
          organizationId: orgId,
          integrationId,
          kind: "POST",
          externalId: "11",
          title: "Hello Post",
          url: `${wpBase}/hello`,
          seoTitle: "Old Title",
          seoDescription: "Old desc",
          available: true,
          raw: {},
        },
      }),
    );

    const change = await request(httpServer)
      .post(`/api/v1/integrations/${integrationId}/metadata-changes`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ catalogItemId: item.id, title: "New SEO Title" })
      .expect(201);
    expect(change.body.status).toBe("PENDING_APPROVAL");
    expect(change.body.beforeState.title).toBe("Old Title");
    expect(wpPatches).toHaveLength(0); // nothing applied before approval

    // Viewer cannot approve: invite outsider as VIEWER into owner's org first.
    await request(httpServer)
      .post(`/api/v1/organizations/${orgId}/members/invite`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ email: outsider.user.email, roleName: "VIEWER" })
      .expect(201);
    await request(httpServer)
      .post(`/api/v1/metadata-changes/${change.body.id}/approve`)
      .set(orgHeaders(outsider.accessToken, orgId))
      .send({})
      .expect(403);
    expect(wpPatches).toHaveLength(0);

    // Owner approves → PATCH reaches the fake WordPress server exactly once.
    const approved = await request(httpServer)
      .post(`/api/v1/metadata-changes/${change.body.id}/approve`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(approved.body.status).toBe("APPLIED");
    expect(wpPatches).toHaveLength(1);
    expect(wpPatches[0]?.url).toContain("/wp-json/wp/v2/posts/11");
    expect(JSON.parse(wpPatches[0]?.body ?? "{}").meta["_yoast_wpseo_title"]).toBe("New SEO Title");

    const catalogAfter = await prisma.base.catalogItem.findUnique({ where: { id: item.id } });
    expect(catalogAfter?.seoTitle).toBe("New SEO Title");

    // Failing CMS → change recorded as FAILED, catalog unchanged.
    wpFailPatch = true;
    const change2 = await request(httpServer)
      .post(`/api/v1/integrations/${integrationId}/metadata-changes`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ catalogItemId: item.id, title: "Will Fail Title" })
      .expect(201);
    const failed = await request(httpServer)
      .post(`/api/v1/metadata-changes/${change2.body.id}/approve`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(failed.body.status).toBe("FAILED");
    expect(failed.body.error).toContain("500");
    wpFailPatch = false;
    const catalogAfterFail = await prisma.base.catalogItem.findUnique({ where: { id: item.id } });
    expect(catalogAfterFail?.seoTitle).toBe("New SEO Title");
  });

  it("Shopify authorize-url reports unconfigured explicitly; product optimizer persists recommendation", async () => {
    const authorize = await request(httpServer)
      .get(`/api/v1/integrations/shopify/authorize-url?shop=x.myshopify.com&redirectUri=http://localhost:3000/integrations`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(authorize.body.configured).toBe(false);
    expect(authorize.body.url).toBeNull();

    // Seed a thin product in the WP integration catalog and optimize it.
    const integrations = await request(httpServer)
      .get("/api/v1/integrations")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const integrationId = (integrations.body as Array<{ id: string }>)[0]?.id as string;
    const product = await prisma.withOrganization(orgId, ownerUserId, async () =>
      prisma.tenant.catalogItem.create({
        data: {
          organizationId: orgId,
          integrationId,
          kind: "PRODUCT",
          externalId: "99",
          title: "x".repeat(80),
          description: "",
          seoTitle: "x".repeat(80),
          price: null,
          available: true,
          imageUrl: null,
          raw: {},
        },
      }),
    );
    const analyzed = await request(httpServer)
      .post(`/api/v1/integrations/catalog/${product.id}/analyze`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    const types = (analyzed.body.issues as Array<{ type: string }>).map((i) => i.type);
    expect(types).toContain("EC_PRODUCT_TITLE_TOO_LONG");
    expect(types).toContain("EC_PRODUCT_DESCRIPTION_MISSING");
    expect(types).toContain("EC_PRODUCT_NO_PRICE");
    expect(types).toContain("EC_PRODUCT_NO_IMAGE");
    expect(analyzed.body.recommendation.type).toBe("OPTIMIZE_PAGE");
  });

  it("tenant isolation: outsider cannot access owner ecommerce/saas/integrations data", async () => {
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/ecommerce/overview`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/saas/overview`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/intent-map`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    const outsiderIntegrations = await request(httpServer)
      .get("/api/v1/integrations")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    expect(outsiderIntegrations.body).toHaveLength(0);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/backlinks/overview`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
  });
});
