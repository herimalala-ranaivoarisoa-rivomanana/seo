import { z } from "zod";
import type { Logger } from "pino";
import { ShopifyAdapter, WordPressAdapter } from "@seo/cms-adapters";
import { createSeoMcpServers, getAgentCatalogEntry } from "@seo/mcp";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";
import { AgentService, decryptStoredPayload } from "../agent/agent.service.js";
import {
  evaluateCondition,
  findNode,
  parseWorkflowDefinition,
  resolvePath,
  type WorkflowDefinitionDef,
  type WorkflowNodeDef,
} from "./graph.js";

/**
 * DAG workflow processor (Module 6, ADR-005).
 * - Executes WorkflowDefinition graphs node by node (AGENT / MCP_TOOL /
 *   CONDITION / APPROVAL / DELAY), persisting WorkflowStepExecution rows and
 *   the execution context after EVERY node — pause/resume is crash-safe.
 * - APPROVAL nodes create a WorkflowApproval (before/after diff) and pause
 *   the execution in WAITING_APPROVAL. Nothing mutates a CMS until a human
 *   approves via the API; approval applies the gated CmsMetadataChange
 *   (audit-logged) and resumes; rejection fails the execution.
 * - Rollback creates reverse HITL proposals for every CMS change applied
 *   during the execution and marks the execution ROLLED_BACK.
 */

export const workflowExecuteJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  workflowExecutionId: z.string().min(1),
  idempotencyKey: z.string().min(1),
});

export const workflowResumeJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  workflowExecutionId: z.string().min(1),
  approvalId: z.string().min(1),
  decision: z.enum(["APPROVED", "REJECTED"]),
  idempotencyKey: z.string().min(1),
});

export const workflowRollbackJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  workflowExecutionId: z.string().min(1),
  idempotencyKey: z.string().min(1),
});

export interface WorkflowRunDeps {
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
}

