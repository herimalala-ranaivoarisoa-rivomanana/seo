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
  createContentBriefSchema,
  createContentClusterSchema,
  generateBriefSchema,
  paginationSchema,
  updateContentBriefSchema,
  updateContentClusterSchema,
  type CreateContentBriefInput,
  type CreateContentClusterInput,
  type GenerateBriefInput,
  type PaginationInput,
  type UpdateContentBriefInput,
  type UpdateContentClusterInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { ContentService } from "./content.service.js";

/** Content strategy endpoints: clusters + authority, briefs, editorial calendar, link suggestions. */
@ApiTags("content-strategy")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class ContentController {
  constructor(@Inject(ContentService) private readonly content: ContentService) {}

  @Get("projects/:projectId/content-clusters/authority")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Topic authority per cluster (measured rankings; null when no data)" })
  authority(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.authority(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Get("projects/:projectId/content-clusters")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List content clusters" })
  listClusters(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.listClusters(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/content-clusters")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Create a content cluster" })
  createCluster(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createContentClusterSchema)) input: CreateContentClusterInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.createCluster(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("content-clusters/:id")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Get one content cluster" })
  getCluster(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.getCluster(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("content-clusters/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update a content cluster" })
  updateCluster(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateContentClusterSchema)) input: UpdateContentClusterInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.updateCluster(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("content-clusters/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Delete a content cluster" })
  async removeCluster(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.content.removeCluster(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("projects/:projectId/content-briefs/generate")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Generate an intent-aware brief from a keyword (outline + link suggestions)" })
  generateBrief(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(generateBriefSchema)) input: GenerateBriefInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.generateBrief(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("projects/:projectId/content-briefs")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List content briefs (cursor-paginated)" })
  listBriefs(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.listBriefs(ctx.organization.id, ctx.user.userId, projectId, query);
  }

  @Post("projects/:projectId/content-briefs")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Create a content brief manually" })
  createBrief(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createContentBriefSchema)) input: CreateContentBriefInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.createBrief(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("projects/:projectId/editorial-calendar")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Editorial calendar for a YYYY-MM month (briefs grouped by due date)" })
  calendar(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query("month") month?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.calendar(ctx.organization.id, ctx.user.userId, projectId, month ?? "");
  }

  @Get("content-briefs/:id")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Get one content brief" })
  getBrief(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.getBrief(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("content-briefs/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update a content brief (status workflow, due date, published URL)" })
  updateBrief(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateContentBriefSchema)) input: UpdateContentBriefInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.updateBrief(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("content-briefs/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Delete a content brief" })
  async removeBrief(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.content.removeBrief(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("websites/:id/link-suggestions")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Internal-link suggestions for orphan pages (hub sources + anchor text)" })
  linkSuggestions(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.content.linkSuggestions(ctx.organization.id, ctx.user.userId, id);
  }
}
