import { Module } from "@nestjs/common";
import { AiSearchController } from "./ai-search.controller.js";
import { AiSearchQueueService } from "./ai-search-queue.service.js";
import { AiSearchService } from "./ai-search.service.js";

/** AI Search Visibility module (Module 4): provider credentials, prompt sets, BullMQ checks, dashboard/trends. */
@Module({
  controllers: [AiSearchController],
  providers: [AiSearchService, AiSearchQueueService],
  exports: [AiSearchService],
})
export class AiSearchModule {}
