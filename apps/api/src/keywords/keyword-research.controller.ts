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
  addKeywordToGroupSchema,
  bulkKeywordsSchema,
  classifyKeywordSchema,
  createKeywordGroupSchema,
  createKeywordSchema,
  createKeywordTargetSchema,
  paginationSchema,
  searchIntentSchema,
  updateKeywordGroupSchema,
  updateKeywordSchema,
  type AddKeywordToGroupInput,
  type BulkKeywordsInput,
  type ClassifyKeywordInput,
  type CreateKeywordGroupInput,
  type CreateKeywordInput,
  type CreateKeywordTargetInput,
  type PaginationInput,
  type UpdateKeywordGroupInput,
  type UpdateKeywordInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { KeywordResearchService } from "./keyword-research.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Keyword Research Manager endpoints: keywords, groups, targets, rankings, intent classification. */
@ApiTags("keywords")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class KeywordResearchController {
  constructor(@Inject(KeywordResearchService) private readonly keywords: KeywordResearchService) {}

  @Post("projects/:projectId/keywords/classify")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Classify a term's search intent (explainable rules)" })
  classify(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(classifyKeywordSchema)) input: ClassifyKeywordInput,
  ) {
    const ctx = requireContext(organization, user);
    void projectId;
    void ctx;
    return this.keywords.classify(input.term);
  }

  @Get("projects/:projectId/keywords")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List keywords of a project (filters: intent, groupId, search)" })
  listKeywords(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Query(zodPipe(paginationSchema)) query: PaginationInput,
    @Query("intent") intent?: string,
    @Query("groupId") groupId?: string,
    @Query("search") search?: string,
  ) {
    const ctx = requireContext(organization, user);
    const parsedIntent = intent ? searchIntentSchema.safeParse(intent) : null;
    return this.keywords.listKeywords(ctx.organization.id, ctx.user.userId, projectId, query, {
      ...(parsedIntent?.success ? { intent: parsedIntent.data } : {}),
      ...(groupId ? { groupId } : {}),
      ...(search ? { search } : {}),
    });
  }

  @RequireQuota("trackedKeywords")
  @Post("projects/:projectId/keywords")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Create a keyword (intent auto-classified when omitted)" })
  createKeyword(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createKeywordSchema)) input: CreateKeywordInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.createKeyword(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @RequireQuota("trackedKeywords")
  @Post("projects/:projectId/keywords/bulk")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Bulk-import keywords (max 500; duplicates skipped)" })
  bulkCreateKeywords(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(bulkKeywordsSchema)) input: BulkKeywordsInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.bulkCreateKeywords(ctx.organization.id, ctx.user.userId, projectId, input.keywords);
  }

  @Get("keywords/:id")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Get one keyword with groups and page targets" })
  getKeyword(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.getKeyword(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("keywords/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update a keyword" })
  updateKeyword(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateKeywordSchema)) input: UpdateKeywordInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.updateKeyword(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("keywords/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Soft-delete a keyword" })
  async removeKeyword(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.keywords.removeKeyword(ctx.organization.id, ctx.user.userId, id);
  }

  @Get("keywords/:id/rankings")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Historical rankings of a keyword" })
  rankings(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.listRankings(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("keywords/:id/targets")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Map a keyword to a target page (PRIMARY/SECONDARY)" })
  createTarget(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(createKeywordTargetSchema)) input: CreateKeywordTargetInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.createTarget(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Get("keywords/:id/targets")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List page targets of a keyword" })
  listTargets(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.listTargets(ctx.organization.id, ctx.user.userId, id);
  }

  @Delete("keywords/:id/targets/:targetId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Remove a keyword→page mapping" })
  async removeTarget(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Param("targetId") targetId: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.keywords.removeTarget(ctx.organization.id, ctx.user.userId, id, targetId);
  }

  @Get("projects/:projectId/keyword-groups")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "List thematic keyword groups of a project" })
  listGroups(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.listGroups(ctx.organization.id, ctx.user.userId, projectId);
  }

  @Post("projects/:projectId/keyword-groups")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Create a thematic keyword group" })
  createGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("projectId") projectId: string,
    @Body(zodPipe(createKeywordGroupSchema)) input: CreateKeywordGroupInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.createGroup(ctx.organization.id, ctx.user.userId, projectId, input);
  }

  @Get("keyword-groups/:id")
  @RequirePermissions("keyword:read")
  @ApiOperation({ summary: "Get one group with its keywords" })
  getGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.getGroup(ctx.organization.id, ctx.user.userId, id);
  }

  @Patch("keyword-groups/:id")
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Update a keyword group" })
  updateGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(updateKeywordGroupSchema)) input: UpdateKeywordGroupInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.updateGroup(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Delete("keyword-groups/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:delete")
  @ApiOperation({ summary: "Soft-delete a keyword group" })
  async removeGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.keywords.removeGroup(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("keyword-groups/:id/keywords")
  @RequirePermissions("keyword:create")
  @ApiOperation({ summary: "Add a keyword to a thematic group" })
  addToGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(addKeywordToGroupSchema)) input: AddKeywordToGroupInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.keywords.addKeywordToGroup(ctx.organization.id, ctx.user.userId, id, input.keywordId);
  }

  @Delete("keyword-groups/:id/keywords/:keywordId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("keyword:update")
  @ApiOperation({ summary: "Remove a keyword from a group" })
  async removeFromGroup(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Param("keywordId") keywordId: string,
  ): Promise<void> {
    const ctx = requireContext(organization, user);
    await this.keywords.removeKeywordFromGroup(ctx.organization.id, ctx.user.userId, id, keywordId);
  }
}
