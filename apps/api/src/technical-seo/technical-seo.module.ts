import { Module } from "@nestjs/common";
import { PageSpeedService } from "./pagespeed.service.js";
import { TechnicalSeoController } from "./technical-seo.controller.js";
import { TechnicalSeoService } from "./technical-seo.service.js";

/** Technical SEO module (Module 2): audit engine + CWV + issue workflow. */
@Module({
  controllers: [TechnicalSeoController],
  providers: [TechnicalSeoService, PageSpeedService],
  exports: [TechnicalSeoService],
})
export class TechnicalSeoModule {}
