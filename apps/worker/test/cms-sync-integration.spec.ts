import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { encryptText } from "@seo/crypto";
import { createBasePrismaClient, createTenantPrismaClient } from "@seo/prisma";
import { CmsSyncService } from "../src/sync/cms-sync.service.js";

/**
 * Worker CMS sync integration: runs the real sync processor against a fake
 * WordPress HTTP server and a real database (encrypted credentials seeded
 * exactly as the API stores them). Requires DATABASE_URL; skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("CmsSyncService integration (fake WordPress server, real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let server: Server;
  let wpBase = "";
  let organizationId = "";
  let projectId = "";
  let websiteId = "";
  let integrationId = "";
  let failMode = false;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? "";
      res.setHeader("content-type", "application/json");
      if (failMode) {
        res.writeHead(401);
        res.end(JSON.stringify({ code: "rest_forbidden" }));
        return;
      }
      if (url.startsWith("/wp-json/wp/v2/posts")) {
        res.writeHead(200, { "x-wp-totalpages": "1" });
        res.end(
          JSON.stringify([
            { id: 21, title: { rendered: "Sync Post One" }, excerpt: { rendered: "<p>First</p>" }, link: `${wpBase}/sync-one`, slug: "sync-one", status: "publish", yoast_head_json: { title: "Sync One SEO", description: "Desc one" } },
            { id: 22, title: { rendered: "Sync Post Two" }, link: `${wpBase}/sync-two`, slug: "sync-two", status: "draft" },
          ]),
        );
        return;
      }
      if (url.startsWith("/wp-json/wp/v2/pages")) {
        res.writeHead(200, { "x-wp-totalpages": "1" });
        res.end(JSON.stringify([{ id: 31, title: { rendered: "Sync Page" }, link: `${wpBase}/sync-page`, slug: "sync-page", status: "publish" }]));
        return;
      }
      res.writeHead(404);
      res.end(JSON.stringify({ code: "rest_no_route" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    wpBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const org = await base.organization.create({ data: { name: `SyncOrg ${suffix}`, slug: `sync-org-${suffix}` } });
    organizationId = org.id;
    const project = await base.project.create({ data: { organizationId, name: `SyncProj ${suffix}`, type: "CONTENT" } });
    projectId = project.id;
    const website = await base.website.create({
      data: { organizationId, projectId, url: wpBase, name: "Sync Site" },
    });
    websiteId = website.id;

    const integration = await base.integration.create({
      data: {
        organizationId,
        type: "WORDPRESS",
        name: "Sync WP",
        config: { siteUrl: wpBase, websiteId },
        status: "PENDING",
      },
    });
    integrationId = integration.id;
    const encrypted = encryptText(
      JSON.stringify({ siteUrl: wpBase, username: "admin", applicationPassword: "sync-app-pass" }),
      process.env["ENCRYPTION_MASTER_KEY"] as string,
    );
    await base.apiCredential.create({
      data: {
        organizationId,
        integrationId,
        name: "WORDPRESS credential",
        encryptedData: encrypted.cipherText,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await base.$disconnect();
  });

  it("imports posts/pages into CatalogItem + WebsitePage and marks CONNECTED", async () => {
    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new CmsSyncService(pino({ level: "silent" }), {
      prismaFactory: () => ({ base, tenant }),
    });
    const result = await service.runSync({
      organizationId,
      integrationId,
      idempotencyKey: `sync-${suffix}`,
    });
    expect(result.status).toBe("CONNECTED");
    expect(result.imported as number).toBeGreaterThanOrEqual(3);

    const items = await base.catalogItem.findMany({ where: { integrationId } });
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.some((i) => i.title.includes("Sync Post One"))).toBe(true);

    const pages = await base.websitePage.findMany({ where: { websiteId } });
    expect(pages.length).toBeGreaterThanOrEqual(3);

    const integration = await base.integration.findUnique({ where: { id: integrationId } });
    expect(integration?.status).toBe("CONNECTED");
    expect(integration?.lastSyncAt).not.toBeNull();
    await tenant.$disconnect();
  });

  it("records ERROR status explicitly when the CMS rejects credentials", async () => {
    failMode = true;
    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new CmsSyncService(pino({ level: "silent" }), {
      prismaFactory: () => ({ base, tenant }),
    });
    const result = await service.runSync({
      organizationId,
      integrationId,
      idempotencyKey: `sync-fail-${suffix}`,
    });
    expect(result.status).toBe("ERROR");
    const integration = await base.integration.findUnique({ where: { id: integrationId } });
    expect(integration?.status).toBe("ERROR");
    expect(integration?.lastError).toBeTruthy();
    failMode = false;
    await tenant.$disconnect();
  });
});
