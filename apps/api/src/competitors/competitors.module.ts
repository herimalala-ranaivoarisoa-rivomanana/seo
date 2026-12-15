import { Module } from "@nestjs/common";
import { CrawlingModule } from "../crawling/crawling.module.js";
import { CompetitorsController } from "./competitors.controller.js";
import { CompetitorsService } from "./competitors.service.js";

/** Competitor analysis module (Module 3): definitions, measured crawls, structure/gap comparison. */
@Module({
  imports: [CrawlingModule],
  controllers: [CompetitorsController],
  providers: [CompetitorsService],
  exports: [CompetitorsService],
})
export class CompetitorsModule {}
