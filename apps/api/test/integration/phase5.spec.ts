import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptText } from "@seo/crypto";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * Phase 5 (Module 4) HTTP integration tests: AEO audit scoring/persistence,
 * entity extraction/graph/consistency, AI provider demo state + encrypted
 * connect + BullMQ check enqueue, dashboard/trends shapes, tenant isolation.
 * Requires migrated/seeded DATABASE_URL + REDIS_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 5 Module 4 (AEO, GEO AI visibility, entities)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://p5-${suffix}.example.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let ownerUserId = "";
  let projectId = "";
  let websiteId = "";
  let acmeEntityId = "";
  let promptId = "";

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

  it("registers accounts, project, website and seeds AEO-rich + thin pages with structured data", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `owner5-${suffix}@example.com`, password: "supersecret1", organizationName: `Org5 ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });
    ownerUserId = owner.user.id;

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `outsider5-${suffix}@example.com`, password: "supersecret1", organizationName: `Org5B ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
    outsiderOrgId = outsider.organization?.id as string;

    const project = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `P5 ${suffix}`, type: "SAAS" })
      .expect(201);
    projectId = project.body.id as string;
    const website = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "P5 Site" })
      .expect(201);
    websiteId = website.body.id as string;

    await prisma.withOrganization(orgId, ownerUserId, async () => {
      const strong = await prisma.tenant.websitePage.create({
        data: {
          organizationId: orgId,
          websiteId,
          url: `${base}/guide`,
          depth: 1,
          title: "SEO Guide",
          h1: "SEO Guide",
          headings: [
            { level: 1, text: "SEO Guide" },
            { level: 2, text: "What is SEO?" },
            { level: 2, text: "How does SEO work?" },
          ],
          wordCount: 1400,
          statusCode: 200,
          contentSignals: {
            qnaBlocks: 2,
            definitionCount: 1,
            listCount: 2,
            tableCount: 1,
            citationCount: 3,
            questionHeadings: ["What is SEO?", "How does SEO work?"],
            hasAuthorOrDate: true,
            faqSchemaPresent: true,
          },
        },
      });
      const thin = await prisma.tenant.websitePage.create({
        data: {
          organizationId: orgId,
          websiteId,
          url: `${base}/thin`,
          depth: 1,
          title: "Thin",
          h1: "Thin",
          headings: [{ level: 1, text: "Thin" }],
          wordCount: 60,
          statusCode: 200,
          contentSignals: { qnaBlocks: 0, definitionCount: 0, listCount: 0, tableCount: 0, citationCount: 0, questionHeadings: [], hasAuthorOrDate: false, faqSchemaPresent: false },
        },
      });
      await prisma.tenant.structuredDataAnalysis.create({
        data: {
          organizationId: orgId,
          websiteId,
          pageId: strong.id,
          schemas: [
            {
              "@type": "Organization",
              name: "Acme Corp",
              url: base,
              sameAs: ["https://www.wikidata.org/wiki/Q424242", "https://www.linkedin.com/company/acme"],
              __source: "json-ld",
            },
            {
              "@type": "Product",
              name: "Widget Pro",
              brand: { "@type": "Brand", name: "Acme" },
              offers: { "@type": "Offer", price: "49.00", priceCurrency: "USD", availability: "https://schema.org/InStock" },
              __source: "json-ld",
            },
          ],
          invalidSchemas: [],
          validSchemas: [],
          eligibleRichResults: [],
          warnings: [],
        },
      });
      await prisma.tenant.structuredDataAnalysis.create({
        data: {
          organizationId: orgId,
          websiteId,
          pageId: thin.id,
          schemas: [],
          invalidSchemas: [],
          validSchemas: [],
          eligibleRichResults: [],
          warnings: [],
        },
      });
      void thin;
    });
  });

  it("AEO overview scores pages; audit persists ContentAnalysis + AEO issues", async () => {
    const overview = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/aeo`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(overview.body.disclaimer).toContain("NOT a guaranteed AI citation rule");
    const guide = (overview.body.pages as Array<{ url: string; score: number }>).find((p) => p.url.endsWith("/guide"));
    const thin = (overview.body.pages as Array<{ url: string; score: number }>).find((p) => p.url.endsWith("/thin"));
    expect(guide?.score).toBeGreaterThan(70);
    expect(thin?.score).toBeLessThan(40);

    const run = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/aeo/audit`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(run.body.issuesCreated).toBeGreaterThanOrEqual(3);
    expect(run.body.averageScore).toBeGreaterThan(0);

    const issues = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/seo-issues?limit=100`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const types = (issues.body.items as Array<{ type: string }>).map((i) => i.type);
    expect(types).toContain("AEO_NO_QA_BLOCKS");
    expect(types).toContain("AEO_WEAK_CITATIONS");
    expect(types).toContain("AEO_THIN_ANSWER");
  });

  it("entity extraction registers entities, mentions, relationships; consistency flags missing identifiers", async () => {
    const extracted = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/entities/extract`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(200);
    expect(extracted.body.entitiesFound).toBeGreaterThanOrEqual(2);

    const list = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/entities`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const names = (list.body as Array<{ name: string; id: string; type: string }>).map((e) => e.name);
    expect(names).toContain("Acme Corp");
    expect(names).toContain("Widget Pro");
    acmeEntityId = (list.body as Array<{ id: string; name: string }>).find((e) => e.name === "Acme Corp")?.id as string;

    const graph = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/entities/graph`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(graph.body.nodes.length).toBeGreaterThanOrEqual(2);
    expect(graph.body.edges.length).toBeGreaterThanOrEqual(1);

    const consistency = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/entities/consistency`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const alertTypes = (consistency.body.alerts as Array<{ type: string }>).map((a) => a.type);
    // Widget Pro has no sameAs identifiers in the seed.
    expect(alertTypes).toContain("MISSING_IDENTIFIER");

    // Manual registry CRUD + relationship editor + mention record.
    const brand = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/entities`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "Globex", type: "BRAND", description: "Rival brand" })
      .expect(201);
    const rel = await request(httpServer)
      .post(`/api/v1/entities/${acmeEntityId}/relationships`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ toEntityId: brand.body.id, type: "competesWith" })
      .expect(201);
    expect(rel.body.type).toBe("competesWith");

    const mention = await request(httpServer)
      .post(`/api/v1/entities/${acmeEntityId}/mentions`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ sourceUrl: "https://news.example.com/acme-story", mentionText: "Acme Corp expands" })
      .expect(201);
    expect(mention.body.sourceUrl).toContain("news.example.com");

    const mentions = await request(httpServer)
      .get(`/api/v1/entities/${acmeEntityId}/mentions?limit=50`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(mentions.body.items.length).toBeGreaterThanOrEqual(1);
  });

  it("AI providers start in explicit demo state; connect encrypts the key; checks enqueue", async () => {
    const providersBefore = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-search/providers`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(providersBefore.body.demo).toBe(true);
    expect((providersBefore.body.providers as Array<{ configured: boolean }>).every((p) => !p.configured)).toBe(true);

    const prompt = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/ai-prompts`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ prompt: "best seo tool for agencies" })
      .expect(201);
    promptId = prompt.body.id as string;

    // No provider configured → explicit unconfigured demo result, never fabricated checks.
    const unconfigured = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/ai-visibility/check`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(202);
    expect(unconfigured.body.status).toBe("unconfigured");
    expect(unconfigured.body.demo).toBe(true);
    expect(unconfigured.body.queued).toBe(0);

    const connected = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/ai-search/providers/PERPLEXITY/connect`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ apiKey: "pplx-test-key-123456" })
      .expect(201);
    expect(connected.body.configured).toBe(true);

    // Encrypted at rest.
    const integrations = await prisma.base.integration.findMany({ where: { organizationId: orgId, type: "PERPLEXITY" } });
    expect(integrations).toHaveLength(1);
    const creds = await prisma.base.apiCredential.findMany({ where: { integrationId: integrations[0]?.id as string } });
    expect(creds[0]?.encryptedData).not.toContain("pplx-test-key-123456");
    const decrypted = decryptText(
      { cipherText: creds[0]?.encryptedData as string, iv: creds[0]?.iv as string, authTag: creds[0]?.authTag as string },
      process.env["ENCRYPTION_MASTER_KEY"] as string,
    );
    expect(JSON.parse(decrypted)).toMatchObject({ apiKey: "pplx-test-key-123456" });

    const queued = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/ai-visibility/check`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(202);
    expect(queued.body.status).toBe("queued");
    expect(queued.body.queued).toBeGreaterThanOrEqual(1);

    // Job really sits in Redis on the ai-visibility queue.
    const connection = new IORedis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
    const queue = new Queue("ai-visibility", { connection });
    try {
      const jobId = (queued.body.jobIds as string[])[0] as string;
      const job = await queue.getJob(jobId);
      expect(job).toBeDefined();
      expect(job?.name).toBe("ai-visibility:check");
    } finally {
      await queue.close();
      connection.disconnect();
    }

    const dashboard = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-visibility`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(dashboard.body.demo).toBe(false);
    expect(dashboard.body.totalChecks).toBe(0); // worker has not run in this suite

    const trends = await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-visibility/trends?days=30`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(trends.body.series).toEqual([]);
  });

  it("tenant isolation: outsider sees no AEO/entity/AI data for owner's project (404)", async () => {
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/aeo`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/entities`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-visibility`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-search/providers`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
  });
});
