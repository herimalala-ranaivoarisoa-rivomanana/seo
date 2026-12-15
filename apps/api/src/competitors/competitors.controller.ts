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
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  createCompetitorSchema,
  updateCompetitorSchema,
  type CreateCompetitorInput,
  type UpdateCompetitorInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { CompetitorsService } from "./competitors.service.js";

/** Competitor analysis endpoints: CRUD, measured crawl, structure/gap comparison. */
@ApiTags("competitors")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class CompetitorsController {
  constructor(@Inject(CompetitorsService) private readonly competitors: CompetitorsService) {}

  @Get("projects/:projectId/competitors/compare")
  @RequirePermissions("competitor:read")
  @ApiOperation({ summary: "Measured structure/gap comparison for all project competitors" })
  compare(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.compare(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Get("projects/:projectId/competitors")
  @RequirePermissions("competitor:read")
  @ApiOperation({ summary: "List competitors of a project" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.list(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/competitors")
  @RequirePermissions("competitor:create")
  @ApiOperation({ summary: "Define a competitor" })
  create(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createCompetitorSchema)) input: CreateCompetitorInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.create(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("competitors/:id")
  @RequirePermissions("competitor:read")
  @ApiOperation({ summary: "Get one competitor" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.get(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("competitors/:id")
  @RequirePermissions("competitor:update")
  @ApiOperation({ summary: "Update a competitor" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateCompetitorSchema)) input: UpdateCompetitorInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.update(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("competitors/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("competitor:delete")
  @ApiOperation({ summary: "Delete a competitor" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.competitors.remove(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("competitors/:id/crawl")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Start a measured crawl of the competitor domain (shadow website)" })
  crawl(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.competitors.crawl(ctx.organization.id, ctx.user.userId, id);
  }
}
