import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { encryptText } from "@seo/crypto";
import { createBasePrismaClient, createTenantPrismaClient } from "@seo/prisma";
import { GoogleSyncService } from "../src/sync/google-sync.service.js";

/**
 * Worker Google sync integration: real DB + fake GSC/GA4 HTTP servers.
 * Verifies incremental upserts are idempotent (re-runs do not duplicate)
 * and integration status transitions. Requires DATABASE_URL; skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("GoogleSyncService integration (fake Google APIs, real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let server: Server;
  let gscBase = "";
  let ga4Base = "";
  let organizationId = "";
  let projectId = "";
  let websiteId = "";
  let gscIntegrationId = "";
  let ga4IntegrationId = "";
  const siteUrl = `https://sync-${suffix}.example.com`;

  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - n);
    return ymd(d);
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      void (async () => {
        const readBody = () => new Promise<string>((resolve) => {
          let data = "";
          req.on("data", (c: Buffer) => (data += c.toString()));
          req.on("end", () => resolve(data));
        });
        if (url.startsWith("/webmasters/v3/sites") && req.method === "GET" && !url.includes("searchAnalytics")) {
          return send(200, { siteEntry: [{ siteUrl, permissionLevel: "siteOwner" }] });
        }
        if (url.includes("/searchAnalytics/query")) {
          const body = JSON.parse(await readBody()) as { dimensions?: string[]; startDate?: string };
          const dims = body.dimensions ?? [];
          const start = body.startDate ?? daysAgo(3);
          if (dims[0] === "date") {
            return send(200, { rows: [{ keys: [start, "DESKTOP", "USA", "WEB"], clicks: 10, impressions: 200, ctr: 0.05, position: 4 }] });
          }
          if (dims[0] === "query") {
            return send(200, { rows: [{ keys: ["seo tools", start, "DESKTOP", "USA"], clicks: 12, impressions: 300, ctr: 0.04, position: 5 }] });
          }
          return send(200, { rows: [{ keys: [`${siteUrl}/pricing`, start, "DESKTOP", "USA"], clicks: 20, impressions: 500, ctr: 0.04, position: 3 }] });
        }
        if (url.startsWith("/v1beta/properties") && req.method === "GET") {
          return send(200, { properties: [{ name: "properties/123", displayName: "P6" }] });
        }
        if (url.includes(":runReport")) {
          const body = JSON.parse(await readBody()) as { dimensions?: Array<{ name: string }> };
          const dims = (body.dimensions ?? []).map((d) => d.name);
          const dateVal = dims.includes("date") ? daysAgo(1).replace(/-/g, "") : "20261201";
          if (dims.includes("landingPage")) {
            return send(200, {
              rows: [
                {
                  dimensionValues: [{ value: dateVal }, { value: "/pricing" }],
                  metricValues: [{ value: "30" }, { value: "4" }, { value: "199.50" }, { value: "0.7" }],
                },
              ],
            });
          }
          return send(200, {
            rows: [
              {
                dimensionValues: [{ value: dateVal }],
                metricValues: [{ value: "42" }, { value: "35" }, { value: "10" }, { value: "30" }, { value: "0.71" }, { value: "4" }, { value: "199.50" }],
              },
            ],
          });
        }
        return send(404, { error: { message: "not found" } });
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    gscBase = `http://127.0.0.1:${port}/webmasters/v3`;
    ga4Base = `http://127.0.0.1:${port}/v1beta`;

    const org = await base.organization.create({ data: { name: `GSyncOrg ${suffix}`, slug: `gsync-org-${suffix}` } });
    organizationId = org.id;
    const project = await base.project.create({ data: { organizationId, name: `GSyncProj ${suffix}`, type: "SAAS" } });
    projectId = project.id;
    const website = await base.website.create({
      data: { organizationId, projectId, url: siteUrl, name: "GSync Site" },
    });
    websiteId = website.id;

    const masterKey = process.env["ENCRYPTION_MASTER_KEY"] as string;
    const mkIntegration = async (type: string, name: string, config: Record<string, unknown>, payload: Record<string, unknown>) => {
      const integration = await base.integration.create({
        data: { organizationId, type: type as never, name, config: config as never, status: "CONNECTED" },
      });
      const encrypted = encryptText(JSON.stringify(payload), masterKey);
      await base.apiCredential.create({
        data: {
          organizationId,
          integrationId: integration.id,
          name: `${type} token`,
          encryptedData: encrypted.cipherText,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
        },
      });
      return integration.id;
    };

    gscIntegrationId = await mkIntegration("GSC", "GSC", { siteUrl, websiteId, projectId }, {
      accessToken: "fake-gsc-token",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      siteUrl,
      apiBaseUrl: gscBase,
    });
    ga4IntegrationId = await mkIntegration("GA4", "GA4", { propertyId: "123", websiteId, projectId }, {
      accessToken: "fake-ga4-token",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      propertyId: "123",
      apiBaseUrl: ga4Base,
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await base.$disconnect();
  });

  it("syncs GSC rows idempotently", async () => {
    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new GoogleSyncService(pino({ level: "silent" }), {
      prismaFactory: () => ({ base, tenant }),
    });
    const job = {
      organizationId,
      integrationId: gscIntegrationId,
      websiteId,
      backfill: true,
      days: 7,
      idempotencyKey: `gsc-sync-${suffix}`,
    };
    const first = await service.runGscSync(job);
    expect(first.status).toBe("CONNECTED");
    expect(first.queryRows as number).toBeGreaterThanOrEqual(1);

    const countsAfterFirst = {
      perf: await base.searchPerformance.count({ where: { websiteId } }),
      queries: await base.searchQuery.count({ where: { websiteId } }),
      pages: await base.searchPage.count({ where: { websiteId } }),
    };
    expect(countsAfterFirst.perf).toBeGreaterThanOrEqual(1);
    expect(countsAfterFirst.queries).toBeGreaterThanOrEqual(1);

    // Re-run the SAME backfill window: upserts must dedupe by natural keys
    // (an incremental window legitimately fetches a new day).
    const second = await service.runGscSync({ ...job, backfill: true });
    expect(second.status).toBe("CONNECTED");
    const countsAfterSecond = {
      perf: await base.searchPerformance.count({ where: { websiteId } }),
      queries: await base.searchQuery.count({ where: { websiteId } }),
      pages: await base.searchPage.count({ where: { websiteId } }),
    };
    expect(countsAfterSecond.queries).toBe(countsAfterFirst.queries);
    expect(countsAfterSecond.pages).toBe(countsAfterFirst.pages);

    const integration = await base.integration.findUnique({ where: { id: gscIntegrationId } });
    expect(integration?.status).toBe("CONNECTED");
    expect(integration?.lastSyncAt).not.toBeNull();
    await tenant.$disconnect();
  });

  it("syncs GA4 organic rows idempotently", async () => {
    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new GoogleSyncService(pino({ level: "silent" }), {
      prismaFactory: () => ({ base, tenant }),
    });
    const job = {
      organizationId,
      integrationId: ga4IntegrationId,
      websiteId,
      backfill: true,
      days: 7,
      idempotencyKey: `ga4-sync-${suffix}`,
    };
    const first = await service.runGa4Sync(job);
    expect(first.status).toBe("CONNECTED");
    expect(first.dailyRows as number).toBeGreaterThanOrEqual(1);

    const dailyCount = await base.ga4TrafficDaily.count({ where: { websiteId } });
    const landingCount = await base.ga4LandingPage.count({ where: { websiteId } });
    expect(dailyCount).toBeGreaterThanOrEqual(1);
    expect(landingCount).toBeGreaterThanOrEqual(1);

    const second = await service.runGa4Sync({ ...job, backfill: false });
    expect(second.status).toBe("CONNECTED");
    expect(await base.ga4TrafficDaily.count({ where: { websiteId } })).toBe(dailyCount);
    expect(await base.ga4LandingPage.count({ where: { websiteId } })).toBe(landingCount);
    await tenant.$disconnect();
  });
});
