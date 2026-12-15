import { Module } from "@nestjs/common";
import { IntegrationsController } from "./integrations.controller.js";
import { IntegrationsQueueService } from "./integrations-queue.service.js";
import { IntegrationsService } from "./integrations.service.js";

/** CMS Integrations module (Module 3): encrypted credentials (ADR-009), Shopify/WordPress, approval-gated metadata changes. */
@Module({
  controllers: [IntegrationsController],
  providers: [IntegrationsService, IntegrationsQueueService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
