import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * Phase 2 (Module 1) HTTP integration tests: Projects/Websites CRUD with
 * tenant isolation + RBAC, Crawl Visualizer endpoints over seeded crawl
 * data, Indexability Analyzer (evaluation + persisted SeoIssue), and the
 * Keyword Research Manager (intent classification, groups, page targets).
 * Requires a migrated, seeded DATABASE_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";

const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 2 Module 1 (projects, crawl, indexability, keywords)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://example-${suffix}.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let ownerUserId = "";
  let projectId = "";
  let websiteId = "";
  let sessionId = "";
  const pageIds = new Map<string, string>();
  let blogPageId = "";
  let guidesGroupId = "";
  let howToKeywordId = "";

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

  it("registers owner + outsider accounts", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `owner2-${suffix}@example.com`, password: "supersecret1", organizationName: `OrgA ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });
    ownerUserId = owner.user.id;

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `outsider2-${suffix}@example.com`, password: "supersecret1", organizationName: `OrgB ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
  });

  it("creates a project and a website; outsider gets 404 (no cross-tenant leak)", async () => {
    const projectRes = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `Main Project ${suffix}`, type: "ECOMMERCE" })
      .expect(201);
    projectId = projectRes.body.id as string;
    expect(projectRes.body.name).toContain("Main Project");

    const websiteRes = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "Main Website" })
      .expect(201);
    websiteId = websiteRes.body.id as string;

    // Duplicate website URL in the same project → 409.
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "Duplicate" })
      .expect(409);

    // Outsider (own org header, foreign project id) → 404.
    const outsiderOrgId = outsider.organization?.id as string;
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    // Outsider creating a website under the owner's project → 404.
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .send({ url: "https://evil.example.com", name: "Evil" })
      .expect(404);
    // Owner pointers list contains the project; outsider's list does not.
    const outsiderProjects = await request(httpServer)
      .get("/api/v1/projects")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    expect((outsiderProjects.body as Array<{ id: string }>).map((p) => p.id)).not.toContain(projectId);
  });

  it("seeds crawl data, then serves graph/tree/sessions/results", async () => {
    const pageDefs: Array<{
      key: string;
      path: string;
      depth: number;
      statusCode: number;
      title: string;
      canonicalUrl?: string;
      metaRobots?: string;
      inboundLinks: number;
      rawContentHash?: string;
      renderedContentHash?: string;
      rawTitle?: string;
      renderedTitle?: string;
      chain?: Array<{ url: string; statusCode: number }>;
      finalUrl?: string;
    }> = [
      { key: "home", path: "/", depth: 0, statusCode: 200, title: "Home", inboundLinks: 0 },
      { key: "blog", path: "/blog", depth: 1, statusCode: 200, title: "Blog", canonicalUrl: `${base}/blog`, inboundLinks: 1 },
      {
        key: "hidden",
        path: "/hidden",
        depth: 2,
        statusCode: 200,
        title: "Hidden",
        canonicalUrl: `${base}/hidden`,
        metaRobots: "noindex, nofollow",
        inboundLinks: 1,
        rawContentHash: "raw-hidden",
        renderedContentHash: "rendered-hidden",
        rawTitle: "Hidden raw",
        renderedTitle: "Hidden rendered",
      },
      {
        key: "old",
        path: "/old",
        depth: 1,
        statusCode: 301,
        title: "Old",
        inboundLinks: 1,
        chain: [
          { url: `${base}/old`, statusCode: 301 },
          { url: `${base}/mid`, statusCode: 301 },
        ],
        finalUrl: `${base}/blog`,
      },
      {
        key: "mid",
        path: "/mid",
        depth: 2,
        statusCode: 301,
        title: "Mid",
        inboundLinks: 1,
        chain: [{ url: `${base}/mid`, statusCode: 301 }],
        finalUrl: `${base}/blog`,
      },
      {
        key: "loop",
        path: "/loop",
        depth: 2,
        statusCode: 301,
        title: "Loop",
        inboundLinks: 1,
        chain: [
          { url: `${base}/loop`, statusCode: 301 },
          { url: `${base}/a`, statusCode: 301 },
          { url: `${base}/loop/`, statusCode: 301 },
        ],
      },
      { key: "orphan", path: "/orphan", depth: 2, statusCode: 200, title: "Orphan", inboundLinks: 0 },
      { key: "missing", path: "/missing", depth: 1, statusCode: 404, title: "Missing", inboundLinks: 1 },
      { key: "dupA", path: "/dup-a", depth: 1, statusCode: 200, title: "Dup A", canonicalUrl: `${base}/dup-target`, inboundLinks: 1 },
      { key: "dupB", path: "/dup-b", depth: 1, statusCode: 200, title: "Dup B", canonicalUrl: `${base}/dup-target`, inboundLinks: 1 },
      { key: "dupTarget", path: "/dup-target", depth: 1, statusCode: 200, title: "Dup Target", canonicalUrl: `${base}/dup-target`, inboundLinks: 2 },
    ];

    await prisma.withOrganization(orgId, ownerUserId, async () => {
      const session = await prisma.tenant.crawlSession.create({
        data: {
          organizationId: orgId,
          websiteId,
          projectId,
          status: "COMPLETED",
          stats: { pagesCrawled: pageDefs.length },
        },
      });
      sessionId = session.id;

      for (const def of pageDefs) {
        const page = await prisma.tenant.websitePage.create({
          data: {
            organizationId: orgId,
            websiteId,
            url: `${base}${def.path}`,
            depth: def.depth,
            statusCode: def.statusCode,
            title: def.title,
            inboundLinks: def.inboundLinks,
            ...(def.canonicalUrl ? { canonicalUrl: def.canonicalUrl } : {}),
            ...(def.metaRobots ? { metaRobots: def.metaRobots } : {}),
            ...(def.rawContentHash ? { rawContentHash: def.rawContentHash } : {}),
            ...(def.renderedContentHash ? { renderedContentHash: def.renderedContentHash } : {}),
            ...(def.rawTitle ? { rawTitle: def.rawTitle } : {}),
            ...(def.renderedTitle ? { renderedTitle: def.renderedTitle } : {}),
          },
        });
        pageIds.set(def.key, page.id);
        if (def.key === "blog") blogPageId = page.id;
      }

      await prisma.tenant.crawlResult.createMany({
        data: pageDefs.map((def) => ({
          organizationId: orgId,
          crawlSessionId: sessionId,
          pageId: pageIds.get(def.key) as string,
          url: `${base}${def.path}`,
          statusCode: def.statusCode,
          redirectChain: def.chain ?? [],
          ...(def.finalUrl ? { finalUrl: def.finalUrl } : {}),
          responseTimeMs: 120,
          contentLength: 1000,
          contentHash: `hash-${def.key}`,
          headers: {},
        })),
      });

      const linkPairs: Array<[string, string]> = [
        ["home", "blog"],
        ["home", "hidden"],
        ["home", "dupA"],
        ["home", "dupB"],
        ["blog", "old"],
        ["blog", "missing"],
        ["dupA", "dupTarget"],
        ["dupB", "dupTarget"],
        ["old", "mid"],
        ["mid", "loop"],
      ];
      await prisma.tenant.pageLink.createMany({
        data: linkPairs.map(([from, to]) => ({
          organizationId: orgId,
          fromPageId: pageIds.get(from) as string,
          toPageId: pageIds.get(to) as string,
          crawlSessionId: sessionId,
          anchorText: "link",
        })),
      });
    });

    const graphRes = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/crawl/graph`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(graphRes.body.nodes).toHaveLength(pageDefs.length);
    expect(graphRes.body.edges).toHaveLength(10);
    expect(graphRes.body.summary.brokenPages).toBeGreaterThanOrEqual(1);
    expect(graphRes.body.summary.redirectedPages).toBeGreaterThanOrEqual(3);
    expect(graphRes.body.summary.orphanPages).toBe(1);

    const shallow = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/crawl/graph?maxDepth=1`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(shallow.body.nodes.every((n: { depth: number }) => n.depth <= 1)).toBe(true);

    const treeRes = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/crawl-tree`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(treeRes.body.roots).toHaveLength(1);
    expect(treeRes.body.roots[0].path).toBe("/");
    const childPaths = (treeRes.body.roots[0].children as Array<{ path: string }>).map((c) => c.path);
    expect(childPaths).toContain("/blog");
    expect(childPaths).toContain("/hidden");

    const sessionsRes = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/crawl/sessions`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(sessionsRes.body).toHaveLength(1);

    const resultsRes = await request(httpServer)
      .get(`/api/v1/crawl-sessions/${sessionId}/results?statusCode=404`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(resultsRes.body.items).toHaveLength(1);
    expect(resultsRes.body.items[0].url).toContain("/missing");
  });

  it("indexability evaluation explains every blocked/duplicate page", async () => {
    const res = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/indexability`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const byPath = new Map<string, { indexable: boolean; blockedBy: string[]; issues: Array<{ type: string; description: string; solution: string }> }>(
      (res.body.pages as Array<{ url: string }>).map((p) => {
        const path = new URL(p.url).pathname;
        return [path, p as never];
      }),
    );

    const hidden = byPath.get("/hidden");
    expect(hidden?.indexable).toBe(false);
    expect(hidden?.blockedBy).toContain("meta-robots");
    expect(hidden?.issues.map((i) => i.type)).toContain("NOINDEX_META_ROBOTS");
    expect(hidden?.issues.map((i) => i.type)).toContain("RAW_RENDERED_DIFF");
    expect(hidden?.issues[0]?.description.length).toBeGreaterThan(30);
    expect(hidden?.issues[0]?.solution.length).toBeGreaterThan(30);

    expect(byPath.get("/missing")?.blockedBy).toContain("http-status");
    expect(byPath.get("/old")?.issues.map((i) => i.type)).toContain("REDIRECT_CHAIN");
    expect(byPath.get("/loop")?.issues.map((i) => i.type)).toContain("REDIRECT_LOOP");
    expect(byPath.get("/loop")?.blockedBy).toContain("redirect-loop");
    expect(byPath.get("/orphan")?.issues.map((i) => i.type)).toContain("ORPHAN_PAGE");
    expect(byPath.get("/dup-a")?.issues.map((i) => i.type)).toContain("DUPLICATE_CANONICAL");
    expect(byPath.get("/")?.indexable).toBe(true);
    expect(byPath.get("/")?.issues).toHaveLength(0);

    // Outsider (different org context) cannot evaluate owner's website:
    // tenant scoping makes the foreign website invisible → 404.
    const outsiderOrgId = outsider.organization?.id as string;
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/indexability`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
  });

  it("analyze persists SeoIssue rows idempotently", async () => {
    const first = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/indexability/analyze`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(first.body.issuesCreated).toBeGreaterThanOrEqual(8);

    const second = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/indexability/analyze`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(second.body.issuesCreated).toBe(first.body.issuesCreated);

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/indexability/issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const types = (issues.body.items as Array<{ type: string }>).map((i) => i.type);
    expect(types).toContain("NOINDEX_META_ROBOTS");
    expect(types).toContain("ORPHAN_PAGE");
    expect(types).toContain("DUPLICATE_CANONICAL");
  });

  it("keyword intent classification endpoint returns explainable intents", async () => {
    const cases: Array<[string, string]> = [
      ["buy wireless headphones", "TRANSACTIONAL"],
      ["best seo tools", "COMMERCIAL"],
      ["github login", "NAVIGATIONAL"],
      ["how to fix broken links", "INFORMATIONAL"],
    ];
    for (const [term, expected] of cases) {
      const res = await request(httpServer)
        .post(`/api/v1/projects/${projectId}/keywords/classify`)
        .set(orgHeaders(owner.accessToken, orgId))
        .send({ term })
        .expect(201);
      expect(res.body.intent).toBe(expected);
      expect(res.body.confidence).toBeGreaterThan(0.5);
      expect(res.body.rationale.length).toBeGreaterThan(10);
    }
  });

  it("keyword CRUD auto-classifies, groups, maps pages, and bulk-imports", async () => {
    // Auto-classified on create (no intent sent).
    const created = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ term: "how to fix broken links", volume: 1200, difficulty: 20 })
      .expect(201);
    howToKeywordId = created.body.id as string;
    expect(created.body.intent).toBe("INFORMATIONAL");

    // Duplicate term → 409.
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ term: "how to fix broken links", intent: "INFORMATIONAL" })
      .expect(409);

    // Bulk: 3 new + 1 duplicate of the created keyword.
    const bulk = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords/bulk`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({
        keywords: [
          { term: "buy seo tools", intent: "TRANSACTIONAL" },
          { term: "seo audit checklist" },
          { term: "how to fix broken links" },
        ],
      })
      .expect(201);
    expect(bulk.body.created).toBe(2);
    expect(bulk.body.skipped).toBe(1);

    // Group + assignment.
    const group = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keyword-groups`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "Guides", color: "#2563eb" })
      .expect(201);
    guidesGroupId = group.body.id as string;

    await request(httpServer)
      .post(`/api/v1/keyword-groups/${guidesGroupId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ keywordId: howToKeywordId })
      .expect(201);
    await request(httpServer)
      .post(`/api/v1/keyword-groups/${guidesGroupId}/keywords`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ keywordId: howToKeywordId })
      .expect(409);

    // Primary target mapping to the blog page.
    const target = await request(httpServer)
      .post(`/api/v1/keywords/${howToKeywordId}/targets`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ pageId: blogPageId, role: "PRIMARY" })
      .expect(201);
    expect(target.body.role).toBe("PRIMARY");
    await request(httpServer)
      .post(`/api/v1/keywords/${howToKeywordId}/targets`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ pageId: blogPageId, role: "SECONDARY" })
      .expect(409);

    // Keyword detail reflects groups + targets; list filters by group.
    const detail = await request(httpServer)
      .get(`/api/v1/keywords/${howToKeywordId}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(detail.body.groups).toHaveLength(1);
    expect(detail.body.targets).toHaveLength(1);

    const filtered = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/keywords?groupId=${guidesGroupId}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(filtered.body.items).toHaveLength(1);

    // Outsider isolation on keywords.
    const outsiderOrgId = outsider.organization?.id as string;
    await request(httpServer)
      .get(`/api/v1/keywords/${howToKeywordId}`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .send({ term: "intrusion attempt" })
      .expect(404);
  });

  it("RBAC: VIEWER member cannot create projects or keywords", async () => {
    await request(httpServer)
      .post(`/api/v1/organizations/${orgId}/members/invite`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ email: outsider.user.email, roleName: "VIEWER" })
      .expect(201);

    // Outsider session from register is still valid; VIEWER lacks project:create.
    await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(outsider.accessToken, orgId))
      .send({ name: "Viewer Project", type: "CONTENT" })
      .expect(403);
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/keywords`)
      .set(orgHeaders(outsider.accessToken, orgId))
      .send({ term: "viewer keyword" })
      .expect(403);
  });
});
