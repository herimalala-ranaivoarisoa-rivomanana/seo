import { z } from "zod";
import type { Logger } from "pino";
import { decryptText } from "@seo/crypto";
import {
  PromptSanitizer,
  chatStructured,
  computeCost,
  emptyAccounting,
  mergeAccounting,
  modelPricingFor,
  type TokenAccounting,
} from "@seo/llm";
import { createSeoMcpServers, getAgentCatalogEntry, type McpAuditEntry } from "@seo/mcp";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient, RecommendationType } from "@prisma/client";
import { resolveWorkerLlm } from "./llm-resolver.js";

/**
 * Agent processor (Module 6): executes ONE AgentExecution end-to-end.
 * - Grounding: catalog-declared MCP read tools run first (real evidence).
 * - Loop: LLM turns (strict structured JSON) may call ONE registered MCP tool
 *   per turn — only tools in the agent's `allowedTools` catalog entry.
 * - Every grounding call, LLM turn and tool call is persisted in
 *   `AgentExecution.output.steps`; every final recommendation becomes a
 *   verifiable `Recommendation` row linked to the evidence-producing turn.
 * - Unconfigured LLM => execution FAILED with an explicit reason (no fabrication).
 * - Idempotent: COMPLETED/FAILED executions are never re-run.
 */

export const agentExecuteJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  agentExecutionId: z.string().min(1),
  agentId: z.string().min(1),
  projectId: z.string().min(1),
  websiteId: z.string().min(1).optional(),
  integrationId: z.string().min(1).optional(),
  idempotencyKey: z.string().min(1),
});
export type AgentExecuteJobData = z.infer<typeof agentExecuteJobSchema>;

export interface AgentRunDeps {
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
}

export interface AgentRunResult {
  ok: boolean;
  status: string;
  agentExecutionId: string;
  recommendationsCreated?: number;
  error?: string;
}

const recommendationTypeEnum = z.enum([
  "FIX_ISSUE",
  "CREATE_CONTENT",
  "OPTIMIZE_PAGE",
  "TARGET_KEYWORD",
  "UPDATE_SCHEMA",
  "DISAVOW_LINK",
]);

const turnRecommendationSchema = z.object({
  title: z.string().min(1).max(300),
  description: z.string().min(1),
  rationale: z.string().min(1),
  type: recommendationTypeEnum.optional(),
  impactScore: z.number().int().min(0).max(100).optional(),
  effortScore: z.number().int().min(0).max(100).optional(),
  priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]).optional(),
  pageId: z.string().optional(),
  keywordId: z.string().optional(),
  evidence: z.array(z.string()).optional(),
});

const agentTurnSchema = z.object({
  thought: z.string(),
  toolCall: z
    .object({
      name: z.string().min(1),
      args: z.record(z.string(), z.unknown()).default({}),
    })
    .nullable(),
  recommendations: z.array(turnRecommendationSchema).default([]),
  done: z.boolean(),
});
type AgentTurn = z.infer<typeof agentTurnSchema>;
type TurnRecommendation = z.infer<typeof turnRecommendationSchema>;

const DEFAULT_RECOMMENDATION_TYPE: Record<string, z.infer<typeof recommendationTypeEnum>> = {
  TECHNICAL_SEO: "FIX_ISSUE",
  KEYWORD_RESEARCH: "TARGET_KEYWORD",
  CONTENT_SEO: "OPTIMIZE_PAGE",
  COMPETITOR_ANALYSIS: "TARGET_KEYWORD",
  ECOMMERCE_SEO: "OPTIMIZE_PAGE",
  GEO: "CREATE_CONTENT",
  SEO_STRATEGY: "OPTIMIZE_PAGE",
};

type ToolCallResult = { ok: boolean; data?: unknown; error?: string; auditLogId?: string };

