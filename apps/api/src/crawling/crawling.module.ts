import { Module } from "@nestjs/common";
import { CrawlingController } from "./crawling.controller.js";
import { CrawlingQueueService } from "./crawling-queue.service.js";
import { CrawlingService } from "./crawling.service.js";

/** Crawling orchestration module (API side): session lifecycle + BullMQ producer. */
@Module({
  controllers: [CrawlingController],
  providers: [CrawlingService, CrawlingQueueService],
  exports: [CrawlingService],
})
export class CrawlingModule {}
