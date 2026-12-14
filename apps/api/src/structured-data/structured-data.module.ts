import { Module } from "@nestjs/common";
import { StructuredDataController } from "./structured-data.controller.js";
import { StructuredDataService } from "./structured-data.service.js";

/** Structured Data module (Module 2): Schema.org validation over crawl extractions. */
@Module({
  controllers: [StructuredDataController],
  providers: [StructuredDataService],
  exports: [StructuredDataService],
})
export class StructuredDataModule {}
