import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { ApprovalStatus } from "@prisma/client";
import type { CursorPagination } from "@seo/types";
import type {
  ApprovalDecisionInput,
  CreateWorkflowInput,
  ExecuteWorkflowInput,
  UpdateWorkflowInput,
  WorkflowDefinitionInput,
} from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { validateWorkflowDefinition } from "./workflow-graph.js";
import { WORKFLOW_TEMPLATES } from "./workflow-templates.js";
import { WorkflowsQueueService } from "./workflows-queue.service.js";

/**
 * WorkflowsModule (Module 6, ADR-005): DAG workflows with conditional
 * branching, retries, pause/resume and mandatory human approval (HITL)
 * before any external CMS mutation. Executions run in the worker
 * `workflow` queue; approvals pause them (WAITING_APPROVAL) until a human
 * decides via this API, then `workflow:resume` continues or fails them.
 */
@Injectable()
export class WorkflowsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WorkflowsQueueService) private readonly queue: WorkflowsQueueService,
  ) {}

  /** Seeds the 5 core templates for the organization (idempotent by name). */
  async ensureTemplates(organizationId: string, actorId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      for (const template of WORKFLOW_TEMPLATES) {
        const existing = await this.prisma.tenant.workflow.findFirst({
          where: { name: template.name, isTemplate: true },
          select: { id: true },
        });
        if (!existing) {
          await this.prisma.tenant.workflow.create({
            data: {
              organizationId,
              name: template.name,
              description: template.description,
              definition: template.definition as never,
              status: "ACTIVE",
              isTemplate: true,
              tags: ["core"],
            },
          });
        }
      }
      return this.prisma.tenant.workflow.findMany({
        where: { isTemplate: true },
        orderBy: { name: "asc" },
      });
    });
  }

  async listWorkflows(organizationId: string, actorId: string, projectId?: string) {
    const templates = await this.ensureTemplates(organizationId, actorId);
    const custom = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflow.findMany({
        where: { isTemplate: false, ...(projectId ? { projectId } : {}) },
        orderBy: { createdAt: "desc" },
      }),
    );
    return { templates, workflows: custom };
  }

  private assertValidDefinition(definition: WorkflowDefinitionInput): void {
    const errors = validateWorkflowDefinition(definition);
    if (errors.length > 0) {
      throw new BadRequestException(`Invalid workflow definition: ${errors.join("; ")}`);
    }
  }

  async createWorkflow(organizationId: string, actorId: string, input: CreateWorkflowInput) {
    this.assertValidDefinition(input.definition);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflow.create({
        data: {
          organizationId,
          ...(input.projectId ? { projectId: input.projectId } : {}),
          name: input.name,
          ...(input.description ? { description: input.description } : {}),
          definition: input.definition as never,
          status: "DRAFT",
          isTemplate: input.isTemplate ?? false,
          tags: input.tags ?? [],
        },
      }),
    );
  }

  async getWorkflow(organizationId: string, actorId: string, workflowId: string) {
    const workflow = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflow.findFirst({ where: { id: workflowId } }),
    );
    if (!workflow) throw new NotFoundException("Workflow not found");
    return workflow;
  }

  async updateWorkflow(organizationId: string, actorId: string, workflowId: string, input: UpdateWorkflowInput) {
    if (input.definition) this.assertValidDefinition(input.definition);
    const updated = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const existing = await this.prisma.tenant.workflow.findFirst({ where: { id: workflowId }, select: { id: true } });
      if (!existing) return null;
      return this.prisma.tenant.workflow.update({
        where: { id: workflowId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.definition !== undefined ? { definition: input.definition as never } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
          version: { increment: 1 },
        },
      });
    });
    if (!updated) throw new NotFoundException("Workflow not found");
    return updated;
  }

  async deleteWorkflow(organizationId: string, actorId: string, workflowId: string): Promise<void> {
    await this.getWorkflow(organizationId, actorId, workflowId);
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.workflow.delete({ where: { id: workflowId } });
    });
  }

  /** Executes a workflow (creates WorkflowExecution + enqueues worker job). */
  async executeWorkflow(organizationId: string, actorId: string, workflowId: string, input: ExecuteWorkflowInput) {
    const workflow = await this.getWorkflow(organizationId, actorId, workflowId);
    if (workflow.status === "PAUSED" || workflow.status === "ARCHIVED") {
      throw new ConflictException(`Workflow is ${workflow.status} and cannot be executed — set it ACTIVE first`);
    }
    const projectId = input.projectId ?? workflow.projectId ?? null;
    const executionInput: Record<string, unknown> = {
      ...(input.input ?? {}),
      ...(input.websiteId ? { websiteId: input.websiteId } : {}),
      ...(input.integrationId ? { integrationId: input.integrationId } : {}),
      ...(projectId ? { projectId } : {}),
    };
    const execution = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowExecution.create({
        data: {
          organizationId,
          workflowId,
          ...(projectId ? { projectId } : {}),
          status: "PENDING",
          input: executionInput,
          context: {},
        },
        select: { id: true, status: true },
      }),
    );
    const jobId = await this.queue.enqueueExecute({
      organizationId,
      actorId,
      workflowExecutionId: execution.id,
      idempotencyKey: `workflow-${execution.id}`,
    });
    return { executionId: execution.id, jobId, workflowId, status: execution.status };
  }

  async getExecution(organizationId: string, actorId: string, executionId: string) {
    const execution = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowExecution.findFirst({
        where: { id: executionId },
        include: {
          workflow: { select: { id: true, name: true } },
          steps: { orderBy: { createdAt: "asc" } },
          approvals: { orderBy: { createdAt: "asc" } },
        },
      }),
    );
    if (!execution) throw new NotFoundException("Workflow execution not found");
    return execution;
  }

  async listExecutions(organizationId: string, actorId: string, projectId: string | undefined, pagination: CursorPagination) {
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowExecution.findMany({
        where: { ...(projectId ? { projectId } : {}) },
        include: { workflow: { select: { id: true, name: true } } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** HITL approval queue (default: pending). */
  async listApprovals(organizationId: string, actorId: string, status = "PENDING") {
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowApproval.findMany({
        where: { status: status as ApprovalStatus },
        include: { workflow: { select: { id: true, name: true } } },
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
    );
  }

  async getApproval(organizationId: string, actorId: string, approvalId: string) {
    const approval = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowApproval.findFirst({
        where: { id: approvalId },
        include: { workflow: { select: { id: true, name: true } } },
      }),
    );
    if (!approval) throw new NotFoundException("Workflow approval not found");
    return approval;
  }

  /**
   * Records a human decision and enqueues `workflow:resume`. The worker
   * applies any gated CMS change ONLY after APPROVED here (audit-logged),
   * or fails the execution on REJECTED.
   */
  async decideApproval(
    organizationId: string,
    actorId: string,
    approvalId: string,
    decision: "APPROVED" | "REJECTED",
    input: ApprovalDecisionInput,
  ) {
    const approval = await this.getApproval(organizationId, actorId, approvalId);
    if (approval.status !== "PENDING") {
      throw new ConflictException(`Approval is ${approval.status} — only PENDING approvals can be decided`);
    }
    const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.workflowApproval.update({
        where: { id: approvalId },
        data: {
          status: decision,
          approvedBy: actorId,
          approvedAt: new Date(),
          ...(input.note ? { description: `${approval.description}\n\nDecision note: ${input.note}` } : {}),
        },
      }),
    );
    if (approval.executionId) {
      await this.queue.enqueueResume({
        organizationId,
        actorId,
        workflowExecutionId: approval.executionId,
        approvalId,
        decision,
        idempotencyKey: `workflow-resume-${approval.executionId}-${approvalId}-${decision.toLowerCase()}`,
      });
    }
    return updated;
  }

  /** Queues a rollback: the worker creates reverse HITL proposals for every
   * CMS change applied during the execution and marks it ROLLED_BACK. */
  async rollbackExecution(organizationId: string, actorId: string, executionId: string) {
    const execution = await this.getExecution(organizationId, actorId, executionId);
    const jobId = await this.queue.enqueueRollback({
      organizationId,
      actorId,
      workflowExecutionId: execution.id,
      idempotencyKey: `workflow-rollback-${execution.id}-${Date.now()}`,
    });
    return { executionId: execution.id, jobId, status: "QUEUED" as const };
  }
}
