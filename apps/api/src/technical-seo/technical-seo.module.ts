import { Module } from "@nestjs/common";
import { PageSpeedService } from "./pagespeed.service.js";
import { TechnicalSeoController } from "./technical-seo.controller.js";
import { TechnicalSeoService } from "./technical-seo.service.js";
import { NotificationsModule } from "../notifications/notifications.module.js";

/** Technical SEO module (Module 2): audit engine + CWV + issue workflow. */
@Module({
  imports: [NotificationsModule],
  controllers: [TechnicalSeoController],
  providers: [TechnicalSeoService, PageSpeedService],
  exports: [TechnicalSeoService],
})
export class TechnicalSeoModule {}