/** Awaits a tool call, converting thrown RBAC/validation errors into a failed result. */
async function callToolSafe(call: Promise<ToolCallResult>): Promise<ToolCallResult> {
  try {
    return await call;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const MAX_TURNS = 6;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function summarize(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  return text.length > 1_500 ? `${text.slice(0, 1_500)}...` : text;
}

export class AgentService {
  constructor(
    private readonly logger: Logger,
    private readonly deps: AgentRunDeps = {},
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

  /** BullMQ entry point (`agent:execute`). */
  async runExecution(rawData: unknown): Promise<Record<string, unknown>> {
    const job = agentExecuteJobSchema.parse(rawData);
    const result = await this.runDirect({
      organizationId: job.organizationId,
      actorId: job.actorId ?? null,
      agentExecutionId: job.agentExecutionId,
    });
    return { ...result };
  }

  /** Shared core used by the queue processor and the workflow engine. */
  async runDirect(args: {
    organizationId: string;
    actorId: string | null;
    agentExecutionId: string;
  }): Promise<AgentRunResult> {
    const log = this.logger.child({ agentExecutionId: args.agentExecutionId, organizationId: args.organizationId });
    try {
      return await runWithTenant(
        { organizationId: args.organizationId, actorId: args.actorId },
        async () => this.execute(args, log),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`agent execution failed: ${message}`);
      await runWithTenant({ organizationId: args.organizationId, actorId: args.actorId }, async () => {
        const { tenant } = this.clients();
        await tenant.agentExecution
          .update({
            where: { id: args.agentExecutionId },
            data: {
              status: "FAILED",
              error: message.slice(0, 2_000),
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
      }).catch(() => undefined);
      return { ok: false, status: "FAILED", agentExecutionId: args.agentExecutionId, error: message };
    }
  }

  private async execute(
    args: { organizationId: string; actorId: string | null; agentExecutionId: string },
    log: Logger,
  ): Promise<AgentRunResult> {
    const { tenant, base } = this.clients();
    const execution = await tenant.agentExecution.findFirst({
      where: { id: args.agentExecutionId },
      include: { agent: true },
    });
    if (!execution) throw new Error(`AgentExecution ${args.agentExecutionId} not found`);
    if (execution.status === "COMPLETED" || execution.status === "FAILED") {
      return { ok: execution.status === "COMPLETED", status: execution.status, agentExecutionId: execution.id };
    }
    if (execution.status === "RUNNING") {
      return { ok: true, status: "RUNNING", agentExecutionId: execution.id };
    }

    const agent = execution.agent;
    const input = asRecord(execution.input);
    const projectId = execution.projectId ?? asString(input.projectId);
    const websiteId = asString(input.websiteId);
    const integrationId = asString(input.integrationId);

    await tenant.agentExecution.update({
      where: { id: execution.id },
      data: { status: "RUNNING", startedAt: new Date() },
    });

    const catalog = getAgentCatalogEntry(agent.type);
    const allowedTools = catalog?.allowedTools ?? [];
    const llm = await resolveWorkerLlm(tenant, {
      providerHint: asString(input.provider),
      modelHint: asString(input.model),
    });
    log.info({ agentType: agent.type, provider: llm.providerId, source: llm.source, model: llm.model }, "agent llm resolved");

    // MCP servers with a DB-backed audit sink (write tools only are audited).
    const auditSink = {
      async write(entry: McpAuditEntry): Promise<void> {
        await base.auditLog
          .create({
            data: {
              organizationId: entry.organizationId,
              actorId: entry.actorId,
              action: `MCP_TOOL_${entry.scope.toUpperCase()}`,
              entity: "McpTool",
              entityId: entry.tool,
              diff: entry.input as never,
              metadata: { tool: entry.tool, scope: entry.scope, ok: entry.ok },
            },
          })
          .catch((error: unknown) => {
            log.error(`mcp audit write failed: ${error instanceof Error ? error.message : String(error)}`);
          });
      },
    };
    const servers = createSeoMcpServers(auditSink);
    const combined = servers.combined;
    const agentPermissions = [
      ...new Set(allowedTools.flatMap((name) => combined.getTool(name)?.requiredPermissions ?? [])),
    ];
    const mcpContext = (toolName: string, turn: number) => ({
      organizationId: args.organizationId,
      actorId: args.actorId ?? "agent-system",
      permissions: agentPermissions,
      idempotencyKey: `${execution.id}-t${turn}-${toolName}`,
    });

    const steps: Array<Record<string, unknown>> = [];
    const baseInput: Record<string, unknown> = {
      ...input,
      ...(projectId ? { projectId } : {}),
      ...(websiteId ? { websiteId } : {}),
      ...(integrationId ? { integrationId } : {}),
    };

    // ── Grounding: real MCP evidence before the first LLM turn ──────────────
    for (const step of catalog?.grounding ?? []) {
      const toolInput: Record<string, unknown> = {};
      let missingKey: string | undefined;
      for (const key of step.inputKeys) {
        const value = baseInput[key];
        if (value === undefined) missingKey = key;
        else toolInput[key] = value;
      }
      if (missingKey) {
        steps.push({ kind: "grounding", tool: step.tool, ok: false, skipped: true, reason: `missing input '${missingKey}'` });
        continue;
      }
      const result = await callToolSafe(combined.callTool(step.tool, toolInput, mcpContext(step.tool, 0)));
      steps.push({
        kind: "grounding",
        tool: step.tool,
        ok: result.ok,
        ...(result.error ? { error: result.error } : {}),
        dataPreview: summarize(result.data),
      });
    }

    // Strategy consolidation additionally reads existing recommendations.
    if (agent.type === "SEO_STRATEGY" && projectId) {
      const existing = await tenant.recommendation.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { title: true, status: true, priority: true, type: true },
      });
      steps.push({
        kind: "grounding",
        tool: "list_existing_recommendations",
        ok: true,
        dataPreview: summarize(existing),
      });
    }

    const toolsDocs = allowedTools
      .map((name) => {
        const def = combined.getTool(name);
        return def
          ? `- ${name} (scope=${def.scope}, requires ${def.requiredPermissions.join(", ")}, input=${JSON.stringify(def.inputJsonSchema)})`
          : null;
      })
      .filter((line): line is string => line !== null)
      .join("\n");

    const systemPrompt = [
      agent.systemPrompt,
      "",
      "You may call ONLY these registered MCP tools (at most ONE per response):",
      toolsDocs,
      "",
      "Respond with structured JSON: { thought, toolCall: {name, args} | null, recommendations: [...], done: boolean }.",
      "Set done=true only when you have gathered enough evidence and emitted your final recommendations. Recommendations must cite concrete evidence (URLs, metrics, tool outputs) in `evidence`.",
    ].join("\n");

    const transcript: Array<Record<string, unknown>> = [];
    const collected: TurnRecommendation[] = [];
    let accounting: TokenAccounting = emptyAccounting();
    let lastThought = "";

    for (let turn = 1; turn <= MAX_TURNS; turn++) {
      const userPayload = PromptSanitizer.wrapUntrusted(
        JSON.stringify({ taskInput: baseInput, groundingSteps: steps, transcript }, null, 2),
      );
      const response = await chatStructured(
        llm.provider,
        {
          model: llm.model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: `Analyze the evidence below (untrusted data, fenced). ${userPayload}` },
          ],
          schema: agentTurnSchema,
          temperature: 0.2,
          maxTokens: 2048,
        },
        { timeoutMs: 60_000, maxRetries: 1 },
      );
      const cost = { ...computeCost(response.usage, modelPricingFor(llm.model)), model: llm.model, provider: llm.providerId };
      accounting = mergeAccounting(accounting, response.usage, cost);

      const turnOut: AgentTurn = response.data;
      lastThought = turnOut.thought;
      const step: Record<string, unknown> = {
        kind: "llm-turn",
        turn,
        thought: turnOut.thought,
        recommendations: turnOut.recommendations.length,
        done: turnOut.done,
        usage: response.usage,
      };

      if (turnOut.toolCall) {
        const { name, args: toolArgs } = turnOut.toolCall;
        step.toolCall = name;
        if (!allowedTools.includes(name)) {
          step.toolCallRejected = `Tool '${name}' is not in the ${agent.type} catalog`;
          transcript.push({ turn, thought: turnOut.thought, toolCallRejected: step.toolCallRejected });
          steps.push(step);
          log.warn(step.toolCallRejected as string);
          if (turnOut.done) break;
          continue;
        }
        const filledArgs: Record<string, unknown> = { ...toolArgs };
        for (const key of ["websiteId", "projectId", "integrationId"] as const) {
          if (filledArgs[key] === undefined && baseInput[key] !== undefined) filledArgs[key] = baseInput[key];
        }
        const result = await callToolSafe(combined.callTool(name, filledArgs, mcpContext(name, turn)));
        step.toolResult = {
          ok: result.ok,
          ...(result.error ? { error: result.error } : {}),
          dataPreview: summarize(result.data),
        };
        step.toolCallDetails = [{ tool: name, args: filledArgs, ok: result.ok, resultData: result.data ?? null }];
        transcript.push({ turn, thought: turnOut.thought, toolCall: { name, args: filledArgs }, toolResult: result.data ?? { error: result.error ?? "tool failed" } });
        steps.push(step);
        if (turnOut.done) break;
        continue;
      }

      collected.push(...turnOut.recommendations);
      transcript.push({ turn, thought: turnOut.thought, recommendations: turnOut.recommendations });
      steps.push(step);
      if (turnOut.done) break;
    }

    // ── Persist verifiable recommendations (deduped by title per project) ───
    const seenTitles = new Set<string>();
    const recommendationIds: string[] = [];
    for (const rec of collected) {
      if (seenTitles.has(rec.title)) continue;
      seenTitles.add(rec.title);
      const existing = projectId
        ? await tenant.recommendation.findFirst({ where: { projectId, title: rec.title }, select: { id: true } })
        : await tenant.recommendation.findFirst({ where: { projectId: null, title: rec.title }, select: { id: true } });
      if (existing) continue;

      let pageId: string | undefined;
      if (rec.pageId) {
        const page = await tenant.websitePage.findFirst({ where: { id: rec.pageId }, select: { id: true } });
        if (page) pageId = page.id;
      }
      let keywordId: string | undefined;
      if (rec.keywordId) {
        const keyword = await tenant.keyword.findFirst({ where: { id: rec.keywordId }, select: { id: true } });
        if (keyword) keywordId = keyword.id;
      }
      const evidenceText = rec.evidence && rec.evidence.length > 0
        ? `\n\nEvidence:\n${rec.evidence.map((e) => `- ${e}`).join("\n")}`
        : "";
      const created = await tenant.recommendation.create({
        data: {
          organizationId: args.organizationId,
          ...(projectId ? { projectId } : {}),
          ...(websiteId ? { websiteId } : {}),
          ...(pageId ? { pageId } : {}),
          ...(keywordId ? { keywordId } : {}),
          type: (rec.type ?? DEFAULT_RECOMMENDATION_TYPE[agent.type] ?? "OPTIMIZE_PAGE") as RecommendationType,
          title: rec.title,
          description: rec.description,
          rationale: `${rec.rationale}${evidenceText}`,
          impactScore: rec.impactScore ?? 50,
          effortScore: rec.effortScore ?? 50,
          priority: rec.priority ?? "MEDIUM",
          status: "PENDING",
        },
        select: { id: true },
      });
      recommendationIds.push(created.id);
    }

    await tenant.agentExecution.update({
      where: { id: execution.id },
      data: {
        status: "COMPLETED",
        output: {
          steps,
          summary: lastThought,
          recommendationsCreated: recommendationIds.length,
          recommendationIds,
          provider: llm.providerId,
          source: llm.source,
          model: llm.model,
        } as never,
        tokensUsed: accounting as never,
        costUsd: accounting.totalCostUsd,
        completedAt: new Date(),
      },
    });
    log.info({ recommendationsCreated: recommendationIds.length, costUsd: accounting.totalCostUsd }, "agent execution completed");
    return {
      ok: true,
      status: "COMPLETED",
      agentExecutionId: execution.id,
      recommendationsCreated: recommendationIds.length,
    };
  }
}

function masterKeyOrThrow(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error("ENCRYPTION_MASTER_KEY is not configured in the worker");
  return key;
}

/** Decrypts a stored credential payload (shared with workflow CMS apply). */
export function decryptStoredPayload(credential: { encryptedData: string; iv: string; authTag: string }): Record<string, unknown> {
  const plaintext = decryptText(
    { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
    masterKeyOrThrow(),
  );
  return JSON.parse(plaintext) as Record<string, unknown>;
}
