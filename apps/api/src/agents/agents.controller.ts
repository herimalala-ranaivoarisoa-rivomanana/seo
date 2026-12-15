import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  paginationSchema,
  triggerAgentSchema,
  type PaginationInput,
  type TriggerAgentInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { AgentsService } from "./agents.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Agents endpoints (Module 6): catalog, manual trigger, execution trace. */
@ApiTags("agents")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class AgentsController {
  constructor(@Inject(AgentsService) private readonly agents: AgentsService) {}

  @Get("projects/:projectId/agents")
  @RequirePermissions("agent:read")
  @ApiOperation({ summary: "The 7 specialized SEO agents for a project (system agents seeded on first access)" })
  listAgents(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.agents.listAgents(ctx.organization.id, ctx.user.userId, projectId);
  }

  @RequireQuota("aiRuns")
  @Post("projects/:projectId/agents/:agentRef/execute")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("agent:execute")
  @ApiOperation({ summary: "Trigger an agent execution (by agent id or type; processed by the worker agent queue)" })
  trigger(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Param("agentRef") agentRef: string,
    @Body(zodPipe(triggerAgentSchema)) input: TriggerAgentInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.agents.trigger(ctx.organization.id, ctx.user.userId, projectId, agentRef, input);
  }

  @Get("agent-executions/:id")
  @RequirePermissions("agent:read")
  @ApiOperation({ summary: "One agent execution with its step-by-step tool-call trace (persisted in output.steps)" })
  getExecution(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.agents.getExecution(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("projects/:projectId/agent-executions")
  @RequirePermissions("agent:read")
  @ApiOperation({ summary: "Agent execution history for a project" })
  listExecutions(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.agents.listExecutions(ctx.organization.id, ctx.user.userId, projectId, query);
  }
}
