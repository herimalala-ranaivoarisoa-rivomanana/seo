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
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  createOrganizationSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
  updateOrganizationSchema,
  type CreateOrganizationInput,
  type InviteMemberInput,
  type UpdateMemberRoleInput,
  type UpdateOrganizationInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { OrganizationsService } from "./organizations.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/**
 * Organization endpoints.
 * - `GET /` and `POST /` need only authentication (context = caller's memberships).
 * - `/:id/...` routes additionally run OrganizationGuard + RbacGuard.
 */
@ApiTags("organizations")
@ApiBearerAuth()
@Controller("organizations")
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  @Get()
  @ApiOperation({ summary: "List organizations the caller belongs to" })
  listMine(@CurrentUser() user: AuthenticatedUser | undefined) {
    if (!user) throw new UnauthorizedException("Authentication required");
    return this.organizations.listForUser(user.userId);
  }

  @Post()
  @ApiOperation({ summary: "Create an organization (caller becomes OWNER)" })
  create(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(createOrganizationSchema)) input: CreateOrganizationInput,
  ) {
    if (!user) throw new UnauthorizedException("Authentication required");
    return this.organizations.create(user.userId, input);
  }

  @Get(":id")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:read")
  @ApiOperation({ summary: "Get one organization (tenant-scoped)" })
  getOne(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.getById(organization.id, user.userId);
  }

  @Patch(":id")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:update")
  @ApiOperation({ summary: "Update organization profile" })
  update(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(updateOrganizationSchema)) input: UpdateOrganizationInput,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.update(organization.id, user.userId, input);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:delete")
  @ApiOperation({ summary: "Soft-delete the organization" })
  async remove(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ): Promise<void> {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    await this.organizations.remove(organization.id, user.userId);
  }

  @Get(":id/members")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:read")
  @ApiOperation({ summary: "List organization members" })
  listMembers(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.listMembers(organization.id, user.userId);
  }

  @RequireQuota("members")
  @Post(":id/members/invite")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("member:invite")
  @ApiOperation({ summary: "Invite an existing user by email with a role" })
  invite(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(inviteMemberSchema)) input: InviteMemberInput,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.inviteMember(organization.id, user.userId, input);
  }

  @Patch(":id/members/:userId")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("member:update")
  @ApiOperation({ summary: "Change a member's role" })
  updateMemberRole(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("userId") memberUserId: string,
    @Body(zodPipe(updateMemberRoleSchema)) input: UpdateMemberRoleInput,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.updateMemberRole(organization.id, user.userId, memberUserId, input);
  }

  @Delete(":id/members/:userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("member:remove")
  @ApiOperation({ summary: "Remove a member (last OWNER is protected)" })
  async removeMember(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("userId") memberUserId: string,
  ): Promise<void> {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    await this.organizations.removeMember(organization.id, user.userId, memberUserId);
  }

  @Get(":id/permissions")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:read")
  @ApiOperation({ summary: "Caller's effective permissions in this organization" })
  permissions(@CurrentOrganization() organization: OrganizationContextInfo | undefined) {
    if (!organization) throw new UnauthorizedException("Organization context required");
    return {
      organizationId: organization.id,
      role: organization.roleName,
      permissions: organization.permissions,
    };
  }

  @Get(":id/roles")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:read")
  @ApiOperation({ summary: "Seeded roles with permissions (reference data)" })
  roles(@CurrentOrganization() organization: OrganizationContextInfo | undefined) {
    if (!organization) throw new UnauthorizedException("Organization context required");
    return this.organizations.listRoles();
  }

  @Get(":id/usage")
  @UseGuards(OrganizationGuard, RbacGuard)
  @RequirePermissions("organization:read")
  @ApiOperation({ summary: "Tenant-scoped usage counters (projects, websites, pages, crawls)" })
  usage(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    if (!organization || !user) throw new UnauthorizedException("Organization context required");
    return this.organizations.usage(organization.id, user.userId);
  }
}
