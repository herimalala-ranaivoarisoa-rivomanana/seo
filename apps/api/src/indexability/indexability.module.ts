import { Module } from "@nestjs/common";
import { IndexabilityController } from "./indexability.controller.js";
import { IndexabilityService } from "./indexability.service.js";

/** Indexability Analyzer module (Module 1): pure rules + persisted SeoIssue findings. */
@Module({
  controllers: [IndexabilityController],
  providers: [IndexabilityService],
  exports: [IndexabilityService],
})
export class IndexabilityModule {}
