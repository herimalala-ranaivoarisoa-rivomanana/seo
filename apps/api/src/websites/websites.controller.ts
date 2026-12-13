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
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  paginationSchema,
  updateWebsiteSchema,
  type PaginationInput,
  type UpdateWebsiteInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { CrawlVisualizerService } from "../crawl/crawl-visualizer.service.js";
import { WebsitesService } from "./websites.service.js";

/** Parses an optional integer query value (`undefined` when absent/invalid). */
function parseOptionalInt(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Single-website endpoints: CRUD, discovered pages, crawl tree. */
@ApiTags("websites")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller("websites")
export class WebsitesController {
  constructor(
    @Inject(WebsitesService) private readonly websites: WebsitesService,
    @Inject(CrawlVisualizerService) private readonly crawl: CrawlVisualizerService,
  ) {}

  @Get(":id")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Get one website" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.getByIdOr404(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch(":id")
  @RequirePermissions("website:update")
  @ApiOperation({ summary: "Update a website" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateWebsiteSchema)) input: UpdateWebsiteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.update(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("website:delete")
  @ApiOperation({ summary: "Soft-delete a website" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.websites.remove(ctx.organization.id, ctx.user.userId, id);
  }

  @Get(":id/pages")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Discovered pages (cursor pagination; filters: statusCode, minDepth, maxDepth)" })
  listPages(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
    @Query("statusCode") statusCode?: string,
    @Query("minDepth") minDepth?: string,
    @Query("maxDepth") maxDepth?: string,
  ) {
    const ctx = requireContext(organization, user);
    const status = parseOptionalInt(statusCode);
    const min = parseOptionalInt(minDepth);
    const max = parseOptionalInt(maxDepth);
    return this.websites.listPages(ctx.organization.id, ctx.user.userId, id, query, {
      ...(status !== undefined ? { statusCode: status } : {}),
      ...(min !== undefined ? { minDepth: min } : {}),
      ...(max !== undefined ? { maxDepth: max } : {}),
    });
  }

  @Get(":id/pages/:pageId")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Get one discovered page" })
  getPage(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Param("pageId") pageId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.getPageOr404(ctx.organization.id, ctx.user.userId, id, pageId);
  }

  @Get(":id/crawl-tree")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Hierarchical URL tree of discovered pages (path-segment hierarchy)" })
  crawlTree(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawl.getTree(ctx.organization.id, ctx.user.userId, id);
  }
}
