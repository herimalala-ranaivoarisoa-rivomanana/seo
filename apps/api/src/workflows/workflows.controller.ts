import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  approvalDecisionSchema,
  createWorkflowSchema,
  executeWorkflowSchema,
  paginationSchema,
  updateWorkflowSchema,
  type ApprovalDecisionInput,
  type CreateWorkflowInput,
  type ExecuteWorkflowInput,
  type PaginationInput,
  type UpdateWorkflowInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { WorkflowsService } from "./workflows.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Workflow + HITL endpoints (Module 6, ADR-005). */
@ApiTags("workflows")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class WorkflowsController {
  constructor(@Inject(WorkflowsService) private readonly workflows: WorkflowsService) {}

  @Get("workflows")
  @RequirePermissions("workflow:read")
  @ApiOperation({ summary: "Core workflow templates (seeded per organization) + custom workflows, optionally project-filtered" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query("projectId") projectId?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.listWorkflows(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("workflows")
  @RequirePermissions("workflow:create")
  @ApiOperation({ summary: "Create a custom DAG workflow (definition validated: nodes, branches, targets)" })
  create(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(createWorkflowSchema)) input: CreateWorkflowInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.createWorkflow(ctx.organization.id, ctx.user.userId, input);
  }

  @Get("workflows/:id")
  @RequirePermissions("workflow:read")
  @ApiOperation({ summary: "Workflow detail" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.getWorkflow(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("workflows/:id")
  @RequirePermissions("workflow:create")
  @ApiOperation({ summary: "Update a workflow (definition re-validated; version incremented)" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateWorkflowSchema)) input: UpdateWorkflowInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.updateWorkflow(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("workflows/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("workflow:create")
  @ApiOperation({ summary: "Delete (soft-delete) a workflow" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.workflows.deleteWorkflow(ctx.organization.id, ctx.user.userId, id);
  }

  @RequireQuota("workflowExecutions")
  @Post("workflows/:id/execute")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("workflow:execute")
  @ApiOperation({ summary: "Execute a workflow (worker runs the DAG; pauses at approval gates)" })
  execute(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(executeWorkflowSchema)) input: ExecuteWorkflowInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.executeWorkflow(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("workflow-executions")
  @RequirePermissions("workflow:read")
  @ApiOperation({ summary: "Workflow execution history (?projectId=)" })
  listExecutions(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query("projectId") projectId: string | undefined,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.listExecutions(ctx.organization.id, ctx.user.userId, projectId, query);
  }

  @Get("workflow-executions/:id")
  @RequirePermissions("workflow:read")
  @ApiOperation({ summary: "One execution with step history and approvals" })
  getExecution(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.getExecution(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("workflow-executions/:id/rollback")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("workflow:execute")
  @ApiOperation({ summary: "Rollback an execution: reverse HITL proposals for applied CMS changes + ROLLED_BACK status" })
  rollback(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.rollbackExecution(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("workflow-approvals")
  @RequirePermissions("workflow:approve")
  @ApiOperation({ summary: "HITL approval queue (?status=PENDING default) with before/after diffs" })
  listApprovals(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query("status") status?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.listApprovals(ctx.organization.id, ctx.user.userId, status ?? "PENDING");
  }

  @Get("workflow-approvals/:id")
  @RequirePermissions("workflow:read")
  @ApiOperation({ summary: "One approval request with beforeState/afterState diff preview" })
  getApproval(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.getApproval(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("workflow-approvals/:id/approve")
  @RequirePermissions("workflow:approve")
  @ApiOperation({ summary: "Approve a gated change — the worker applies the CMS mutation (audit-logged) and resumes the workflow" })
  approve(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(approvalDecisionSchema)) input: ApprovalDecisionInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.decideApproval(ctx.organization.id, ctx.user.userId, id, "APPROVED", input);
  }

  @Post("workflow-approvals/:id/reject")
  @RequirePermissions("workflow:approve")
  @ApiOperation({ summary: "Reject a gated change — the workflow execution fails with the rejection reason" })
  reject(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(approvalDecisionSchema)) input: ApprovalDecisionInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.workflows.decideApproval(ctx.organization.id, ctx.user.userId, id, "REJECTED", input);
  }
}
