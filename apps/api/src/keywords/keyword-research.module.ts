import { Module } from "@nestjs/common";
import { KeywordResearchController } from "./keyword-research.controller.js";
import { KeywordResearchService } from "./keyword-research.service.js";

/** Keyword Research Manager module (Module 1): keywords, groups, intent, page targets. */
@Module({
  controllers: [KeywordResearchController],
  providers: [KeywordResearchService],
  exports: [KeywordResearchService],
})
export class KeywordResearchModule {}
