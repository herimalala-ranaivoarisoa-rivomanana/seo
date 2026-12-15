import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Get,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  connectLlmProviderSchema,
  llmPingSchema,
  type ConnectLlmProviderInput,
  type LlmPingInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { LlmRouterService, type LlmProviderId } from "./llm-router.service.js";

/** LLM provider routing endpoints (Module 6): catalog, encrypted connect, live ping. */
@ApiTags("llm")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class AiController {
  constructor(@Inject(LlmRouterService) private readonly router: LlmRouterService) {}

  @Get("llm/providers")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "LLM provider catalog (OpenRouter/Claude/OpenAI-compatible) with configured status — keys never exposed" })
  catalog(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.router.catalog(ctx.organization.id, ctx.user.userId);
  }

  @Post("llm/providers/:providerId/connect")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Connect an LLM provider (API key encrypted at rest, AES-256-GCM)" })
  connect(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("providerId") providerId: string,
    @Body(zodPipe(connectLlmProviderSchema)) input: ConnectLlmProviderInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.router.connectProvider(ctx.organization.id, ctx.user.userId, providerId as LlmProviderId, input);
  }

  @Delete("llm/providers/:providerId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("integration:delete")
  @ApiOperation({ summary: "Disconnect an LLM provider (deletes the encrypted credential)" })
  async disconnect(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("providerId") providerId: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.router.disconnectProvider(ctx.organization.id, ctx.user.userId, providerId as LlmProviderId);
  }

  @Post("llm/ping")
  @RequirePermissions("agent:execute")
  @ApiOperation({ summary: "Live connectivity probe — performs one tiny real model call (explicit error when unconfigured)" })
  ping(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(llmPingSchema)) input: LlmPingInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.router.ping(ctx.organization.id, ctx.user.userId, input.provider as LlmProviderId, input.model);
  }
}
