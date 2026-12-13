import { Module } from "@nestjs/common";
import { CrawlModule } from "../crawl/crawl.module.js";
import { WebsitesController } from "./websites.controller.js";
import { WebsitesService } from "./websites.service.js";

/** Websites module: website CRUD + discovered pages (crawl tree via CrawlModule). */
@Module({
  imports: [CrawlModule],
  controllers: [WebsitesController],
  providers: [WebsitesService],
  exports: [WebsitesService],
})
export class WebsitesModule {}
