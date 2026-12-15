import { Module } from "@nestjs/common";
import { AeoController } from "./aeo.controller.js";
import { AeoService } from "./aeo.service.js";

/** AEO analyzer module (Module 4): answer-readiness heuristics over crawled content signals. */
@Module({
  controllers: [AeoController],
  providers: [AeoService],
  exports: [AeoService],
})
export class AeoModule {}
