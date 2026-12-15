import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  billingPlanSchema,
  checkoutPlanSchema,
  type BillingPlanInput,
  type CheckoutPlanInput,
} from "@seo/validators";
import { CurrentOrganization } from "../common/decorators/current-organization.decorator.js";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { Public } from "../common/decorators/public.decorator.js";
import { RequirePermissions } from "../common/decorators/require-permissions.decorator.js";
import { OrganizationGuard } from "../common/guards/organization.guard.js";
import { RbacGuard } from "../common/guards/rbac.guard.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import { requireContext } from "../common/utils/request-context.js";
import type { AuthenticatedUser, OrganizationContextInfo } from "../common/types/authenticated-request.js";
import { BillingService } from "./billing.service.js";

/** Billing endpoints (Module 7): plans, usage, subscription state, Stripe skeleton. */
@ApiTags("billing")
@ApiBearerAuth()
@UseGuards(OrganizationGuard, RbacGuard)
@Controller()
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Get("billing/plans")
  @RequirePermissions("billing:read")
  @ApiOperation({ summary: "Plan catalog with quota limits and the organization's current plan" })
  plans(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.getPlans(ctx.organization.id, ctx.user.userId);
  }

  @Get("billing/usage")
  @RequirePermissions("billing:read")
  @ApiOperation({ summary: "Real-time quota usage per resource for the current plan" })
  usage(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.getUsage(ctx.organization.id, ctx.user.userId);
  }

  @Get("billing/subscription")
  @RequirePermissions("billing:read")
  @ApiOperation({ summary: "Current plan + latest subscription (Stripe or explicit sandbox-unconfigured)" })
  subscription(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.getSubscription(ctx.organization.id, ctx.user.userId);
  }

  @Post("billing/checkout")
  @RequirePermissions("billing:manage")
  @ApiOperation({ summary: "Start Stripe Checkout for a plan (explicit unconfigured response when Stripe is unset)" })
  checkout(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(checkoutPlanSchema)) input: CheckoutPlanInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.createCheckout(ctx.organization.id, ctx.user.userId, input);
  }

  @Post("billing/portal")
  @RequirePermissions("billing:manage")
  @ApiOperation({ summary: "Open the Stripe customer portal (explicit unconfigured response when Stripe is unset)" })
  portal(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body("returnUrl") returnUrl?: string,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.createPortal(ctx.organization.id, ctx.user.userId, returnUrl);
  }

  @Post("billing/plan")
  @RequirePermissions("billing:manage")
  @ApiOperation({ summary: "Sandbox plan switch (only when Stripe is unconfigured; otherwise 409 → use checkout)" })
  changePlan(
    @CurrentOrganization() organization: OrganizationContextInfo | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(billingPlanSchema)) input: BillingPlanInput,
  ) {
    const ctx = requireContext(organization, user);
    return this.billing.changePlanSandbox(ctx.organization.id, ctx.user.userId, input);
  }

  @Public()
  @Post("billing/webhook")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Stripe webhook receiver (HMAC-verified skeleton; 503 when the webhook secret is unset)" })
  webhook(@Req() request: { rawBody?: Buffer; body?: unknown }, @Req() req2: { headers: Record<string, string | string[] | undefined> }) {
    const rawBody = request.rawBody ? request.rawBody.toString() : JSON.stringify(request.body ?? {});
    const signature = req2.headers["stripe-signature"];
    return this.billing.handleWebhook(rawBody, typeof signature === "string" ? signature : undefined);
  }
}
