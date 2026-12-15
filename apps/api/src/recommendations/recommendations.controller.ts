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
  assignRecommendationSchema,
  deferRecommendationSchema,
  listRecommendationsQuerySchema,
  recommendationNoteSchema,
  type AssignRecommendationInput,
  type DeferRecommendationInput,
  type ListRecommendationsQueryInput,
  type RecommendationNoteInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { RecommendationsService } from "./recommendations.service.js";

/** Recommendation Center endpoints (Module 7): org-wide inbox + workflow actions. */
@ApiTags("recommendations")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class RecommendationsController {
  constructor(@Inject(RecommendationsService) private readonly recommendations: RecommendationsService) {}

  @Get("recommendations")
  @RequirePermissions("recommendation:read")
  @ApiOperation({ summary: "Organization-wide recommendation inbox (filter: status/priority/type/project/assignee/search)" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query(zodPipe(listRecommendationsQuerySchema)) query: ListRecommendationsQueryInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.list(ctx.organization.id, ctx.user.userId, query);
  }

  @Get("recommendations/:id")
  @RequirePermissions("recommendation:read")
  @ApiOperation({ summary: "One recommendation with linked project/website/assignee, actions and audit trail" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.getById(ctx.organization.id, ctx.user.userId, id);
  }

  @Post("recommendations/:id/accept")
  @RequirePermissions("recommendation:approve")
  @ApiOperation({ summary: "Approve a recommendation (PENDING/DEFERRED → APPROVED, audit-logged)" })
  accept(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(recommendationNoteSchema)) input: RecommendationNoteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.accept(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Post("recommendations/:id/reject")
  @RequirePermissions("recommendation:reject")
  @ApiOperation({ summary: "Reject a recommendation (→ REJECTED, audit-logged)" })
  reject(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(recommendationNoteSchema)) input: RecommendationNoteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.reject(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Post("recommendations/:id/defer")
  @RequirePermissions("recommendation:approve")
  @ApiOperation({ summary: "Defer a recommendation (→ DEFERRED, optional due date, audit-logged)" })
  defer(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(deferRecommendationSchema)) input: DeferRecommendationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.defer(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Post("recommendations/:id/assign")
  @RequirePermissions("recommendation:approve")
  @ApiOperation({ summary: "Assign a recommendation to an organization member (audit-logged)" })
  assign(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(assignRecommendationSchema)) input: AssignRecommendationInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.assign(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Post("recommendations/:id/complete")
  @RequirePermissions("recommendation:approve")
  @ApiOperation({ summary: "Mark a recommendation completed (→ COMPLETED with timestamp, audit-logged)" })
  complete(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(recommendationNoteSchema)) input: RecommendationNoteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.complete(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Post("recommendations/:id/verify")
  @RequirePermissions("recommendation:approve")
  @ApiOperation({ summary: "Verify result: re-evaluates the linked issue/page/keyword and records the outcome" })
  verify(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(recommendationNoteSchema)) input: RecommendationNoteInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.recommendations.verify(ctx.organization.id, ctx.user.userId, id, input);
  }
}
