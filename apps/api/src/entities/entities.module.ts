import { Module } from "@nestjs/common";
import { EntitiesController } from "./entities.controller.js";
import { EntitiesService } from "./entities.service.js";

/** Entity SEO module (Module 4): registry, extraction, knowledge graph, consistency, mentions. */
@Module({
  controllers: [EntitiesController],
  providers: [EntitiesService],
  exports: [EntitiesService],
})
export class EntitiesModule {}
