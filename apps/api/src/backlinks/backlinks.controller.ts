import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  backlinkImportSchema,
  detectLostLinksSchema,
  paginationSchema,
  type BacklinkImportInput,
  type DetectLostLinksInput,
  type PaginationInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { BacklinksService } from "./backlinks.service.js";

/** Backlink endpoints: CSV/API import, listing, analytics overview, lost detection. */
@ApiTags("backlinks")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class BacklinksController {
  constructor(@Inject(BacklinksService) private readonly backlinks: BacklinksService) {}

  @Post("projects/:projectId/backlinks/import")
  @RequirePermissions("backlink:import")
  @ApiOperation({ summary: "Import backlinks (CSV/API rows, deduplicated upsert)" })
  importBacklinks(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(backlinkImportSchema)) input: BacklinkImportInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.backlinks.importBacklinks(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("projects/:projectId/backlinks/overview")
  @RequirePermissions("backlink:read")
  @ApiOperation({ summary: "Referring domains, anchor distribution, link-type counts (imported data only)" })
  overview(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.backlinks.overview(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/backlinks/detect-lost")
  @RequirePermissions("backlink:import")
  @ApiOperation({ summary: "Mark ACTIVE backlinks absent from the supplied live set as LOST" })
  detectLost(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(detectLostLinksSchema)) input: DetectLostLinksInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.backlinks.detectLost(ctx.organization.id, ctx.user.userId, projectId, input.liveSourceUrls);
  }

  @Get("projects/:projectId/backlinks")
  @RequirePermissions("backlink:read")
  @ApiOperation({ summary: "List backlinks (filters: status, linkType, competitorId)" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
    @Query("status") status?: string,
    @Query("linkType") linkType?: string,
    @Query("competitorId") competitorId?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.backlinks.list(ctx.organization.id, ctx.user.userId, projectId, query, {
      ...(status ? { status } : {}),
      ...(linkType ? { linkType } : {}),
      ...(competitorId ? { competitorId } : {}),
    });
  }
}
