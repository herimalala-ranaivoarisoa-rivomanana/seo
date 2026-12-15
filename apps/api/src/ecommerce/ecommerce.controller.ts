import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { z } from "zod";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { EcommerceService } from "./ecommerce.service.js";

const analyzeBodySchema = z.object({ persist: z.boolean().optional() }).strict();

/** E-commerce SEO endpoints: tailored audits, overview, product optimizer. */
@ApiTags("ecommerce")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class EcommerceController {
  constructor(@Inject(EcommerceService) private readonly ecommerce: EcommerceService) {}

  @Post("websites/:id/ecommerce/audit")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Run tailored e-commerce audit (classifies pages, persists EC_* issues)" })
  runAudit(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.ecommerce.runAudit(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("websites/:id/ecommerce/overview")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Page-type distribution overview (stored classifications)" })
  overview(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.ecommerce.overview(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("integrations/catalog/:itemId/optimizer")
  @RequirePermissions("integration:read")
  @ApiOperation({ summary: "Product SEO optimizer preview (no persistence)" })
  optimizerPreview(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("itemId") itemId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.ecommerce.optimizeCatalogItem(ctx.organization.id, ctx.user.userId, itemId, false);
  }

  @Post("integrations/catalog/:itemId/analyze")
  @RequirePermissions("integration:sync")
  @ApiOperation({ summary: "Analyze a catalog product and persist issues + Recommendation" })
  analyze(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("itemId") itemId: string,
    @Body(zodPipe(analyzeBodySchema)) input: { persist?: boolean },
  ) {
    const ctx = requireContext(organization, user);
    // persist=false => preview only (issues computed, nothing written);
    // default true persists issues + Recommendation (see optimizeCatalogItem).
    return this.ecommerce.optimizeCatalogItem(ctx.organization.id, ctx.user.userId, itemId, input.persist ?? true);
  }
}
