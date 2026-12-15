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
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  createProjectSchema,
  createWebsiteSchema,
  paginationSchema,
  updateProjectSchema,
  type CreateProjectInput,
  type CreateWebsiteInput,
  type PaginationInput,
  type UpdateProjectInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { WebsitesService } from "../websites/websites.service.js";
import { ProjectsService } from "./projects.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Resolves the mandatory org/user context or fails closed. */
function requireContext(
  organization: OrganizationContextInfo | undefined,
  user: AuthenticatedUser | undefined,
): { organization: OrganizationContextInfo; user: AuthenticatedUser } {
  if (!organization || !user) throw new UnauthorizedException("Organization context required");
  return { organization, user };
}

/**
 * Project endpoints (tenant + RBAC enforced). Nested website creation and
 * project-wide page listing live here; single-website operations live in
 * `WebsitesController` under `/websites/:id`.
 */
@ApiTags("projects")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller("projects")
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(WebsitesService) private readonly websites: WebsitesService,
  ) {}

  @Get()
  @RequirePermissions("project:read")
  @ApiOperation({ summary: "List projects of the active organization" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.projects.list(ctx.organization.id, ctx.user.userId);
  }

  @Post()
  @RequirePermissions("project:create")
  @ApiOperation({ summary: "Create a project" })
  create(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(createProjectSchema)) input: CreateProjectInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.projects.create(ctx.organization.id, ctx.user.userId, input);
  }

  @Get(":id")
  @RequirePermissions("project:read")
  @ApiOperation({ summary: "Get one project" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.projects.getByIdOr404(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch(":id")
  @RequirePermissions("project:update")
  @ApiOperation({ summary: "Update a project" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateProjectSchema)) input: UpdateProjectInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.projects.update(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("project:delete")
  @ApiOperation({ summary: "Soft-delete a project" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.projects.remove(ctx.organization.id, ctx.user.userId, id);
  }

  @Get(":id/audit-summary")
  @RequirePermissions("project:read")
  @ApiOperation({ summary: "Latest SEO audit summary for the project (null before Phase 3 crawls)" })
  auditSummary(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.projects.auditSummary(ctx.organization.id, ctx.user.userId, id);
  }

  @Get(":projectId/websites")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "List websites of a project" })
  listWebsites(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.listByProject(ctx.organization.id, ctx.user.userId, projectId);
  }

  @RequireQuota("websites")
  @Post(":projectId/websites")
  @RequirePermissions("website:create")
  @ApiOperation({ summary: "Add a website to a project" })
  createWebsite(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createWebsiteSchema)) input: CreateWebsiteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.create(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get(":projectId/pages")
  @RequirePermissions("website:read")
  @ApiOperation({ summary: "Flat page list across the project's websites (keyword mapping source)" })
  listProjectPages(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.websites.listProjectPages(ctx.organization.id, ctx.user.userId, projectId, query.limit);
  }
}
