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
  createEntityMentionSchema,
  createEntityRelationshipSchema,
  createEntitySchema,
  paginationSchema,
  updateEntitySchema,
  type CreateEntityInput,
  type CreateEntityMentionInput,
  type CreateEntityRelationshipInput,
  type PaginationInput,
  type UpdateEntityInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { EntitiesService } from "./entities.service.js";

/** Entity SEO endpoints: registry, extraction, graph, relationships, consistency, mentions. */
@ApiTags("entities")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class EntitiesController {
  constructor(@Inject(EntitiesService) private readonly entities: EntitiesService) {}

  @Get("projects/:projectId/entities/graph")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Internal knowledge graph (nodes + relationship edges)" })
  graph(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.graph(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Get("projects/:projectId/entities/consistency")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Cross-page consistency alerts (identifiers, duplicates, descriptions, mentions)" })
  consistency(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.consistency(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Get("projects/:projectId/entities")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List registry entities (project + global)" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.list(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/entities")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Register an entity (Organization/Brand/Product/Person/Software/Service/Industry/Location)" })
  create(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createEntitySchema)) input: CreateEntityInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.create(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Post("websites/:id/entities/extract")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Extract entities + mentions + relationships from crawled structured data" })
  extract(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.extract(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("entities/:id")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Get one entity" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.get(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("entities/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update an entity (identifiers/sameAs/Wikidata included)" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateEntitySchema)) input: UpdateEntityInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.update(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("entities/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Delete an entity" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.entities.remove(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("entities/:id/relationships")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Add a relationship edge (knowledge-graph editor)" })
  createRelationship(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(createEntityRelationshipSchema)) input: CreateEntityRelationshipInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.createRelationship(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("entity-relationships/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Remove a relationship edge" })
  async removeRelationship(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.entities.removeRelationship(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("entities/:id/mentions")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Brand/entity mentions (tracked over time)" })
  listMentions(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.listMentions(ctx.organization.id, ctx.user.userId, id, query);
  }

  @Post("entities/:id/mentions")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Record a mention (external source tracking)" })
  createMention(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(createEntityMentionSchema)) input: CreateEntityMentionInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.entities.createMention(ctx.organization.id, ctx.user.userId, id, input);
  }
}
