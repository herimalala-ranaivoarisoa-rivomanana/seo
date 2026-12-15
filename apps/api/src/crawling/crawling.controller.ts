import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { startCrawlSchema, type StartCrawlInput } from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { CrawlingService } from "./crawling.service.js";
import { RequireQuota } from "../billing/quota.decorator.js";

/** Crawl control endpoints: start, pause, resume, cancel. */
@ApiTags("crawling")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class CrawlingController {
  constructor(@Inject(CrawlingService) private readonly crawling: CrawlingService) {}

  @RequireQuota("crawledPages")
  @Post("websites/:id/crawl")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Start an asynchronous crawl session (202 + session)" })
  start(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("id") id: string,
    @Body(zodPipe(startCrawlSchema)) input: StartCrawlInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawling.start(ctx.organization.id, ctx.user.userId, id, input);
  }

  @Patch("crawl-sessions/:sessionId/pause")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Pause a running crawl (worker waits between pages)" })
  pause(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawling.pause(ctx.organization.id, ctx.user.userId, sessionId);
  }

  @Patch("crawl-sessions/:sessionId/resume")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Resume a paused (or re-enqueue a failed) crawl session" })
  resume(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawling.resume(ctx.organization.id, ctx.user.userId, sessionId);
  }

  @Post("crawl-sessions/:sessionId/cancel")
  @RequirePermissions("crawl:execute")
  @ApiOperation({ summary: "Cancel a crawl session (worker aborts at the next page boundary)" })
  cancel(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param("sessionId") sessionId: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.crawling.cancel(ctx.organization.id, ctx.user.userId, sessionId);
  }
}
