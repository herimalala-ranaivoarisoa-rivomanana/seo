import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
} from "@seo/prisma";
import { AgentService } from "../src/agent/agent.service.js";
import { WorkflowService } from "../src/workflow/workflow.service.js";

/**
 * Worker agent + workflow integration: real DB + fake OpenAI-compatible LLM
 * server (env fallback routing). Verifies:
 * - Technical SEO agent grounding (real MCP tools over seeded crawl data),
 *   a structured tool-calling loop, persisted steps and a Recommendation row.
 * - Idempotent reruns (no duplicate recommendations) and tenant isolation.
 * - HITL: APPROVAL pauses (WAITING_APPROVAL + diff), APPROVED resumes to
 *   COMPLETED, REJECTED fails the execution.
 * - Rollback: reverse PENDING_APPROVAL proposals + ROLLED_BACK status.
 * Requires DATABASE_URL (loaded from root .env by the test script); skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("Phase 7 worker integration (fake LLM, real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let server: Server;
  let llmQueue: string[] = [];
  let organizationId = "";
  let userId = "";
  let projectId = "";
  let websiteId = "";
  let otherOrganizationId = "";

  const logger = pino({ level: "silent" });
  const tenant = createTenantPrismaClient(createBasePrismaClient());
  const agentService = new AgentService(logger, { prismaFactory: () => ({ base, tenant }) });
  const workflowService = new WorkflowService(logger, agentService, {
    prismaFactory: () => ({ base, tenant }),
  });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if ((req.url ?? "").includes("/chat/completions") && req.method === "POST") {
        let data = "";
        req.on("data", (c: Buffer) => (data += c.toString()));
        req.on("end", () => {
          const body = JSON.parse(data || "{}") as { model?: string };
          const content = llmQueue.shift() ?? JSON.stringify({ thought: "done", toolCall: null, recommendations: [], done: true });
          send(200, {
            model: body.model ?? "fake-model",
            choices: [{ message: { content } }],
            usage: { prompt_tokens: 120, completion_tokens: 40 },
          });
        });
        return;
      }
      return send(404, { error: { message: "not found" } });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    process.env.OPENAI_COMPATIBLE_API_KEY = "test-llm-key";
    process.env.OPENAI_COMPATIBLE_BASE_URL = `http://127.0.0.1:${port}/v1`;

    const user = await base.user.create({
      data: { email: `p7-${suffix}@example.com`, passwordHash: "test-hash", name: "Phase 7 Tester" },
    });
    userId = user.id;
    const org = await base.organization.create({
      data: { name: `P7Org ${suffix}`, slug: `p7-org-${suffix}` },
    });
    organizationId = org.id;
    const otherOrg = await base.organization.create({
      data: { name: `P7OtherOrg ${suffix}`, slug: `p7-other-org-${suffix}` },
    });
    otherOrganizationId = otherOrg.id;
    const project = await base.project.create({
      data: { organizationId, name: `P7Proj ${suffix}`, type: "ECOMMERCE" },
    });
    projectId = project.id;
    const website = await base.website.create({
      data: { organizationId, projectId, url: `https://p7-${suffix}.example.com`, name: "P7 Site" },
    });
    websiteId = website.id;
    await base.websitePage.create({
      data: {
        organizationId, websiteId, url: `${website.url}/missing-page`,
        statusCode: 404, depth: 1, title: null, crawledAt: new Date(),
      },
    });
    await base.websitePage.create({
      data: {
        organizationId, websiteId, url: `${website.url}/no-title`,
        statusCode: 200, depth: 1, title: null, metaDescription: null, h1: null, crawledAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await base.$disconnect();
  });

  it("runs the Technical SEO agent: grounding + tool loop + persisted recommendation", async () => {
    const agent = await base.agent.create({
      data: {
        organizationId, projectId, name: "Technical SEO Agent (system)",
        type: "TECHNICAL_SEO", description: "integration test agent",
        systemPrompt: "You are the Technical SEO Agent (test).",
        capabilities: [], isActive: true, isSystem: true,
      },
    });
    const execution = await base.agentExecution.create({
      data: {
        organizationId, agentId: agent.id, projectId,
        input: { projectId, websiteId } as never,
        status: "PENDING",
      },
    });

    llmQueue = [
      JSON.stringify({
        thought: "Check metadata for the broken page first",
        toolCall: { name: "get_page_metadata", args: { websiteId, onlyIssues: true } },
        recommendations: [],
        done: false,
      }),
      JSON.stringify({
        thought: "Grounding shows a 404 and a missing title; emitting fixes",
        toolCall: null,
        recommendations: [
          {
            title: "Fix broken link /missing-page (404)",
            description: "The crawler found a 404 page. Restore it or 301-redirect it to a relevant live page.",
            rationale: "Grounding via get_broken_links returned the 404 URL from the latest crawl.",
            type: "FIX_ISSUE", impactScore: 80, effortScore: 20, priority: "HIGH",
            evidence: [`${"https://p7-" + suffix}.example.com/missing-page -> 404`],
          },
        ],
        done: true,
      }),
    ];

    const result = await agentService.runDirect({ organizationId, actorId: userId, agentExecutionId: execution.id });
    expect(result.status).toBe("COMPLETED");
    expect(result.recommendationsCreated).toBe(1);

    const finished = await base.agentExecution.findFirst({ where: { id: execution.id } });
    expect(finished?.status).toBe("COMPLETED");
    const output = finished?.output as { steps?: Array<Record<string, unknown>> } | null;
    expect(Array.isArray(output?.steps)).toBe(true);
    expect((output?.steps ?? []).length).toBeGreaterThanOrEqual(4); // 2 grounding + tool turn + final turn
    const tokens = finished?.tokensUsed as { calls?: number } | null;
    expect(tokens?.calls).toBe(2);

    const rec = await base.recommendation.findFirst({ where: { projectId, title: { contains: "/missing-page" } } });
    expect(rec).not.toBeNull();
    expect(rec?.status).toBe("PENDING");
    expect(rec?.rationale).toContain("get_broken_links");

    // Idempotent rerun: terminal executions never re-run or duplicate.
    const again = await agentService.runDirect({ organizationId, actorId: userId, agentExecutionId: execution.id });
    expect(again.status).toBe("COMPLETED");
    const count = await base.recommendation.count({ where: { projectId, title: { contains: "/missing-page" } } });
    expect(count).toBe(1);

    // Tenant isolation: another organization sees nothing.
    const leaked = await runWithTenant({ organizationId: otherOrganizationId, actorId: userId }, async () =>
      tenant.recommendation.findFirst({ where: { title: { contains: "/missing-page" } } }),
    );
    expect(leaked).toBeNull();
  });

  async function seedHitlWorkflow(name: string) {
    const workflow = await base.workflow.create({
      data: {
        organizationId, projectId, name, description: "HITL integration workflow",
        definition: {
          startNodeId: "tools",
          nodes: [
            { id: "tools", kind: "MCP_TOOL", label: "Broken links", toolName: "get_broken_links", next: "approval" },
            {
              id: "approval", kind: "APPROVAL", label: "Approve follow-up",
              config: { before: { title: "Old title" }, after: { title: "New title" } },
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
    return { workflow, execution };
  }

  it("pauses at APPROVAL, then APPROVED resumes to COMPLETED", async () => {
    const { execution } = await seedHitlWorkflow(`P7 HITL approve ${suffix}`);
    const paused = await workflowService.runExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id, idempotencyKey: `hitl-approve-${suffix}`,
    });
    expect(paused.status).toBe("WAITING_APPROVAL");

    const approval = await base.workflowApproval.findFirst({ where: { executionId: execution.id } });
    expect(approval?.status).toBe("PENDING");
    expect(approval?.beforeState).toMatchObject({ title: "Old title" });
    expect(approval?.afterState).toMatchObject({ title: "New title" });

    const resumed = await workflowService.resumeExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id,
      approvalId: approval?.id as string, decision: "APPROVED", idempotencyKey: `hitl-approve-resume-${suffix}`,
    });
    expect(resumed.status).toBe("COMPLETED");
    const finished = await base.workflowExecution.findFirst({ where: { id: execution.id } });
    expect(finished?.status).toBe("COMPLETED");
    const steps = await base.workflowStepExecution.findMany({ where: { executionId: execution.id } });
    expect(steps.map((s) => s.nodeId)).toContain("tools");
    expect(steps.map((s) => s.nodeId)).toContain("done");
  });

  it("fails the execution when the approval is REJECTED", async () => {
    const { execution } = await seedHitlWorkflow(`P7 HITL reject ${suffix}`);
    await workflowService.runExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id, idempotencyKey: `hitl-reject-${suffix}`,
    });
    const approval = await base.workflowApproval.findFirst({ where: { executionId: execution.id } });
    const resumed = await workflowService.resumeExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id,
      approvalId: approval?.id as string, decision: "REJECTED", idempotencyKey: `hitl-reject-resume-${suffix}`,
    });
    expect(resumed.status).toBe("FAILED");
    const finished = await base.workflowExecution.findFirst({ where: { id: execution.id } });
    expect(finished?.status).toBe("FAILED");
    expect(finished?.error).toContain("Rejected at approval");
  });

  it("rollback creates reverse proposals and marks the execution ROLLED_BACK", async () => {
    const integration = await base.integration.create({
      data: { organizationId, type: "SHOPIFY", name: `P7 Shop ${suffix}`, status: "CONNECTED" },
    });
    const change = await base.cmsMetadataChange.create({
      data: {
        organizationId, integrationId: integration.id,
        targetType: "SHOPIFY_PRODUCT", externalId: "gid://p7/1",
        beforeState: { title: "Old title" } as never,
        afterState: { title: "New title" } as never,
        status: "APPLIED", requestedBy: userId, appliedAt: new Date(),
      },
    });
    const workflow = await base.workflow.create({
      data: {
        organizationId, projectId, name: `P7 Rollback ${suffix}`,
        definition: { startNodeId: "done", nodes: [{ id: "done", kind: "DELAY", label: "End", config: { seconds: 0 } }] } as never,
        status: "ACTIVE",
      },
    });
    const execution = await base.workflowExecution.create({
      data: {
        organizationId, workflowId: workflow.id, projectId, status: "COMPLETED",
        input: {} as never,
        context: { appliedChanges: [{ changeId: change.id, externalId: change.externalId }] } as never,
      },
    });

    const result = await workflowService.rollbackExecution({
      organizationId, actorId: userId, workflowExecutionId: execution.id, idempotencyKey: `rollback-${suffix}`,
    });
    expect(result.status).toBe("ROLLED_BACK");
    expect(result.proposalsCreated).toBe(1);

    const reverse = await base.cmsMetadataChange.findFirst({
      where: { externalId: "gid://p7/1", status: "PENDING_APPROVAL" },
      orderBy: { createdAt: "desc" },
    });
    expect(reverse).not.toBeNull();
    expect(reverse?.afterState).toMatchObject({ title: "Old title" });
    expect(reverse?.beforeState).toMatchObject({ title: "New title" });

    const finished = await base.workflowExecution.findFirst({ where: { id: execution.id } });
    expect(finished?.status).toBe("ROLLED_BACK");
  });
});
