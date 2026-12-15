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
  connectAiProviderSchema,
  createAiPromptSchema,
  paginationSchema,
  runAiVisibilitySchema,
  updateAiPromptSchema,
  type ConnectAiProviderInput,
  type CreateAiPromptInput,
  type PaginationInput,
  type RunAiVisibilityInput,
  type UpdateAiPromptInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { AiSearchService } from "./ai-search.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** AI Visibility (GEO) endpoints: providers, prompts, checks, dashboard, trends. */
@ApiTags("ai-visibility")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class AiSearchController {
  constructor(@Inject(AiSearchService) private readonly aiSearch: AiSearchService) {}

  @Get("projects/:projectId/ai-search/providers")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "AI search provider catalog with configured/demo status per provider" })
  providers(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.providers(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/ai-search/providers/:providerId/connect")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Connect an AI search provider (API key encrypted at rest)" })
  connect(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Param("providerId") providerId: string,
    @Body(zodPipe(connectAiProviderSchema)) input: ConnectAiProviderInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.connectProvider(ctx.organization.id, ctx.user.userId, projectId, providerId, input);
  }

  @Delete("projects/:projectId/ai-search/providers/:providerId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("integration:delete")
  @ApiOperation({ summary: "Disconnect an AI search provider (deletes encrypted credential)" })
  async disconnect(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Param("providerId") providerId: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.aiSearch.disconnectProvider(ctx.organization.id, ctx.user.userId, projectId, providerId);
  }

  @Get("projects/:projectId/ai-prompts")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "List monitored AI prompts" })
  listPrompts(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.listPrompts(ctx.organization.id, ctx.user.userId, projectId, query);
  }

  @Post("projects/:projectId/ai-prompts")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Add a monitored prompt" })
  createPrompt(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createAiPromptSchema)) input: CreateAiPromptInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.createPrompt(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Patch("ai-prompts/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update a monitored prompt" })
  updatePrompt(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateAiPromptSchema)) input: UpdateAiPromptInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.updatePrompt(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("ai-prompts/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Delete a monitored prompt" })
  async removePrompt(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.aiSearch.removePrompt(ctx.organization.id, ctx.user.userId, id);
  }

  @RequireQuota("aiRuns")
  @Post("projects/:projectId/ai-visibility/check")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run on-demand visibility checks (queued; explicit unconfigured response when no provider connected)" })
  runChecks(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(runAiVisibilitySchema)) input: RunAiVisibilityInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.runChecks(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("projects/:projectId/ai-visibility")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "GEO dashboard: mention rates, cited URLs, competitor share of voice, recent checks" })
  dashboard(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.aiSearch.dashboard(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Get("projects/:projectId/ai-visibility/trends")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Daily visibility trend series (?engine=&days=30)" })
  trends(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query("engine") engine?: string,
    @Query("days") days?: string,
  ) {
    const ctx = requireContext(organization, user);
    const parsedDays = days ? Number.parseInt(days, 10) : Number.NaN;
    return this.aiSearch.trends(
      ctx.organization.id,
      ctx.user.userId,
      projectId,
      engine && engine.length > 0 ? engine : undefined,
      Number.isFinite(parsedDays) ? parsedDays : 30,
    );
  }
}
