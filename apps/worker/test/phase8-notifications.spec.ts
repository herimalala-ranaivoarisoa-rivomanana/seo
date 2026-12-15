import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { encryptText } from "@seo/crypto";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
} from "@seo/prisma";
import { AgentService } from "../src/agent/agent.service.js";
import { WorkflowService } from "../src/workflow/workflow.service.js";
import { GoogleSyncService } from "../src/sync/google-sync.service.js";

/**
 * Phase 8 worker notification triggers (real DB):
 * - WORKFLOW_APPROVAL_PENDING: pausing at an APPROVAL node notifies OWNER members.
 * - INTEGRATION_SYNC_FAILED: a failing GSC sync marks ERROR + org broadcast.
 * Requires DATABASE_URL (root .env via test script); skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("Phase 8 worker notification triggers (real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let server: Server;
  let organizationId = "";
  let userId = "";
  let projectId = "";
  let websiteId = "";
  let gscIntegrationId = "";

  const logger = pino({ level: "silent" });
  const tenant = createTenantPrismaClient(createBasePrismaClient());
  const agentService = new AgentService(logger, { prismaFactory: () => ({ base, tenant }) });
  const workflowService = new WorkflowService(logger, agentService, {
    prismaFactory: () => ({ base, tenant }),
  });

  beforeAll(async () => {
    // Fake Google API: everything unauthorized (sync must fail → ERROR path).
    server = createServer((req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: 401, message: "unauthorized (fake)" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    const user = await base.user.create({
      data: { email: `p8w-${suffix}@example.com`, passwordHash: "test-hash", name: "P8 Worker Owner" },
    });
    userId = user.id;
    const org = await base.organization.create({
      data: { name: `P8W Org ${suffix}`, slug: `p8w-org-${suffix}` },
    });
    organizationId = org.id;
    const ownerRole = await base.role.findUnique({ where: { name: "OWNER" } });
    expect(ownerRole, "OWNER role must be seeded").not.toBeNull();
    await base.organizationMember.create({
      data: { organizationId, userId, roleId: ownerRole?.id as string },
    });
    const project = await base.project.create({
      data: { organizationId, name: `P8W Proj ${suffix}`, type: "ECOMMERCE" },
    });
    projectId = project.id;
    const website = await base.website.create({
      data: { organizationId, projectId, url: `https://p8w-${suffix}.example.com`, name: "P8W Site" },
    });
    websiteId = website.id;

    const masterKey = process.env["ENCRYPTION_MASTER_KEY"] as string;
    const integration = await base.integration.create({
      data: {
        organizationId, type: "GSC", name: "GSC (failing)",
        config: { siteUrl: website.url, websiteId, projectId } as never,
        status: "CONNECTED",
      },
    });
    gscIntegrationId = integration.id;
    const encrypted = encryptText(
      JSON.stringify({
        accessToken: "bad-token",
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        siteUrl: website.url,
        apiBaseUrl: `http://127.0.0.1:${port}/webmasters/v3`,
      }),
      masterKey,
    );
    await base.apiCredential.create({
      data: {
        organizationId, integrationId: integration.id, name: "GSC token",
        encryptedData: encrypted.cipherText, iv: encrypted.iv, authTag: encrypted.authTag,
      },
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await base.$disconnect();
  });

  it("emits INTEGRATION_SYNC_FAILED when a Google sync fails", async () => {
    const service = new GoogleSyncService(logger, { prismaFactory: () => ({ base, tenant }) });
    const result = await service.runGscSync({
      organizationId,
      actorId: userId,
      integrationId: gscIntegrationId,
      websiteId,
      backfill: false,
      days: 7,
      idempotencyKey: `p8w-gsc-fail-${suffix}`,
    });
    expect(result.status).toBe("ERROR");

    const notification = await base.notification.findFirst({
      where: { organizationId, type: "INTEGRATION_SYNC_FAILED" },
      orderBy: { createdAt: "desc" },
    });
    expect(notification).not.toBeNull();
    expect(notification?.message).toContain("sync failed");
  });

  it("emits WORKFLOW_APPROVAL_PENDING to the OWNER when a workflow pauses at APPROVAL", async () => {
    const workflow = await base.workflow.create({
      data: {
        organizationId, projectId, name: `P8W HITL ${suffix}`,
        definition: {
          startNodeId: "approval",
          nodes: [
            {
              id: "approval", kind: "APPROVAL", label: "Approve gated change",
              config: { before: { title: "Old" }, after: { title: "New" } },
              next: "done",
            },
            { id: "done", kind: "DELAY", label: "End", config: { seconds: 0 } },
          ],
        } as never,
        status: "ACTIVE",
      },
    });
    const execution = await base.workflowExecution.create({
      data: {
        organizationId, workflowId: workflow.id, projectId,
        status: "PENDING", input: { websiteId, projectId } as never, context: {} as never,
      },
    });

    const paused = await workflowService.runExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id,
      idempotencyKey: `p8w-hitl-${suffix}`,
    });
    expect(paused.status).toBe("WAITING_APPROVAL");

    const notification = await base.notification.findFirst({
      where: { organizationId, type: "WORKFLOW_APPROVAL_PENDING", userId },
      orderBy: { createdAt: "desc" },
    });
    expect(notification).not.toBeNull();
    expect(notification?.title).toContain("Approve gated change");
  });
});
