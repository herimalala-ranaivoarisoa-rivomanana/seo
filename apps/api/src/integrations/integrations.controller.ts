import {
  Body,
  Controller,
  Delete,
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
  connectGoogleSchema,
  connectShopifySchema,
  connectWordpressSchema,
  googleCallbackSchema,
  syncGoogleSchema,
  createMetadataChangeSchema,
  paginationSchema,
  rejectChangeSchema,
  shopifyCallbackSchema,
  type ConnectGoogleInput,
  type ConnectShopifyInput,
  type ConnectWordpressInput,
  type GoogleCallbackInput,
  type SyncGoogleInput,
  type CreateMetadataChangeInput,
  type PaginationInput,
  type RejectChangeInput,
  type ShopifyCallbackInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { IntegrationsService } from "./integrations.service.js";

/**
 * CMS integration endpoints (Shopify / WordPress).
 * Metadata changes are proposed here and applied ONLY via
 * `POST /metadata-changes/:id/approve` (human approval gate).
 */
@ApiTags("integrations")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class IntegrationsController {
  constructor(@Inject(IntegrationsService) private readonly integrations: IntegrationsService) {}

  @Get("integrations")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "List integrations with explicit connection/demo status" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.list(ctx.organization.id, ctx.user.userId);
  }

  @Get("integrations/guidance")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Project-type guidance per integration kind (WordPress/Shopify/GSC/GA4/built-in crawler)" })
  guidance(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    void ctx;
    return this.integrations.getGuidance();
  }

  @Get("integrations/google/authorize-url")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Google OAuth authorize URL for GSC/GA4 (explicit unconfigured state without client credentials)" })
  googleAuthorizeUrl(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query("type") type?: string,
    @Query("redirectUri") redirectUri?: string,
  ) {
    const ctx = requireContext(organization, user);
    void ctx;
    return this.integrations.getGoogleAuthorizeUrl(type === "GA4" ? "GA4" : "GSC", redirectUri && redirectUri.length > 0 ? redirectUri : undefined);
  }

  @Post("integrations/google/connect")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Connect GSC/GA4 with tokens (encrypted at rest, health-verified live)" })
  connectGoogle(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(connectGoogleSchema)) input: ConnectGoogleInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.connectGoogle(ctx.organization.id, ctx.user.userId, input);
  }

  @Post("integrations/google/callback")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Complete Google OAuth (code exchange → encrypted credential)" })
  googleCallback(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(googleCallbackSchema)) input: GoogleCallbackInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.handleGoogleCallback(ctx.organization.id, ctx.user.userId, input);
  }

  @Get("integrations/shopify/authorize-url")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Shopify OAuth authorize URL (explicit unconfigured state when app credentials are absent)" })
  shopifyAuthorizeUrl(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query("shop") shop: string,
    @Query("redirectUri") redirectUri: string,
  ) {
    const ctx = requireContext(organization, user);
    void ctx;
    return this.integrations.getShopifyAuthorizeUrl(shop ?? "", redirectUri ?? "");
  }

  @Post("integrations/shopify/connect")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Connect Shopify with an Admin API access token (encrypted at rest, health-verified)" })
  connectShopify(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(connectShopifySchema)) input: ConnectShopifyInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.connectShopify(ctx.organization.id, ctx.user.userId, input);
  }

  @Post("integrations/shopify/callback")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Complete Shopify OAuth (code exchange → encrypted credential)" })
  shopifyCallback(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(shopifyCallbackSchema)) input: ShopifyCallbackInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.handleShopifyCallback(ctx.organization.id, ctx.user.userId, input);
  }

  @Post("integrations/wordpress/connect")
  @RequirePermissions("integration:create")
  @ApiOperation({ summary: "Connect WordPress with an Application Password (encrypted at rest, health-verified)" })
  connectWordpress(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(connectWordpressSchema)) input: ConnectWordpressInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.connectWordpress(ctx.organization.id, ctx.user.userId, input);
  }

  @Get("integrations/:id/status")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Explicit connection status (connected / unconfigured-demo / error)" })
  status(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.getStatus(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("integrations/:id")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Get one integration (status view, no secrets)" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.getStatus(ctx.organization.id, ctx.user.userId, id);
  }

  @Delete("integrations/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("integration:delete")
  @ApiOperation({ summary: "Disconnect (soft-delete integration + credentials)" })
  async disconnect(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.integrations.disconnect(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("integrations/:id/sync")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("integration:sync")
  @ApiOperation({ summary: "Enqueue a CMS sync job (worker imports catalog; 202 + jobId)" })
  sync(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(syncGoogleSchema)) input: SyncGoogleInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.sync(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("integrations/:id/catalog")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Imported catalog items (cursor-paginated)" })
  catalog(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.listCatalog(ctx.organization.id, ctx.user.userId, id, query);
  }

  @Post("integrations/:id/metadata-changes")
  @RequirePermissions("integration:sync")
  @ApiOperation({ summary: "Propose a metadata change (PENDING_APPROVAL with before/after snapshot — nothing applied yet)" })
  createChange(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(createMetadataChangeSchema)) input: CreateMetadataChangeInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.createMetadataChange(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("integrations/:id/metadata-changes")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Metadata change history (before/after, decisions, failures)" })
  listChanges(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.listMetadataChanges(ctx.organization.id, ctx.user.userId, id, query);
  }

  @Post("metadata-changes/:changeId/approve")
  @RequirePermissions("workflow:approve")
  @ApiOperation({ summary: "HUMAN APPROVAL GATE: apply the approved metadata change to the CMS now" })
  approve(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("changeId") changeId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.approveChange(ctx.organization.id, ctx.user.userId, changeId);
  }

  @Post("metadata-changes/:changeId/reject")
  @RequirePermissions("workflow:approve")
  @ApiOperation({ summary: "Reject a pending metadata change (no CMS mutation)" })
  reject(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("changeId") changeId: string,
    @Body(zodPipe(rejectChangeSchema)) input: RejectChangeInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.integrations.rejectChange(ctx.organization.id, ctx.user.userId, changeId, input);
  }
}
