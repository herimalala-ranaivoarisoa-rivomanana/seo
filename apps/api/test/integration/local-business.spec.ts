import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * LOCAL project LocalBusiness prioritization + integrations guidance
 * integration tests (project-type harmonization before Phase 6).
 * Requires migrated/seeded DATABASE_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";

const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("LOCAL LocalBusiness audit prioritization + integrations guidance", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://local-${suffix}.example.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let projectId = "";
  let websiteId = "";
  let homePageId = "";
  let sessionId = "";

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

  it("sets up a LOCAL project with a homepage and completed crawl session", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `local-owner-${suffix}@example.com`, password: "supersecret1", organizationName: `LocalOrg ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `local-outsider-${suffix}@example.com`, password: "supersecret1", organizationName: `LocalOrgB ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
    outsiderOrgId = outsider.organization?.id as string;

    const project = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `Bakery Site ${suffix}`, type: "LOCAL" })
      .expect(201);
    projectId = project.body.id as string;
    const website = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "Bakery" })
      .expect(201);
    websiteId = website.body.id as string;

    await prisma.withOrganization(orgId, owner.user.id, async () => {
      const page = await prisma.tenant.websitePage.create({
        data: {
          organizationId: orgId,
          websiteId,
          url: `${base}/`,
          depth: 0,
          title: "Acme Bakery — Fresh Daily",
          metaDescription: "Artisan bakery in the neighborhood serving sourdough, croissants and cakes baked fresh every morning.",
          h1: "Acme Bakery",
          headings: [
            { level: 1, text: "Acme Bakery" },
            { level: 2, text: "Visit Us" },
          ],
          wordCount: 420,
          statusCode: 200,
        },
      });
      homePageId = page.id;
      const session = await prisma.tenant.crawlSession.create({
        data: {
          organizationId: orgId,
          websiteId,
          projectId,
          status: "COMPLETED",
          stats: { robotsTxt: { valid: true, errors: [] }, sitemap: { valid: true, urlsFound: 1, errors: [] } },
        },
      });
      sessionId = session.id;
    });
  });

  it("technical audit flags LOCAL_BUSINESS_SCHEMA_MISSING when absent", async () => {
    const run = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ crawlSessionId: sessionId })
      .expect(201);

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const missing = (issues.body.items as Array<{ type: string; severity: string }>).find(
      (i) => i.type === "LOCAL_BUSINESS_SCHEMA_MISSING",
    );
    expect(missing).toBeDefined();
    expect(missing?.severity).toBe("HIGH");
    expect(run.body.issuesCreated).toBeGreaterThanOrEqual(1);
  });

  it("reports incomplete LocalBusiness properties, then clears after completion", async () => {
    await prisma.withOrganization(orgId, owner.user.id, async () => {
      await prisma.tenant.structuredDataAnalysis.create({
        data: {
          organizationId: orgId,
          websiteId,
          pageId: homePageId,
          schemas: [{ "@type": "LocalBusiness", name: "Acme Bakery", __source: "json-ld" }],
          invalidSchemas: [],
          validSchemas: [],
          eligibleRichResults: [],
          warnings: [],
        },
      });
    });

    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ crawlSessionId: sessionId })
      .expect(201);

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const items = issues.body.items as Array<{ type: string; technicalProof: { missingProperties?: string[] } }>;
    const incomplete = items.find((i) => i.type === "LOCAL_BUSINESS_SCHEMA_INCOMPLETE");
    expect(incomplete).toBeDefined();
    expect(incomplete?.technicalProof.missingProperties).toEqual(
      expect.arrayContaining(["address", "telephone", "openingHours", "geo"]),
    );
    expect(items.some((i) => i.type === "LOCAL_BUSINESS_SCHEMA_MISSING")).toBe(false);

    // Complete the schema → LocalBusiness issues clear on re-run.
    await prisma.withOrganization(orgId, owner.user.id, async () => {
      const analysis = await prisma.tenant.structuredDataAnalysis.findFirst({ where: { pageId: homePageId } });
      await prisma.tenant.structuredDataAnalysis.update({
        where: { id: analysis?.id as string },
        data: {
          schemas: [
            {
              "@type": "Bakery",
              name: "Acme Bakery",
              address: "1 Main Street",
              telephone: "+1 555 0100",
              openingHours: "Mo-Fr 09:00-17:00",
              geo: { "@type": "GeoCoordinates", latitude: 1, longitude: 2 },
              __source: "json-ld",
            },
          ],
        },
      });
    });
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/audit/run`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ crawlSessionId: sessionId })
      .expect(201);
    const after = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const types = (after.body.items as Array<{ type: string }>).map((i) => i.type);
    expect(types).not.toContain("LOCAL_BUSINESS_SCHEMA_MISSING");
    expect(types).not.toContain("LOCAL_BUSINESS_SCHEMA_INCOMPLETE");
  });

  it("integrations guidance exposes project-type harmonization", async () => {
    const res = await request(httpServer)
      .get("/api/v1/integrations/guidance")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const byType = new Map<string, { supportedProjectTypes: string[]; recommendedProjectTypes: string[]; status: string; activeByDefault?: boolean }>(
      (res.body as Array<{ type: string }>).map((e) => [e.type, e as never]),
    );
    expect(byType.get("WORDPRESS")?.supportedProjectTypes).toEqual(["CONTENT", "LOCAL", "SAAS"]);
    expect(byType.get("SHOPIFY")?.recommendedProjectTypes).toEqual(["ECOMMERCE"]);
    expect(byType.get("GSC")?.supportedProjectTypes).toEqual(["ECOMMERCE", "SAAS", "CONTENT", "LOCAL"]);
    expect(byType.get("GA4")?.status).toBe("available");
    expect(byType.get("CRAWLER")?.activeByDefault).toBe(true);
    expect(byType.get("CRAWLER")?.status).toBe("builtin");

    // Outsider with owner's org header is rejected by the organization guard.
    await request(httpServer)
      .get("/api/v1/integrations/guidance")
      .set(orgHeaders(outsider.accessToken, orgId))
      .expect(403);
    void outsiderOrgId;
  });
});
