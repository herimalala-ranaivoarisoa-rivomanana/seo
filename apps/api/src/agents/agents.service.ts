import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AgentType } from "@prisma/client";
import { AGENT_CATALOG, getAgentCatalogEntry, type AgentTypeValue } from "@seo/mcp";
import type { CursorPagination } from "@seo/types";
import type { TriggerAgentInput } from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { AgentsQueueService } from "./agents-queue.service.js";

/**
 * AgentsModule (Module 6): the 7 specialized SEO agents.
 * System agents are seeded per project (isSystem rows) from the shared
 * catalog; executions are persisted as AgentExecution rows and processed by
 * the worker `agent` queue, which may only call registered MCP tools.
 */
@Injectable()
export class AgentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AgentsQueueService) private readonly queue: AgentsQueueService,
  ) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  /** Lazily seeds the 7 system agents for a project (idempotent by type). */
  async ensureSystemAgents(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const created = [];
      for (const entry of AGENT_CATALOG) {
        const existing = await this.prisma.tenant.agent.findFirst({
          where: { projectId, type: entry.type as AgentType, isSystem: true },
          select: { id: true },
        });
        if (!existing) {
          const agent = await this.prisma.tenant.agent.create({
            data: {
              organizationId,
              projectId,
              name: entry.name,
              type: entry.type as AgentType,
              description: entry.description,
              systemPrompt: entry.systemPrompt,
              capabilities: entry.allowedTools,
              config: { grounding: entry.grounding },
              isActive: true,
              isSystem: true,
            },
            select: { id: true },
          });
          created.push(agent.id);
        }
      }
      return this.prisma.tenant.agent.findMany({
        where: { projectId, isSystem: true },
        orderBy: { name: "asc" },
      });
    });
  }

  /** Agent catalog for a project (system agents + their allowed MCP tools). */
  async listAgents(organizationId: string, actorId: string, projectId: string) {
    const agents = await this.ensureSystemAgents(organizationId, actorId, projectId);
    return {
      projectId,
      agents: agents.map((agent) => {
        const catalog = getAgentCatalogEntry(agent.type);
        return {
          id: agent.id,
          name: agent.name,
          type: agent.type,
          description: agent.description,
          isActive: agent.isActive,
          isSystem: agent.isSystem,
          allowedTools: catalog?.allowedTools ?? [],
          groundingTools: catalog?.grounding.map((g) => g.tool) ?? [],
        };
      }),
    };
  }

  /** Triggers an execution by agent id or agent type (seeds system agents first). */
  async trigger(organizationId: string, actorId: string, projectId: string, agentRef: string, input: TriggerAgentInput) {
    await this.assertProject(organizationId, actorId, projectId);
    const agents = await this.ensureSystemAgents(organizationId, actorId, projectId);
    const byType = AGENT_CATALOG.some((c) => c.type === agentRef);
    const agent = byType
      ? agents.find((a) => a.type === (agentRef as AgentTypeValue))
      : agents.find((a) => a.id === agentRef);
    if (!agent) throw new NotFoundException("Agent not found");

    const websiteId = input.websiteId ?? null;
    const integrationId = input.integrationId ?? null;
    const executionInput: Record<string, unknown> = {
      ...(input.input ?? {}),
      projectId,
      ...(websiteId ? { websiteId } : {}),
      ...(integrationId ? { integrationId } : {}),
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
    };
    const execution = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.agentExecution.create({
        data: {
          organizationId,
          agentId: agent.id,
          projectId,
          input: executionInput,
          status: "PENDING",
        },
        select: { id: true, status: true },
      }),
    );
    const jobId = await this.queue.enqueueExecute({
      organizationId,
      actorId,
      agentExecutionId: execution.id,
      agentId: agent.id,
      projectId,
      ...(websiteId ? { websiteId } : {}),
      ...(integrationId ? { integrationId } : {}),
      idempotencyKey: `agent-${execution.id}`,
    });
    return { executionId: execution.id, jobId, agentId: agent.id, agentType: agent.type, status: execution.status };
  }

  async getExecution(organizationId: string, actorId: string, executionId: string) {
    const execution = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.agentExecution.findFirst({
        where: { id: executionId },
        include: { agent: { select: { id: true, name: true, type: true } } },
      }),
    );
    if (!execution) throw new NotFoundException("Agent execution not found");
    return execution;
  }

  async listExecutions(organizationId: string, actorId: string, projectId: string, pagination: CursorPagination) {
    await this.assertProject(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.agentExecution.findMany({
        where: { projectId },
        include: { agent: { select: { id: true, name: true, type: true } } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }
}
