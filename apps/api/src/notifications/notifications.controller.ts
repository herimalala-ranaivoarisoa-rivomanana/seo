import {
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { paginationSchema, type PaginationInput } from "@seo/validators";
import { z } from "zod";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { NotificationsService } from "./notifications.service.js";

const listQuerySchema = paginationSchema.extend({
  type: z.string().trim().min(1).max(80).optional(),
  unreadOnly: z.enum(["true", "false"]).optional(),
});

/**
 * Notifications endpoints (Module 7): feed with type/unread filters,
 * unread badge count, mark-read and mark-all-read. Supersedes the Phase 6
 * analytics-hosted notification routes (same paths, same permission).
 */
@ApiTags("notifications")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get("notifications")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Notification feed (personal + organization broadcasts; ?type=&unreadOnly=true filters)" })
  list(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query(zodPipe(listQuerySchema)) query: PaginationInput & { type?: string; unreadOnly?: string },
  ) {
    const ctx = requireContext(organization, user);
    return this.notifications.list(
      ctx.organization.id,
      ctx.user.userId,
      {
        ...(query.type ? { type: query.type } : {}),
        ...(query.unreadOnly === "true" ? { unreadOnly: true } : {}),
      },
      query,
    );
  }

  @Get("notifications/unread-count")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Unread badge counter for the header bell" })
  unreadCount(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.notifications.unreadCount(ctx.organization.id, ctx.user.userId);
  }

  @Get("notifications/channels")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Email channel status (pluggable adapter; explicit unconfigured when unset)" })
  channels() {
    return { email: this.notifications.emailStatus() };
  }

  @Patch("notifications/read-all")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Mark every visible notification as read" })
  markAllRead(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.notifications.markAllRead(ctx.organization.id, ctx.user.userId);
  }

  @Patch("notifications/:id/read")
  @RequirePermissions("analytics:read")
  @ApiOperation({ summary: "Mark one notification as read" })
  markRead(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.notifications.markRead(ctx.organization.id, ctx.user.userId, id);
  }
}