interface ExecutionContextState {
  steps: Record<string, { output: Record<string, unknown> }>;
  appliedChanges: Array<{ changeId: string; externalId: string }>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

type ToolCallResult = { ok: boolean; data?: unknown; error?: string; auditLogId?: string };

async function callToolSafe(call: Promise<ToolCallResult>): Promise<ToolCallResult> {
  try {
    return await call;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class WorkflowService {
  constructor(
    private readonly logger: Logger,
    private readonly agentService: AgentService,
    private readonly deps: WorkflowRunDeps = {},
  ) {}

  private clients() {
    return (
      this.deps.prismaFactory?.() ??
      (() => {
        const base = createBasePrismaClient();
        return { base, tenant: createTenantPrismaClient(createBasePrismaClient()) };
      })()
    );
  }

  /** BullMQ entry point (`workflow:execute`). */
  async runExecution(rawData: unknown): Promise<Record<string, unknown>> {
    const job = workflowExecuteJobSchema.parse(rawData);
    const result = await this.executeFlow({
      organizationId: job.organizationId,
      actorId: job.actorId ?? null,
      workflowExecutionId: job.workflowExecutionId,
    });
    return { ...result };
  }

  /** BullMQ entry point (`workflow:resume`) after a human decision. */
  async resumeExecution(rawData: unknown): Promise<Record<string, unknown>> {
    const job = workflowResumeJobSchema.parse(rawData);
    const result = await this.resumeFlow({
      organizationId: job.organizationId,
      actorId: job.actorId ?? null,
      workflowExecutionId: job.workflowExecutionId,
      approvalId: job.approvalId,
      decision: job.decision,
    });
    return { ...result };
  }

  /** BullMQ entry point (`workflow:rollback`). */
  async rollbackExecution(rawData: unknown): Promise<Record<string, unknown>> {
    const job = workflowRollbackJobSchema.parse(rawData);
    const result = await this.rollbackFlow({
      organizationId: job.organizationId,
      actorId: job.actorId ?? null,
      workflowExecutionId: job.workflowExecutionId,
    }).catch(async (error: unknown) => {
      return this.failExecution(job.workflowExecutionId, job.organizationId, job.actorId ?? null, error).then(() => {
        throw error;
      });
    });
    return { ...result };
  }

  private async failExecution(
    executionId: string,
    organizationId: string,
    actorId: string | null,
    error: unknown,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    await runWithTenant({ organizationId, actorId }, async () => {
      const { tenant } = this.clients();
      await tenant.workflowExecution
        .update({
          where: { id: executionId },
          data: { status: "FAILED", error: message.slice(0, 2_000), completedAt: new Date() },
        })
        .catch(() => undefined);
    }).catch(() => undefined);
  }

  private loadContext(raw: unknown): ExecutionContextState {
    const record = asRecord(raw);
    const stepsRaw = asRecord(record.steps);
    const steps: ExecutionContextState["steps"] = {};
    for (const [nodeId, value] of Object.entries(stepsRaw)) {
      steps[nodeId] = { output: asRecord(asRecord(value).output) };
    }
    const appliedRaw = Array.isArray(record.appliedChanges) ? record.appliedChanges : [];
    const appliedChanges = appliedRaw
      .map((entry) => asRecord(entry))
      .filter((entry) => typeof entry.changeId === "string")
      .map((entry) => ({ changeId: entry.changeId as string, externalId: String(entry.externalId ?? "") }));
    return { steps, appliedChanges };
  }

  private async executeFlow(args: {
    organizationId: string;
    actorId: string | null;
    workflowExecutionId: string;
    startNodeId?: string;
  }): Promise<Record<string, unknown>> {
    const log = this.logger.child({ workflowExecutionId: args.workflowExecutionId, organizationId: args.organizationId });
    try {
      return await runWithTenant({ organizationId: args.organizationId, actorId: args.actorId }, async () => {
        const { tenant } = this.clients();
        const execution = await tenant.workflowExecution.findFirst({
          where: { id: args.workflowExecutionId },
          include: { workflow: true },
        });
        if (!execution) throw new Error(`WorkflowExecution ${args.workflowExecutionId} not found`);
        if (execution.status === "COMPLETED" || execution.status === "FAILED" || execution.status === "ROLLED_BACK") {
          return { ok: execution.status === "COMPLETED", status: execution.status, workflowExecutionId: execution.id };
        }

        const definition: WorkflowDefinitionDef = parseWorkflowDefinition(execution.workflow.definition);
        const executionInput = asRecord(execution.input);
        const context = this.loadContext(execution.context);
        const combined = createSeoMcpServers().combined;

        await tenant.workflowExecution.update({
          where: { id: execution.id },
          data: { status: "RUNNING", startedAt: execution.startedAt ?? new Date() },
        });

        let currentId: string | undefined = args.startNodeId ?? definition.startNodeId;
        let guard = 0;
        while (currentId) {
          guard += 1;
          if (guard > 100) throw new Error("Workflow exceeded 100 node visits (possible cycle)");
          const node = findNode(definition, currentId);
          if (!node) throw new Error(`Workflow node '${currentId}' not found in definition`);

          const stepRow = await tenant.workflowStepExecution.create({
            data: {
              organizationId: args.organizationId,
              executionId: execution.id,
              nodeId: node.id,
              nodeType: node.kind,
              name: node.label,
              status: "RUNNING",
              input: { ...executionInput, ...(node.toolInput ?? {}) } as never,
              startedAt: new Date(),
            },
            select: { id: true },
          });

          const outcome = await this.runNodeWithRetries({
            tenant,
            node,
            stepId: stepRow.id,
            execution,
            executionInput,
            context,
            combined,
            actorId: args.actorId,
            log,
          });

          if (outcome.paused) {
            await tenant.workflowStepExecution.update({
              where: { id: stepRow.id },
              data: { status: "COMPLETED", output: outcome.output as never, completedAt: new Date() },
            });
            context.steps[node.id] = { output: outcome.output };
            await tenant.workflowExecution.update({
              where: { id: execution.id },
              data: {
                status: "WAITING_APPROVAL",
                currentNodeId: node.id,
                context: context as never,
              },
            });
            log.info({ nodeId: node.id }, "workflow paused for human approval");
            return { ok: true, status: "WAITING_APPROVAL", workflowExecutionId: execution.id, approvalId: outcome.approvalId };
          }

          await tenant.workflowStepExecution.update({
            where: { id: stepRow.id },
            data: {
              status: "COMPLETED",
              output: outcome.output as never,
              retryCount: outcome.retryCount,
              completedAt: new Date(),
            },
          });
          context.steps[node.id] = { output: outcome.output };
          currentId = outcome.nextId;
          await tenant.workflowExecution.update({
            where: { id: execution.id },
            data: { currentNodeId: currentId ?? null, context: context as never },
          });
        }

        await tenant.workflowExecution.update({
          where: { id: execution.id },
          data: {
            status: "COMPLETED",
            currentNodeId: null,
            context: context as never,
            output: { completedNodes: Object.keys(context.steps) } as never,
            completedAt: new Date(),
          },
        });
        log.info("workflow execution completed");
        return { ok: true, status: "COMPLETED", workflowExecutionId: execution.id };
      });
    } catch (error) {
      await this.failExecution(args.workflowExecutionId, args.organizationId, args.actorId, error);
      log.error(`workflow execution failed: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, status: "FAILED", workflowExecutionId: args.workflowExecutionId, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async runNodeWithRetries(args: {
    tenant: TenantPrismaClient;
    node: WorkflowNodeDef;
    stepId: string;
    execution: { id: string; organizationId: string; projectId: string | null; workflowId: string };
    executionInput: Record<string, unknown>;
    context: ExecutionContextState;
    combined: ReturnType<typeof createSeoMcpServers>["combined"];
    actorId: string | null;
    log: Logger;
  }): Promise<{ output: Record<string, unknown>; nextId?: string; retryCount: number; paused?: boolean; approvalId?: string }> {
    const maxRetries = args.node.maxRetries ?? 0;
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const { output, nextId, paused, approvalId } = await this.runNodeOnce(args);
        return { output, ...(nextId ? { nextId } : {}), retryCount: attempt, ...(paused ? { paused } : {}), ...(approvalId ? { approvalId } : {}) };
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries) {
          await args.tenant.workflowStepExecution.update({
            where: { id: args.stepId },
            data: { retryCount: attempt + 1 },
          }).catch(() => undefined);
          await sleep(Math.min(1_000 * 2 ** attempt, 5_000));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async runNodeOnce(args: {
    tenant: TenantPrismaClient;
    node: WorkflowNodeDef;
    stepId: string;
    execution: { id: string; organizationId: string; projectId: string | null; workflowId: string };
    executionInput: Record<string, unknown>;
    context: ExecutionContextState;
    combined: ReturnType<typeof createSeoMcpServers>["combined"];
    actorId: string | null;
    log: Logger;
  }): Promise<{ output: Record<string, unknown>; nextId?: string; paused?: boolean; approvalId?: string }> {
    const { node, tenant, execution, executionInput, context } = args;

    if (node.kind === "DELAY") {
      const seconds = Math.min(Math.max(Number(asRecord(node.config).seconds ?? 1) || 0, 0), 30);
      if (seconds > 0) await sleep(seconds * 1_000);
      return { output: { seconds }, ...(node.next ? { nextId: node.next } : {}) };
    }

    if (node.kind === "CONDITION") {
      if (!node.condition) throw new Error(`CONDITION node '${node.id}' is missing its condition`);
      const evalContext: Record<string, unknown> = { steps: context.steps, input: executionInput };
      const result = evaluateCondition(node.condition, evalContext);
      const actual = resolvePath(evalContext, node.condition.field);
      return {
        output: { result, field: node.condition.field, op: node.condition.op, expected: node.condition.value, actual: actual ?? null },
        nextId: result ? node.condition.onTrue : node.condition.onFalse,
      };
    }

    if (node.kind === "MCP_TOOL") {
      if (!node.toolName) throw new Error(`MCP_TOOL node '${node.id}' is missing toolName`);
      const toolDef = args.combined.getTool(node.toolName);
      if (!toolDef) throw new Error(`MCP tool '${node.toolName}' is not registered`);
      const toolArgs: Record<string, unknown> = { ...executionInput, ...(node.toolInput ?? {}) };
      const result = await callToolSafe(
        args.combined.callTool(node.toolName, toolArgs, {
          organizationId: execution.organizationId,
          actorId: args.actorId ?? "workflow-system",
          permissions: toolDef.requiredPermissions,
          idempotencyKey: `${execution.id}-${node.id}`,
        }),
      );
      if (!result.ok) throw new Error(`MCP tool '${node.toolName}' failed: ${result.error ?? "unknown error"}`);
      const output = asRecord(result.data);
      return { output, ...(node.next ? { nextId: node.next } : {}) };
    }

    if (node.kind === "AGENT") {
      if (!node.agentType) throw new Error(`AGENT node '${node.id}' is missing agentType`);
      const projectId = execution.projectId ?? (typeof executionInput.projectId === "string" ? executionInput.projectId : null);
      if (!projectId) throw new Error(`AGENT node '${node.id}' requires a projectId on the execution`);
      const catalogEntry = getAgentCatalogEntry(node.agentType);
      if (!catalogEntry) throw new Error(`Unknown agent type '${node.agentType}'`);
      let agent = await tenant.agent.findFirst({
        where: { projectId, type: node.agentType as never, isSystem: true },
        select: { id: true },
      });
      if (!agent) {
        agent = await tenant.agent.create({
          data: {
            organizationId: execution.organizationId,
            projectId,
            name: catalogEntry.name,
            type: node.agentType as never,
            description: catalogEntry.description,
            systemPrompt: catalogEntry.systemPrompt,
            capabilities: catalogEntry.allowedTools,
            config: { grounding: catalogEntry.grounding },
            isActive: true,
            isSystem: true,
          },
          select: { id: true },
        });
      }
      const agentExecution = await tenant.agentExecution.create({
        data: {
          organizationId: execution.organizationId,
          agentId: agent.id,
          projectId,
          workflowExecutionId: execution.id,
          input: executionInput as never,
          status: "PENDING",
        },
        select: { id: true },
      });
      const run = await this.agentService.runDirect({
        organizationId: execution.organizationId,
        actorId: args.actorId,
        agentExecutionId: agentExecution.id,
      });
      if (run.status !== "COMPLETED") {
        throw new Error(`Agent ${node.agentType} execution ${agentExecution.id} ended with status ${run.status}${run.error ? `: ${run.error}` : ""}`);
      }
      // Surface tool-call details (incl. proposed CMS change ids) for downstream gates.
      const finished = await tenant.agentExecution.findFirst({
        where: { id: agentExecution.id },
        select: { output: true },
      });
      const finishedOutput = asRecord(finished?.output);
      const finishedSteps = Array.isArray(finishedOutput.steps) ? (finishedOutput.steps as Array<Record<string, unknown>>) : [];
      const toolCalls = finishedSteps.flatMap((s) =>
        Array.isArray(s.toolCallDetails) ? (s.toolCallDetails as Array<Record<string, unknown>>) : [],
      );
      return {
        output: {
          agentExecutionId: agentExecution.id,
          agentType: node.agentType,
          status: run.status,
          recommendationsCreated: run.recommendationsCreated ?? 0,
          toolCalls,
        },
        ...(node.next ? { nextId: node.next } : {}),
      };
    }

    if (node.kind === "APPROVAL") {
      const orgId = execution.organizationId;
      if (!args.actorId) throw new Error("APPROVAL node requires an actorId (WorkflowApproval.requestedBy)");
      // Find a gated CMS change proposed by an earlier agent/tool step.
      let changeId: string | undefined;
      for (const stepState of Object.values(context.steps)) {
        const calls = Array.isArray(stepState.output.toolCalls) ? (stepState.output.toolCalls as Array<Record<string, unknown>>) : [];
        for (const call of calls) {
          const resultData = asRecord(call.resultData);
          if (typeof resultData.changeId === "string") changeId = resultData.changeId;
        }
      }
      let beforeState: Record<string, unknown> = asRecord(asRecord(node.config).before);
      let afterState: Record<string, unknown> = asRecord(asRecord(node.config).after);
      let description = `Human approval required before applying the gated change at node '${node.id}'.`;
      if (changeId) {
        const change = await tenant.cmsMetadataChange.findFirst({
          where: { id: changeId },
          select: { beforeState: true, afterState: true, externalId: true, targetType: true },
        });
        if (change) {
          beforeState = asRecord(change.beforeState);
          afterState = { ...asRecord(change.afterState), cmsChangeId: changeId };
          description = `Approve applying CMS change ${changeId} (${change.targetType} · ${change.externalId})? Before/after diff below. No external mutation has occurred yet.`;
        }
      }
      const approval = await tenant.workflowApproval.create({
        data: {
          organizationId: orgId,
          workflowId: execution.workflowId,
          executionId: execution.id,
          stepExecutionId: args.stepId,
          title: node.label,
          description,
          beforeState: beforeState as never,
          afterState: afterState as never,
          status: "PENDING",
          requestedBy: args.actorId,
        },
        select: { id: true },
      });
      // Module 7 trigger: notify OWNER/ADMIN members that approval is pending.
      try {
        const approvers = await tenant.organizationMember.findMany({
          where: { organizationId: orgId },
          include: { role: { select: { name: true } } },
          take: 50,
        });
        for (const member of approvers) {
          if (member.role?.name !== "OWNER" && member.role?.name !== "ADMIN") continue;
          await tenant.notification.create({
            data: {
              organizationId: orgId,
              userId: member.userId,
              type: "WORKFLOW_APPROVAL_PENDING",
              title: node.label,
              message: description,
              data: { approvalId: approval.id, executionId: execution.id, workflowId: execution.workflowId },
            },
          });
        }
      } catch (error) {
        args.log.warn({ err: error instanceof Error ? error.message : String(error) }, "approval pending notification failed");
      }
      return { output: { approvalId: approval.id, status: "WAITING_APPROVAL" }, paused: true, approvalId: approval.id };
    }

    throw new Error(`Unsupported workflow node kind '${node.kind}'`);
  }

  private async resumeFlow(args: {
    organizationId: string;
    actorId: string | null;
    workflowExecutionId: string;
    approvalId: string;
    decision: "APPROVED" | "REJECTED";
  }): Promise<Record<string, unknown>> {
    const log = this.logger.child({ workflowExecutionId: args.workflowExecutionId, approvalId: args.approvalId });
    try {
      return await runWithTenant({ organizationId: args.organizationId, actorId: args.actorId }, async () => {
        const { tenant } = this.clients();
        const approval = await tenant.workflowApproval.findFirst({ where: { id: args.approvalId } });
        if (!approval) throw new Error(`WorkflowApproval ${args.approvalId} not found`);
        const execution = await tenant.workflowExecution.findFirst({
          where: { id: args.workflowExecutionId },
          include: { workflow: true },
        });
        if (!execution) throw new Error(`WorkflowExecution ${args.workflowExecutionId} not found`);

        if (args.decision === "REJECTED") {
          await tenant.workflowExecution.update({
            where: { id: execution.id },
            data: {
              status: "FAILED",
              error: `Rejected at approval '${approval.title}' (${approval.id})`.slice(0, 2_000),
              completedAt: new Date(),
            },
          });
          log.info("workflow execution rejected at approval gate");
          return { ok: false, status: "FAILED", workflowExecutionId: execution.id, approvalId: approval.id };
        }

        // APPROVED: apply the gated CMS change first (this is the ONLY path
        // that mutates an external CMS; it is audit-logged by the tenant
        // extension on every write below).
        const afterState = asRecord(approval.afterState);
        const changeId = typeof afterState.cmsChangeId === "string" ? afterState.cmsChangeId : undefined;
        const context = this.loadContext(execution.context);
        if (changeId) {
          const applied = await this.applyCmsChange(tenant, changeId, args.actorId ?? "workflow-system");
          context.appliedChanges.push({ changeId: applied.changeId, externalId: applied.externalId });
          await tenant.workflowExecution.update({
            where: { id: execution.id },
            data: { context: context as never, status: "RUNNING" },
          });
          log.info({ changeId }, "gated CMS change applied after human approval");
        }

        const definition = parseWorkflowDefinition(execution.workflow.definition);
        const stepRow = approval.stepExecutionId
          ? await tenant.workflowStepExecution.findFirst({ where: { id: approval.stepExecutionId }, select: { nodeId: true } })
          : null;
        const approvalNode = stepRow ? findNode(definition, stepRow.nodeId) : undefined;
        const nextId = approvalNode?.next;
        if (!nextId) {
          await tenant.workflowExecution.update({
            where: { id: execution.id },
            data: { status: "COMPLETED", currentNodeId: null, context: context as never, completedAt: new Date() },
          });
          return { ok: true, status: "COMPLETED", workflowExecutionId: execution.id, approvalId: approval.id };
        }
        return this.executeFlow({
          organizationId: args.organizationId,
          actorId: args.actorId,
          workflowExecutionId: execution.id,
          startNodeId: nextId,
        });
      });
    } catch (error) {
      await this.failExecution(args.workflowExecutionId, args.organizationId, args.actorId, error);
      log.error(`workflow resume failed: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, status: "FAILED", workflowExecutionId: args.workflowExecutionId, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Applies a PENDING_APPROVAL CMS change via its adapter (post-HITL only). */
  private async applyCmsChange(
    tenant: TenantPrismaClient,
    changeId: string,
    approvedBy: string,
  ): Promise<{ changeId: string; externalId: string }> {
    const change = await tenant.cmsMetadataChange.findFirst({
      where: { id: changeId },
      include: {
        integration: {
          include: {
            credentials: {
              where: { deletedAt: null },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { encryptedData: true, iv: true, authTag: true },
            },
          },
        },
      },
    });
    if (!change) throw new Error(`CMS metadata change ${changeId} not found`);
    if (change.status !== "PENDING_APPROVAL") {
      throw new Error(`CMS change ${changeId} is ${change.status} — only PENDING_APPROVAL changes can be applied`);
    }
    const credential = change.integration.credentials[0];
    if (!credential) throw new Error("Integration has no stored credentials — cannot apply this change");
    const payload = decryptStoredPayload(credential);
    const config = asRecord(change.integration.config);
    const after = asRecord(change.afterState);
    const fields = {
      ...(typeof after.title === "string" ? { title: after.title } : {}),
      ...(typeof after.description === "string" ? { description: after.description } : {}),
    };
    try {
      if (change.integration.type === "SHOPIFY") {
        const adapter = new ShopifyAdapter({
          shopDomain: String(payload.shopDomain ?? config.shopDomain ?? ""),
          accessToken: String(payload.accessToken ?? ""),
          ...(typeof payload.apiBaseUrl === "string" ? { apiBaseUrl: payload.apiBaseUrl } : {}),
        });
        await adapter.updateSeoMetadata(change.externalId, change.targetType, fields);
      } else if (change.integration.type === "WORDPRESS") {
        const adapter = new WordPressAdapter({
          siteUrl: String(payload.siteUrl ?? config.siteUrl ?? ""),
          username: String(payload.username ?? ""),
          applicationPassword: String(payload.applicationPassword ?? ""),
        });
        await adapter.updateSeoMetadata(change.externalId, change.targetType, fields);
      } else {
        throw new Error(`CMS apply is not supported for integration type ${change.integration.type}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await tenant.cmsMetadataChange.update({
        where: { id: changeId },
        data: { status: "FAILED", approvedBy, error: message },
      });
      throw new Error(`Failed to apply CMS change ${changeId}: ${message}`);
    }
    await tenant.cmsMetadataChange.update({
      where: { id: changeId },
      data: { status: "APPLIED", approvedBy, appliedAt: new Date(), error: null },
    });
    if (change.catalogItemId) {
      await tenant.catalogItem.update({
        where: { id: change.catalogItemId },
        data: {
          ...(fields.title !== undefined ? { seoTitle: fields.title } : {}),
          ...(fields.description !== undefined ? { seoDescription: fields.description } : {}),
        },
      });
    }
    return { changeId, externalId: change.externalId };
  }

  private async rollbackFlow(args: {
    organizationId: string;
    actorId: string | null;
    workflowExecutionId: string;
  }): Promise<Record<string, unknown>> {
    return runWithTenant({ organizationId: args.organizationId, actorId: args.actorId }, async () => {
      const { tenant } = this.clients();
      const execution = await tenant.workflowExecution.findFirst({ where: { id: args.workflowExecutionId } });
      if (!execution) throw new Error(`WorkflowExecution ${args.workflowExecutionId} not found`);
      const context = this.loadContext(execution.context);
      const proposalIds: string[] = [];
      for (const applied of context.appliedChanges) {
        const original = await tenant.cmsMetadataChange.findFirst({
          where: { id: applied.changeId },
          select: {
            integrationId: true, catalogItemId: true, targetType: true, externalId: true, url: true,
            beforeState: true, afterState: true, status: true,
          },
        });
        if (!original || original.status !== "APPLIED") continue;
        const reverse = await tenant.cmsMetadataChange.create({
          data: {
            organizationId: args.organizationId,
            integrationId: original.integrationId,
            ...(original.catalogItemId ? { catalogItemId: original.catalogItemId } : {}),
            targetType: original.targetType,
            externalId: original.externalId,
            ...(original.url ? { url: original.url } : {}),
            beforeState: original.afterState as never,
            afterState: original.beforeState as never,
            status: "PENDING_APPROVAL",
            requestedBy: args.actorId ?? "workflow-system",
            decisionNote: `Rollback proposal for workflow execution ${execution.id} (original change ${applied.changeId}) — requires human approval before applying.`,
          },
          select: { id: true },
        });
        proposalIds.push(reverse.id);
      }
      await tenant.workflowExecution.update({
        where: { id: execution.id },
        data: {
          status: "ROLLED_BACK",
          completedAt: new Date(),
          output: {
            ...asRecord(execution.output),
            rollback: { proposalsCreated: proposalIds.length, proposalIds, rolledBackAt: new Date().toISOString() },
          } as never,
        },
      });
      return {
        ok: true,
        status: "ROLLED_BACK",
        workflowExecutionId: execution.id,
        proposalsCreated: proposalIds.length,
      };
    });
  }
}
