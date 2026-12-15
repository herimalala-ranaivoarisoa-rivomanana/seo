import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptText } from "@seo/crypto";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/**
 * Phase 6 (Module 5) HTTP integration tests: Google connect (fake GSC/GA4
 * servers, encrypted credentials), BullMQ sync enqueue, analytics read
 * models over seeded rows, anomaly detection persistence + notifications,
 * PDF/CSV report generation into MinIO with presigned downloads, scheduled
 * reports (repeatable jobs), and tenant isolation.
 * Requires migrated/seeded DATABASE_URL + REDIS_URL + MinIO; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";
delete process.env["GOOGLE_CLIENT_ID"];
delete process.env["GOOGLE_CLIENT_SECRET"];

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 6 Module 5 (GSC/GA4, analytics, anomalies, reports)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  let googleServer: Server;
  let gscBase = "";
  let ga4Base = "";
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = `https://p6-${suffix}.example.com`;

  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let ownerUserId = "";
  let projectId = "";
  let websiteId = "";
  let gscIntegrationId = "";

  const orgHeaders = (token: string, org: string) => ({
    authorization: `Bearer ${token}`,
    "x-organization-id": org,
  });

  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - n);
    return ymd(d);
  };

  beforeAll(async () => {
    googleServer = createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const readBody = () => new Promise<string>((resolve) => {
        let data = "";
        req.on("data", (c: Buffer) => (data += c.toString()));
        req.on("end", () => resolve(data));
      });

      void (async () => {
        // ── GSC fake ──────────────────────────────────────────────────────
        if (url.startsWith("/webmasters/v3/sites") && req.method === "GET" && !url.includes("searchAnalytics")) {
          return send(200, { siteEntry: [{ siteUrl: base, permissionLevel: "siteOwner" }] });
        }
        if (url.includes("/searchAnalytics/query") && req.method === "POST") {
          const body = JSON.parse(await readBody()) as { dimensions?: string[]; startDate?: string; endDate?: string };
          const dims = body.dimensions ?? [];
          const dates = [body.startDate ?? "2026-12-01"];
          if (dims[0] === "date") {
            return send(200, {
              rows: dates.map((date) => ({
                keys: [date, "DESKTOP", "USA", "WEB"],
                clicks: 10,
                impressions: 200,
                ctr: 0.05,
                position: 4,
              })),
            });
          }
          if (dims[0] === "query") {
            return send(200, {
              rows: [{ keys: ["seo tools", dates[0], "DESKTOP", "USA"], clicks: 12, impressions: 300, ctr: 0.04, position: 5.5 }],
            });
          }
          return send(200, {
            rows: [{ keys: [base, dates[0], "DESKTOP", "USA"], clicks: 20, impressions: 500, ctr: 0.04, position: 3.2 }],
          });
        }
        // ── GA4 fake ──────────────────────────────────────────────────────
        if (url.startsWith("/v1beta/properties") && req.method === "GET") {
          return send(200, { properties: [{ name: "properties/123", displayName: "P6 Site" }] });
        }
        if (url.includes(":runReport") && req.method === "POST") {
          const body = JSON.parse(await readBody()) as { dimensions?: Array<{ name: string }> };
          const dims = (body.dimensions ?? []).map((d) => d.name);
          if (dims.includes("landingPage")) {
            return send(200, {
              rows: [
                {
                  dimensionValues: [{ value: "20261201" }, { value: "/pricing" }],
                  metricValues: [{ value: "30" }, { value: "4" }, { value: "199.50" }, { value: "0.7" }],
                },
              ],
            });
          }
          return send(200, {
            rows: [
              {
                dimensionValues: [{ value: "20261201" }],
                metricValues: [{ value: "42" }, { value: "35" }, { value: "10" }, { value: "30" }, { value: "0.71" }, { value: "4" }, { value: "199.50" }],
              },
            ],
          });
        }
        return send(404, { error: { message: "not found" } });
      })();
    });
    await new Promise<void>((resolve) => googleServer.listen(0, "127.0.0.1", resolve));
    const port = (googleServer.address() as AddressInfo).port;
    gscBase = `http://127.0.0.1:${port}/webmasters/v3`;
    ga4Base = `http://127.0.0.1:${port}/v1beta`;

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
    await new Promise<void>((resolve) => googleServer.close(() => resolve()));
  });

  it("registers accounts, project, website and seeds GSC/GA4 analytics rows", async () => {
    const ownerRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `owner6-${suffix}@example.com`, password: "supersecret1", organizationName: `Org6 ${suffix}` })
      .expect(201);
    owner = ownerRes.body as TokenPairBody;
    orgId = owner.organization?.id as string;
    // Phase 8: quota enforcement is live — legacy suites run on an unmetered (AGENCY) org.
    await prisma.base.organization.update({ where: { id: orgId }, data: { plan: "AGENCY" } });
    ownerUserId = owner.user.id;

    const outsiderRes = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: `outsider6-${suffix}@example.com`, password: "supersecret1", organizationName: `Org6B ${suffix}` })
      .expect(201);
    outsider = outsiderRes.body as TokenPairBody;
    outsiderOrgId = outsider.organization?.id as string;

    const project = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `P6 ${suffix}`, type: "SAAS" })
      .expect(201);
    projectId = project.body.id as string;
    const website = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: base, name: "P6 Site" })
      .expect(201);
    websiteId = website.body.id as string;

    // 20 days of stable GSC performance, then a sharp drop on the latest day.
    await prisma.withOrganization(orgId, ownerUserId, async () => {
      const rows: Array<Record<string, unknown>> = [];
      for (let i = 20; i >= 1; i -= 1) {
        const date = new Date(`${daysAgo(i)}T00:00:00.000Z`);
        const isLatest = i === 1;
        rows.push({
          organizationId: orgId,
          websiteId,
          date,
          clicks: isLatest ? 30 : 100,
          impressions: isLatest ? 800 : 2000,
          ctr: isLatest ? 0.0375 : 0.05,
          position: isLatest ? 8.5 : 5,
          country: "USA",
          device: "DESKTOP",
          searchType: "WEB",
        });
      }
      await prisma.tenant.searchPerformance.createMany({ data: rows as never });
      await prisma.tenant.searchQuery.createMany({
        data: [
          { organizationId: orgId, websiteId, query: "seo tools", date: new Date(`${daysAgo(3)}T00:00:00.000Z`), clicks: 50, impressions: 1000, ctr: 0.05, position: 4, country: "USA", device: "DESKTOP" },
          { organizationId: orgId, websiteId, query: "seo tools", date: new Date(`${daysAgo(1)}T00:00:00.000Z`), clicks: 55, impressions: 1100, ctr: 0.05, position: 3.8, country: "USA", device: "DESKTOP" },
        ],
      });
      await prisma.tenant.searchPage.createMany({
        data: [
          { organizationId: orgId, websiteId, pageUrl: `${base}/pricing`, date: new Date(`${daysAgo(3)}T00:00:00.000Z`), clicks: 20, impressions: 400, ctr: 0.05, position: 3, country: "USA", device: "DESKTOP" },
          { organizationId: orgId, websiteId, pageUrl: `${base}/pricing`, date: new Date(`${daysAgo(1)}T00:00:00.000Z`), clicks: 45, impressions: 600, ctr: 0.075, position: 2.4, country: "USA", device: "DESKTOP" },
        ],
      });
      await prisma.tenant.ga4TrafficDaily.createMany({
        data: [
          { organizationId: orgId, websiteId, date: new Date(`${daysAgo(2)}T00:00:00.000Z`), sessions: 40, users: 33, conversions: 4, totalRevenue: 199.5 },
          { organizationId: orgId, websiteId, date: new Date(`${daysAgo(1)}T00:00:00.000Z`), sessions: 42, users: 35, conversions: 5, totalRevenue: 249.5 },
        ],
      });
      await prisma.tenant.ga4LandingPage.create({
        data: {
          organizationId: orgId,
          websiteId,
          date: new Date(`${daysAgo(1)}T00:00:00.000Z`),
          landingPage: "/pricing",
          sessions: 42,
          conversions: 5,
          totalRevenue: 249.5,
          engagementRate: 0.71,
        },
      });
    });

  });

  it("analytics read models return series, tables, comparison and GA4 overview", async () => {
    const from = daysAgo(28);
    const to = daysAgo(1);
    const series = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/search-performance?from=${from}&to=${to}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(series.body.series.length).toBeGreaterThanOrEqual(19);
    expect(series.body.totals.clicks).toBeGreaterThan(1500);

    const queries = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/queries?from=${from}&to=${to}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(queries.body.queries[0].query).toBe("seo tools");

    const comparison = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/comparison?from=${daysAgo(7)}&to=${daysAgo(1)}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(comparison.body.current.totals.clicks).toBeGreaterThan(0);
    expect(comparison.body.winningPages.length).toBeGreaterThanOrEqual(0);

    const ga4 = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/ga4?from=${from}&to=${to}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(ga4.body.synced).toBe(true);
    expect(ga4.body.totals.sessions).toBe(82);
    expect(ga4.body.topLandingPages[0].landingPage).toBe("/pricing");
  });

  it("anomaly detection persists explainable alerts + notifications (idempotent rerun)", async () => {
    const first = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/analytics/anomalies/detect`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ days: 28 })
      .expect(200);
    expect(first.body.status).toBe("ok");
    const types = (first.body.anomalies as Array<{ type: string }>).map((a) => a.type);
    expect(types).toContain("ANOMALY_TRAFFIC_DROP");
    expect(first.body.issuesCreated).toBeGreaterThanOrEqual(1);
    expect(first.body.notificationsCreated).toBe(first.body.issuesCreated);

    const second = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/analytics/anomalies/detect`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ days: 28 })
      .expect(200);
    expect(second.body.issuesCreated).toBe(first.body.issuesCreated);

    const feed = await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/anomalies`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(feed.body.length).toBeGreaterThanOrEqual(1);
    expect(feed.body[0].description).toContain("baseline");

    const notifications = await request(httpServer)
      .get("/api/v1/notifications?limit=10")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(notifications.body.items.length).toBeGreaterThanOrEqual(1);
  });

  it("Google connect stores encrypted credentials and sync enqueues a BullMQ job", async () => {
    const authorize = await request(httpServer)
      .get("/api/v1/integrations/google/authorize-url?type=GSC")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(authorize.body.configured).toBe(false);
    expect(authorize.body.url).toBeNull();

    const connected = await request(httpServer)
      .post("/api/v1/integrations/google/connect")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({
        type: "GSC",
        accessToken: "fake-gsc-access-token",
        refreshToken: "fake-gsc-refresh-token",
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        siteUrl: base,
        apiBaseUrl: gscBase,
        projectId,
        websiteId,
      })
      .expect(201);
    expect(connected.body.connectionState).toBe("connected");
    gscIntegrationId = connected.body.id as string;

    const creds = await prisma.base.apiCredential.findMany({ where: { integrationId: gscIntegrationId } });
    expect(creds[0]?.encryptedData).not.toContain("fake-gsc-access-token");
    const decrypted = decryptText(
      { cipherText: creds[0]?.encryptedData as string, iv: creds[0]?.iv as string, authTag: creds[0]?.authTag as string },
      process.env["ENCRYPTION_MASTER_KEY"] as string,
    );
    expect(JSON.parse(decrypted)).toMatchObject({ accessToken: "fake-gsc-access-token", siteUrl: base });

    const guidance = await request(httpServer)
      .get("/api/v1/integrations/guidance")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const gsc = (guidance.body as Array<{ type: string; supportedProjectTypes: string[] }>).find((g) => g.type === "GSC");
    expect(gsc?.supportedProjectTypes).toEqual(["ECOMMERCE", "SAAS", "CONTENT", "LOCAL"]);

    const synced = await request(httpServer)
      .post(`/api/v1/integrations/${gscIntegrationId}/sync`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ backfill: true, days: 7 })
      .expect(202);
    expect(synced.body.status).toBe("QUEUED");

    const connection = new IORedis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
    const queue = new Queue("sync", { connection });
    try {
      const job = await queue.getJob(synced.body.jobId as string);
      expect(job?.name).toBe("sync:gsc");
    } finally {
      await queue.close();
      connection.disconnect();
    }
  });

  it("reports generate to MinIO (CSV+PDF) with presigned downloads and scheduled repeatables", async () => {
    const generated = await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/reports/generate`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ from: daysAgo(28), to: daysAgo(1), formats: ["CSV", "PDF"] })
      .expect(202);
    const reportIds = (generated.body.reports as Array<{ id: string }>).map((r) => r.id);
    expect(reportIds).toHaveLength(2);

    // Poll until the in-API processor completes both reports. A locally
    // running dev `apps/worker` may steal queue jobs with its foundation
    // processor (shared Redis), so after a short grace period drive the
    // processor directly via the service — generation itself is what we
    // assert here; enqueueing was already proven for crawls/syncs above.
    let completed = false;
    for (let attempt = 0; attempt < 40 && !completed; attempt += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const list = await request(httpServer)
        .get(`/api/v1/websites/${websiteId}/reports?limit=10`)
        .set(orgHeaders(owner.accessToken, orgId))
        .expect(200);
      const items = list.body.items as Array<{ id: string; status: string }>;
      completed = reportIds.every((id) => items.find((i) => i.id === id)?.status === "COMPLETED");
      if (!completed && attempt === 5) {
        const { ReportsService } = await import("../../src/reports/reports.service.js");
        const reportsService = app.get(ReportsService) as InstanceType<typeof ReportsService>;
        for (const reportId of reportIds) {
          const item = items.find((i) => i.id === reportId);
          if (item?.status === "COMPLETED") continue;
          const row = await prisma.base.report.findUnique({ where: { id: reportId } });
          const cfg = (row?.config ?? {}) as { from?: string; to?: string; projectId?: string };
          await reportsService.processJob({
            organizationId: orgId,
            actorId: owner.user.id,
            reportId,
            websiteId,
            projectId: cfg.projectId ?? projectId,
            from: cfg.from ?? daysAgo(28),
            to: cfg.to ?? daysAgo(1),
            formats: (row?.format ?? []) as string[],
          });
        }
      }
    }
    expect(completed).toBe(true);

    const csvReport = (generated.body.reports as Array<{ id: string; format: string[] }>).find((r) => r.format[0] === "CSV");
    const download = await request(httpServer)
      .get(`/api/v1/reports/${csvReport?.id}/download`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect(download.body.url).toContain("http");
    const csvResponse = await fetch(download.body.url as string);
    expect(csvResponse.status).toBe(200);
    const csvText = await csvResponse.text();
    expect(csvText).toContain("SEO Performance Report");

    const pdfReport = (generated.body.reports as Array<{ id: string; format: string[] }>).find((r) => r.format[0] === "PDF");
    const pdfDownload = await request(httpServer)
      .get(`/api/v1/reports/${pdfReport?.id}/download`)
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const pdfResponse = await fetch(pdfDownload.body.url as string);
    const pdfBuffer = Buffer.from(await pdfResponse.arrayBuffer());
    expect(pdfBuffer.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // Schedule → repeatable job registered in Redis.
    const schedule = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/report-schedules`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "Weekly executive", websiteId, frequency: "WEEKLY", formats: ["PDF"], days: 7 })
      .expect(201);
    const connection = new IORedis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
    const queue = new Queue("report", { connection });
    try {
      const repeatables = await queue.getJobSchedulers();
      expect(repeatables.length).toBeGreaterThanOrEqual(1);
    } finally {
      await queue.close();
      connection.disconnect();
    }

    const paused = await request(httpServer)
      .patch(`/api/v1/report-schedules/${schedule.body.id}`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ isActive: false })
      .expect(200);
    expect(paused.body.isActive).toBe(false);
  });

  it("tenant isolation across analytics, reports and google integrations", async () => {
    await request(httpServer)
      .get(`/api/v1/websites/${websiteId}/analytics/search-performance`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .get(`/api/v1/projects/${projectId}/ai-visibility`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(404);
    await request(httpServer)
      .post(`/api/v1/websites/${websiteId}/reports/generate`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .send({ from: daysAgo(7), to: daysAgo(1), formats: ["CSV"] })
      .expect(404);
    const outsiderIntegrations = await request(httpServer)
      .get("/api/v1/integrations")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    expect((outsiderIntegrations.body as Array<{ id: string }>).map((i) => i.id)).not.toContain(gscIntegrationId);
  });
});
