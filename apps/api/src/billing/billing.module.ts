import { Module } from "@nestjs/common";
import { BillingController } from "./billing.controller.js";
import { BillingWebhookController } from "./billing-webhook.controller.js";
import { BillingService } from "./billing.service.js";
import { BillingUsageService } from "./billing-usage.service.js";
import { QuotaGuard } from "./quota.guard.js";

/** Billing module (Module 7): plans, quota enforcement, Stripe adapter skeleton. */
@Module({
  controllers: [BillingController, BillingWebhookController],
  providers: [BillingService, BillingUsageService, QuotaGuard],
  exports: [BillingService, BillingUsageService, QuotaGuard],
})
export class BillingModule {}
