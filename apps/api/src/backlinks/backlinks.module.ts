import { Module } from "@nestjs/common";
import { BacklinksController } from "./backlinks.controller.js";
import { BacklinksService } from "./backlinks.service.js";

/** Backlink analysis module (Module 3): import, analytics, lost-link detection. */
@Module({
  controllers: [BacklinksController],
  providers: [BacklinksService],
  exports: [BacklinksService],
})
export class BacklinksModule {}
