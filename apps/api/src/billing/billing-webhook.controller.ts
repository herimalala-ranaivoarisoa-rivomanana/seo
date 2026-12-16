import {
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../common/decorators/public.decorator.js";
import { BillingService } from "./billing.service.js";

/**
 * Stripe webhook receiver (Module 7/9): deliberately OUTSIDE the
 * organization/RBAC class guards of BillingController — Stripe calls it
 * without user credentials or org headers; authenticity comes from the
 * HMAC signature verified in BillingService.handleWebhook.
 */
@ApiTags("billing")
@Controller("billing")
export class BillingWebhookController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Public()
  @Post("webhook")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Stripe webhook receiver (HMAC-verified skeleton; 503 when the webhook secret is unset)" })
  webhook(
    @Req() request: { rawBody?: Buffer; body?: unknown; headers: Record<string, string | string[] | undefined> },
  ) {
    const rawBody = request.rawBody ? request.rawBody.toString() : JSON.stringify(request.body ?? {});
    const signature = request.headers["stripe-signature"];
    return this.billing.handleWebhook(rawBody, typeof signature === "string" ? signature : undefined);
  }
}
