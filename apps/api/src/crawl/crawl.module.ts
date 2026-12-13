import { Module } from "@nestjs/common";
import { CrawlVisualizerController } from "./crawl-visualizer.controller.js";
import { CrawlVisualizerService } from "./crawl-visualizer.service.js";

/** Crawl read-back module: visualizer graph/tree + session inspection. */
@Module({
  controllers: [CrawlVisualizerController],
  providers: [CrawlVisualizerService],
  exports: [CrawlVisualizerService],
})
export class CrawlModule {}
